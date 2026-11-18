// Life v2: one Worker serving the PWA (static assets), the JSON API (v2 + v1 shim), the ICS feed, MCP and the push cron.
import { buildFeed } from './feed.js';
import { sendPush, vapidPublicKey } from './push.js';
import { computeReminders } from './reminders.js';
import { utcToLocal } from '../public/model.js';
import { handleMcp } from './mcp.js';
import { v2, json } from './api.js';
import { legacy } from './legacy.js';
import { syncCanvas } from './canvas.js';
import { warmTransit } from './transit.js';
import * as db from './db.js';
import { apiUser, pushUser, pathUser, handleAuth, OWNER } from './auth.js';

// Cron (every 5 min): push reminders that came due since the last run, for every user with a device.
async function runReminders(env, uid) {
  const all = await db.loadAll(env, uid);
  const s = all.settings;
  const subs = s.push_subs || [];
  const nowMs = Date.now();
  const last = Math.max(s.push_last || 0, nowMs - 30 * 60000);
  await db.putSetting(env, uid, 'push_last', nowMs);
  if (!subs.length) return;
  const tz = s.tz || 'America/Chicago';
  const due = computeReminders(all, utcToLocal(last, tz), utcToLocal(nowMs, tz));
  if (!due.length) return;
  const dead = new Set();
  for (const r of due) for (const sub of subs) {
    const status = await sendPush(sub, r, env).catch(() => 0);
    if (status === 404 || status === 410) dead.add(sub.endpoint);
  }
  if (dead.size) await db.putSetting(env, uid, 'push_subs', subs.filter((x) => !dead.has(x.endpoint)));
}
async function cron(env, scheduledTime) {
  const { results } = await env.DB.prepare("SELECT DISTINCT user_id FROM settings WHERE key='push_subs'").all();
  const users = new Set([OWNER, ...results.map((r) => r.user_id)]);
  for (const uid of users) await runReminders(env, uid).catch((e) => console.log('reminders', uid, e));
  if (env.CANVAS_ICS && new Date(scheduledTime || Date.now()).getUTCMinutes() < 5) {
    await syncCanvas(env, OWNER, await db.getSettings(env, OWNER)).catch((e) => console.log('canvas', e));
  }
  await warmTransit(env, OWNER).catch((e) => console.log('transit', e.message));
}

// Endpoints shared by /api and /api/v2: external calendar proxy, web push, Canvas sync.
async function shared(req, env, url, uid, res, id) {
  const m = req.method;
  if (res === 'ics' && m === 'GET') {
    const cals = (await db.getSettings(env, uid)).calendars || [];
    const cal = cals[Number(url.searchParams.get('i'))];
    if (!cal) return json({ error: 'no such calendar' }, 404);
    const r = await fetch(cal.url.trim().replace(/^webcal:/i, 'https:'), { cf: { cacheTtl: 600, cacheEverything: true } });
    if (!r.ok) return json({ error: `fetch failed: ${r.status}` }, 502);
    return new Response(r.body, { headers: { 'content-type': 'text/calendar; charset=utf-8' } });
  }
  if (res === 'push') {
    if (id === 'key') return json({ key: vapidPublicKey(JSON.parse(env.VAPID_JWK)) });
    if (id === 'subscribe' && m === 'POST') {
      const sub = await req.json();
      const subs = ((await db.getSettings(env, uid)).push_subs || []).filter((x) => x.endpoint !== sub.endpoint);
      subs.push({ endpoint: sub.endpoint, keys: sub.keys, added: new Date().toISOString() });
      await db.putSetting(env, uid, 'push_subs', subs);
      return json({ ok: true, devices: subs.length });
    }
    if (id === 'test' && m === 'POST') {
      const subs = (await db.getSettings(env, uid)).push_subs || [];
      const results = await Promise.all(subs.map((s) => sendPush(s, { title: 'Life notifications work', body: 'Prep reminders, work sessions and deadlines will show up like this.', url: '/#/' }, env).catch((e) => String(e))));
      return json({ devices: subs.length, results });
    }
  }
  if (res === 'canvas-sync' && m === 'POST') {
    if (uid !== OWNER) return json({ error: 'Canvas sync is only set up for the owner' }, 403);
    return json(await syncCanvas(env, uid, await db.getSettings(env, uid)));
  }
  return null;
}

