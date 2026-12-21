// Life: one Worker serving the app (static assets), the JSON API, the ICS feed, MCP and push reminders.
import { buildFeed } from './feed.js';
import { sendPush, vapidPublicKey } from './push.js';
import { computeReminders } from './reminders.js';
import { utcToLocal } from '../public/core.js';
import { handleMcp } from './mcp.js';
import { handleApi, json } from './api.js';
import * as db from './store.js';
import { apiUser, pathUser, pushUser, handleAuth } from './auth.js';
import { handleJoin } from './social.js';
import { settle, nudges } from './game.js';
import { syncAllCanvas, userscriptHead } from './school.js';
import { warmTransit } from './transit.js';

// Cron (every 5 min): push reminders that came due since the last run, for every user with a device.
async function runReminders(env, uid) {
  const s = await db.getSettings(env, uid);
  const subs = s.push_subs || [];
  const nowMs = Date.now();
  const last = Math.max(s.push_last || 0, nowMs - 30 * 60000);
  await db.putSetting(env, uid, 'push_last', nowMs);
  if (!subs.length) return;
  const all = await db.loadAll(env, uid);
  const tz = s.tz || 'America/Chicago';
  const due = computeReminders(all, utcToLocal(last, tz), utcToLocal(nowMs, tz));
  const dead = new Set();
  const statuses = [];
  for (const r of due) for (const sub of subs) {
    const status = await sendPush(sub, r, env).catch((e) => String(e?.message || e));
    statuses.push(status);
    if (GONE.has(status)) dead.add(sub.endpoint);
  }
  if (dead.size) await db.putSetting(env, uid, 'push_subs', subs.filter((x) => !dead.has(x.endpoint)));
  if (due.length) await db.putSetting(env, uid, 'push_log', { at: new Date(nowMs).toISOString(), sent: due.map((r) => r.title).slice(0, 10), statuses, removed: dead.size });
}
// 404/410: the subscription is gone. 401/403: it was made with another VAPID key and will never work again.
const GONE = new Set([401, 403, 404, 410]);
const why = (st) => (st === 201 || st === 200 ? 'delivered' : GONE.has(st) ? 'this device needs to turn notifications on again' : typeof st === 'number' ? 'push service answered ' + st : st);
async function cron(env, at) {
  // School: Canvas once an hour.
  if (new Date(at || Date.now()).getUTCMinutes() < 5) await syncAllCanvas(env).catch((e) => console.log('canvas', e));
  // Buses: keep the timetables of stops near everyone's places in the cache, a little at a time.
  if (env.MTD_API_KEY) {
    const { results: ps } = await env.DB.prepare("SELECT DISTINCT user_id FROM item_tags WHERE tag='places'").all();
    for (const { user_id } of ps) await warmTransit(env, user_id).catch((e) => console.log('transit', e.message));
  }
  const { results } = await env.DB.prepare("SELECT DISTINCT user_id FROM settings WHERE key='push_subs'").all();
  for (const r of results) await runReminders(env, r.user_id).catch((e) => console.log('reminders', r.user_id, e));
  // Habits: charge missed periods, and at 8pm local nudge about anything still at risk (once a day).
  const { results: hs } = await env.DB.prepare('SELECT DISTINCT user_id FROM habits WHERE archived=0').all();
  for (const { user_id: uid } of hs) {
    try {
      await settle(env, uid);
      const s = await db.getSettings(env, uid);
      const local = utcToLocal(Date.now(), s.tz || 'America/Chicago');
      if (local.slice(11, 13) !== '20' || s.nudged === local.slice(0, 10) || !(s.push_subs || []).length) continue;
      await db.putSetting(env, uid, 'nudged', local.slice(0, 10));
      for (const n of await nudges(env, uid)) for (const sub of s.push_subs) await sendPush(sub, n, env).catch(() => 0);
    } catch (e) { console.log('habits', uid, e); }
  }
}

async function push(req, env, uid, id, url) {
  if (!env.VAPID_JWK) return json({ error: 'Push is not set up on the server (VAPID_JWK secret missing)' }, 503);
  if (id === 'key') return json({ key: vapidPublicKey(JSON.parse(env.VAPID_JWK)) });
  if (id === 'subscribe' && req.method === 'POST') {
    const sub = await req.json();
    const subs = ((await db.getSettings(env, uid)).push_subs || []).filter((x) => x.endpoint !== sub.endpoint);
    if (!sub.endpoint || !sub.keys?.p256dh || !sub.keys?.auth) return json({ error: 'Not a push subscription' }, 400);
    subs.push({ endpoint: sub.endpoint, keys: sub.keys, ua: String(req.headers.get('x-device') || '').slice(0, 60), added: new Date().toISOString() });
    await db.putSetting(env, uid, 'push_subs', subs);
    return json({ ok: true, devices: subs.length });
  }
  if (id === 'test' && req.method === 'POST') {
    const subs = (await db.getSettings(env, uid)).push_subs || [];
    const results = await Promise.all(subs.map(async (s) => {
      const status = await sendPush(s, { title: 'Life notifications work', body: 'Events and due tasks will show up like this.', url: '/#/' }, env).catch((e) => String(e?.message || e));
      return { device: s.ua || new URL(s.endpoint).hostname, status, result: why(status), gone: GONE.has(status), endpoint: s.endpoint };
    }));
    const dead = new Set(results.filter((r) => r.gone).map((r) => r.endpoint));
    if (dead.size) await db.putSetting(env, uid, 'push_subs', subs.filter((x) => !dead.has(x.endpoint)));
    return json({ devices: subs.length, delivered: results.filter((r) => r.result === 'delivered').length, results: results.map(({ endpoint, ...r }) => r) });
  }
  if (id === 'status') {
    const s = await db.getSettings(env, uid);
    const ep = url.searchParams.get('endpoint');
    return json({ devices: (s.push_subs || []).length, this_device: ep ? (s.push_subs || []).some((x) => x.endpoint === ep) : null, last: s.push_log || null, configured: !!env.VAPID_JWK });
  }
  return json({ error: 'not found' }, 404);
}

// Bearer-token API is callable from any origin (widgets, scripts); cookies are never sent cross-origin with "*".
const CORS = { 'access-control-allow-origin': '*', 'access-control-allow-headers': 'authorization, content-type, x-life', 'access-control-allow-methods': 'GET, POST, PATCH, PUT, DELETE, OPTIONS', 'access-control-max-age': '86400' };
function withCors(r) {
  const h = new Headers(r.headers);
  for (const [k, v] of Object.entries(CORS)) h.set(k, v);
  return new Response(r.body, { status: r.status, headers: h });
}
const errJson = (e) => json({ error: String(e?.message || e) }, e?.status || 500);

async function api(req, env, url) {
  try {
    const parts = url.pathname.split('/').filter(Boolean).slice(1);
    if (!parts.length) return await handleApi(req, env, url, null);
    if (parts[0] === 'join') return await handleJoin(req, env, url);
    const who = await apiUser(req, env);
    if (!who) return json({ error: 'unauthorized' }, 401);
    if (parts[0] === 'push') return await push(req, env, who.uid, parts[1], url);
    return await handleApi(req, env, url, who.uid);
  } catch (e) {
    if (!e?.status) console.log('api error', e?.stack || e);
    return errJson(e);
  }
}

export default {
  async scheduled(event, env, ctx) {
    ctx.waitUntil(cron(env, event.scheduledTime));
  },
  async fetch(req, env) {
    const url = new URL(req.url);
    const p = url.pathname;
    try {
      if (p.startsWith('/school/') && p.endsWith('/life.user.js')) {
        // The school userscript for Tampermonkey/Userscripts, with this server and your key in it.
        const tok = p.split('/')[2];
        if (!(await pathUser(env, tok, null, 'api'))) return new Response('not found', { status: 404 });
        const body = await (await env.ASSETS.fetch(new Request(url.origin + '/school-sync.js'))).text();
        return new Response(userscriptHead(url.origin, tok) + body, { headers: { 'content-type': 'text/javascript; charset=utf-8', 'cache-control': 'no-store' } });
      }
      if (p.startsWith('/cal/')) {
        const uid = await pathUser(env, p.slice(5).replace(/\.ics$/, ''), env.FEED_TOKEN, 'feed');
        if (!uid) return new Response('not found', { status: 404 });
        const all = await db.loadAll(env, uid);
        return new Response(buildFeed(all), { headers: { 'content-type': 'text/calendar; charset=utf-8', 'cache-control': 'no-cache' } });
      }
      if (p === '/mcp') {
        // Standard clients: Authorization: Bearer <api or mcp token>.
        const tok = (req.headers.get('authorization') || '').replace(/^Bearer\s+/i, '').trim();
        const uid = req.method === 'OPTIONS' ? 'none' : (await pathUser(env, tok, env.MCP_TOKEN, 'mcp')) || (await pathUser(env, tok, env.APP_TOKEN, 'api'));
        if (!uid) return new Response(JSON.stringify({ error: 'unauthorized' }), { status: 401, headers: { 'content-type': 'application/json', 'www-authenticate': 'Bearer', 'access-control-allow-origin': '*' } });
        return handleMcp(req, env, uid);
      }
      if (p.startsWith('/mcp/')) {
        // Remote MCP endpoint; the secret lives in the path so it works as a URL-only connector.
        const uid = await pathUser(env, p.slice(5).replace(/\/$/, ''), env.MCP_TOKEN, 'mcp');
        if (!uid) return new Response('not found', { status: 404 });
        return handleMcp(req, env, uid);
      }
      if (p.startsWith('/auth/')) return handleAuth(req, env, url);
      if (p.startsWith('/api/pushcal/') && req.method === 'POST') {
        // Calendars Life can't read by link (e.g. work Google calendars) are pushed here by an Apps Script: {events: [{title, start, end, allDay, location}]}.
        const uid = await pushUser(req, env);
        if (!uid) return json({ error: 'unauthorized' }, 401);
        const name = decodeURIComponent(p.slice('/api/pushcal/'.length)).slice(0, 60);
        const { events = [] } = await req.json();
        const clean = events.slice(0, 1500).map((e) => ({ title: String(e.title || '(busy)').slice(0, 200), start: String(e.start || ''), end: e.end ? String(e.end) : null, allDay: !!e.allDay, location: e.location ? String(e.location).slice(0, 200) : null })).filter((e) => /^\d{4}-\d{2}-\d{2}/.test(e.start));
        await db.putSetting(env, uid, 'pushcal:' + name, { updated: new Date().toISOString(), events: clean });
        return json({ ok: true, events: clean.length });
      }
      if (p === '/api' || p.startsWith('/api/')) {
        if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });
        return withCors(await api(req, env, url));
      }
    } catch (e) {
      return errJson(e);
    }
    return env.ASSETS.fetch(req);
  },
};