const errJson = (e) => json({ error: String(e?.message || e) }, e?.status || 500);

export default {
  async scheduled(event, env, ctx) {
    ctx.waitUntil(cron(env, event.scheduledTime));
  },
  async fetch(req, env) {
    const url = new URL(req.url);
    const p = url.pathname;
    try {
      if (p.startsWith('/cal/')) {
        const uid = await pathUser(env, p.slice(5).replace(/\.ics$/, ''), env.FEED_TOKEN, 'feed');
        if (!uid) return new Response('not found', { status: 404 });
        const body = buildFeed(await db.loadAll(env, uid));
        return new Response(body, { headers: { 'content-type': 'text/calendar; charset=utf-8', 'cache-control': 'no-cache' } });
      }
      if (p.startsWith('/mcp/')) {
        // Remote MCP endpoint; the secret lives in the path so it works as a URL-only connector.
        const uid = await pathUser(env, p.slice(5).replace(/\/$/, ''), env.MCP_TOKEN, 'mcp');
        if (!uid) return new Response('not found', { status: 404 });
        return handleMcp(req, env, uid);
      }
      if (p.startsWith('/auth/')) return handleAuth(req, env, url);
      if (p.startsWith('/api/pushcal/') && req.method === 'POST') {
        // Calendars Life can't read directly (e.g. org Google calendars) get pushed here by an Apps Script.
        const uid = await pushUser(req, env);
        if (!uid) return json({ error: 'unauthorized' }, 401);
        const name = decodeURIComponent(p.slice('/api/pushcal/'.length)).slice(0, 60);
        const { events = [] } = await req.json();
        const clean = events.slice(0, 1500).map((e) => ({ title: String(e.title || '(busy)').slice(0, 200), start: String(e.start || ''), end: e.end ? String(e.end) : null, allDay: !!e.allDay, location: e.location ? String(e.location).slice(0, 200) : null })).filter((e) => /^\d{4}-\d{2}-\d{2}/.test(e.start));
        await db.putSetting(env, uid, 'pushcal:' + name, { updated: new Date().toISOString(), events: clean });
        return json({ ok: true, events: clean.length });
      }
      if (p.startsWith('/api/v2') && req.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });
      if (p.startsWith('/api/v2')) return withCors(await api(req, env, url, p));
      if (p.startsWith('/api/')) return await api(req, env, url, p);
    } catch (e) {
      return errJson(e);
    }
    return env.ASSETS.fetch(req);
  },
};

// Bearer-token API is callable from any origin (the SDK); cookies are never sent cross-origin with "*".
const CORS = { 'access-control-allow-origin': '*', 'access-control-allow-headers': 'authorization, content-type, x-life', 'access-control-allow-methods': 'GET, POST, PATCH, PUT, DELETE, OPTIONS', 'access-control-max-age': '86400' };
function withCors(r) {
  const h = new Headers(r.headers);
  for (const [k, v] of Object.entries(CORS)) h.set(k, v);
  return new Response(r.body, { status: r.status, headers: h });
}
async function api(req, env, url, p) {
  try {
    if (p === '/api/v2' || p === '/api/v2/') return await v2(req, env, url, null);
    const who = await apiUser(req, env);
    if (!who) return json({ error: 'unauthorized' }, 401);
    const parts = p.split('/').filter(Boolean);
    const isV2 = parts[1] === 'v2';
    const [res, id] = isV2 ? parts.slice(2) : parts.slice(1);
    const sh = await shared(req, env, url, who.uid, res, id);
    if (sh) return sh;
    if (isV2) return await v2(req, env, url, who.uid);
    return (await legacy(req, env, url, who.uid)) || json({ error: 'not found' }, 404);
  } catch (e) {
    return errJson(e);
  }
}
