// Life OS: one Worker serving the PWA (static assets), a JSON API, and an ICS feed.
import { buildFeed } from './feed.js';
import { sendPush, vapidPublicKey } from './push.js';
import { computeReminders, utcToLocal } from './reminders.js';
import { handleMcp } from './mcp.js';

const json = (d, status = 200) =>
  new Response(JSON.stringify(d), { status, headers: { 'content-type': 'application/json' } });
const now = () => new Date().toISOString();

function safeEq(a, b) {
  if (!a || !b || a.length !== b.length) return false;
  let r = 0;
  for (let i = 0; i < a.length; i++) r |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return r === 0;
}

const parseRow = (r) => ({ ...r, data: JSON.parse(r.data || '{}') });

function insertStmt(env, it) {
  const t = now();
  const item = {
    id: it.id || crypto.randomUUID(),
    kind: it.kind,
    title: it.title || '(untitled)',
    status: it.status ?? null,
    date: it.date || null,
    data: it.data || {},
    created_at: it.created_at || t,
    updated_at: t,
  };
  if (!item.kind) throw new Error('kind is required');
  const stmt = env.DB.prepare(
    'INSERT INTO items (id,kind,title,status,date,data,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?)'
  ).bind(item.id, item.kind, item.title, item.status, item.date, JSON.stringify(item.data), item.created_at, item.updated_at);
  return { stmt, item };
}

async function putSetting(env, key, value) {
  await env.DB.prepare('INSERT INTO settings (key,value) VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value').bind(key, JSON.stringify(value)).run();
}

// Cron (every 5 min): push any reminders that came due since the last run.
async function runReminders(env) {
  const settings = await getSettings(env);
  const subs = settings.push_subs || [];
  const nowMs = Date.now();
  const last = Math.max(settings.push_last || 0, nowMs - 30 * 60000);
  await putSetting(env, 'push_last', nowMs);
  if (!subs.length) return;
  const tz = settings.tz || 'America/Chicago';
  const { results } = await env.DB.prepare("SELECT * FROM items WHERE kind NOT IN ('meal','lift','weigh','shop','class')").all();
  const due = computeReminders(results.map(parseRow), settings, utcToLocal(last, tz), utcToLocal(nowMs, tz));
  if (!due.length) return;
  const dead = new Set();
  for (const r of due) {
    for (const s of subs) {
      const status = await sendPush(s, r, env).catch(() => 0);
      if (status === 404 || status === 410) dead.add(s.endpoint);
    }
  }
  if (dead.size) await putSetting(env, 'push_subs', subs.filter((s) => !dead.has(s.endpoint)));
}

export async function getSettings(env) {
  const { results } = await env.DB.prepare('SELECT key, value FROM settings').all();
  return Object.fromEntries(results.map((r) => [r.key, JSON.parse(r.value)]));
}

async function api(req, env, url) {
  const m = req.method;
  const [, res, id] = url.pathname.split('/').filter(Boolean);

  if (res === 'items') {
    if (m === 'GET' && !id) {
      const kinds = url.searchParams.get('kind');
      let q = 'SELECT * FROM items';
      let b = [];
      if (kinds) {
        b = kinds.split(',');
        q += ` WHERE kind IN (${b.map(() => '?').join(',')})`;
      }
      q += ' ORDER BY (date IS NULL), date, created_at';
      const { results } = await env.DB.prepare(q).bind(...b).all();
      return json(results.map(parseRow));
    }
    if (m === 'POST' && !id) {
      const { stmt, item } = insertStmt(env, await req.json());
      await stmt.run();
      return json(item, 201);
    }
    const cur = id && (await env.DB.prepare('SELECT * FROM items WHERE id=?').bind(id).first());
    if (id && !cur) return json({ error: 'not found' }, 404);
    if (m === 'GET') return json(parseRow(cur));
    if (m === 'PATCH') {
      const patch = await req.json();
      const c = parseRow(cur);
      const data = { ...c.data, ...(patch.data || {}) };
      for (const k of Object.keys(data)) if (data[k] === null) delete data[k];
      const n = { ...c, ...patch, data, updated_at: now() };
      await env.DB.prepare('UPDATE items SET kind=?,title=?,status=?,date=?,data=?,updated_at=? WHERE id=?')
        .bind(n.kind, n.title, n.status ?? null, n.date || null, JSON.stringify(n.data), n.updated_at, id)
        .run();
      return json(n);
    }
    if (m === 'DELETE') {
      await env.DB.prepare('DELETE FROM items WHERE id=?').bind(id).run();
      return json({ ok: true });
    }
  }

  if (res === 'bulk' && m === 'POST') {
    const { items } = await req.json();
    const made = items.map((it) => insertStmt(env, it));
    for (let i = 0; i < made.length; i += 50) await env.DB.batch(made.slice(i, i + 50).map((x) => x.stmt));
    return json({ inserted: made.length });
  }

  if (res === 'settings') {
    if (m === 'GET') return json(await getSettings(env));
    if (m === 'PUT' && id) {
      const value = await req.json();
      await putSetting(env, id, value);
      return json({ ok: true });
    }
  }

  // Proxy an external calendar's ICS (Google/Outlook block browser CORS). Parsed client-side.
  if (res === 'ics' && m === 'GET') {
    const cals = (await getSettings(env)).calendars || [];
    const cal = cals[Number(url.searchParams.get('i'))];
    if (!cal) return json({ error: 'no such calendar' }, 404);
    const src = cal.url.trim().replace(/^webcal:/i, 'https:');
    const r = await fetch(src, { cf: { cacheTtl: 600, cacheEverything: true } });
    if (!r.ok) return json({ error: `fetch failed: ${r.status}` }, 502);
    return new Response(r.body, { headers: { 'content-type': 'text/calendar; charset=utf-8' } });
  }

  if (res === 'push') {
    if (id === 'key') return json({ key: vapidPublicKey(JSON.parse(env.VAPID_JWK)) });
    if (id === 'subscribe' && m === 'POST') {
      const sub = await req.json();
      const subs = ((await getSettings(env)).push_subs || []).filter((x) => x.endpoint !== sub.endpoint);
      subs.push({ endpoint: sub.endpoint, keys: sub.keys, added: now() });
      await putSetting(env, 'push_subs', subs);
      return json({ ok: true, devices: subs.length });
    }
    if (id === 'test' && m === 'POST') {
      const subs = (await getSettings(env)).push_subs || [];
      const results = await Promise.all(subs.map((s) => sendPush(s, { title: 'Life notifications work', body: 'Prep reminders, work sessions and deadlines will show up like this.', url: '/#/' }, env).catch((e) => String(e))));
      return json({ devices: subs.length, results });
    }
  }

  if (res === 'export' && m === 'GET') {
    const { results } = await env.DB.prepare('SELECT * FROM items').all();
    return json({ items: results.map(parseRow), settings: await getSettings(env) });
  }

  return json({ error: 'not found' }, 404);
}

export default {
  async scheduled(event, env, ctx) {
    ctx.waitUntil(runReminders(env));
  },
  async fetch(req, env) {
    const url = new URL(req.url);
    const p = url.pathname;
    if (p.startsWith('/cal/')) {
      const tok = p.slice(5).replace(/\.ics$/, '');
      if (!safeEq(tok, env.FEED_TOKEN)) return new Response('not found', { status: 404 });
      const { results } = await env.DB.prepare("SELECT * FROM items WHERE kind NOT IN ('meal','lift','weigh','shop','class')").all();
      const body = buildFeed(results.map(parseRow), await getSettings(env));
      return new Response(body, { headers: { 'content-type': 'text/calendar; charset=utf-8', 'cache-control': 'no-cache' } });
    }
    if (p.startsWith('/mcp/')) {
      // Remote MCP endpoint; the secret lives in the path so it works as a URL-only connector.
      if (!env.MCP_TOKEN || !safeEq(p.slice(5).replace(/\/$/, ''), env.MCP_TOKEN)) return new Response('not found', { status: 404 });
      return handleMcp(req, env);
    }
    if (p.startsWith('/api/pushcal/') && req.method === 'POST') {
      // Calendars Life can't read directly (e.g. org Google calendars) get pushed here by an Apps Script.
      const tok = (req.headers.get('authorization') || '').replace(/^Bearer\s+/i, '');
      if (!safeEq(tok, env.PUSH_TOKEN) && !safeEq(tok, env.APP_TOKEN)) return json({ error: 'unauthorized' }, 401);
      const name = decodeURIComponent(p.slice('/api/pushcal/'.length)).slice(0, 60);
      const { events = [] } = await req.json();
      const clean = events.slice(0, 1500).map((e) => ({ title: String(e.title || '(busy)').slice(0, 200), start: String(e.start || ''), end: e.end ? String(e.end) : null, allDay: !!e.allDay, location: e.location ? String(e.location).slice(0, 200) : null })).filter((e) => /^\d{4}-\d{2}-\d{2}/.test(e.start));
      await putSetting(env, 'pushcal:' + name, { updated: now(), events: clean });
      return json({ ok: true, events: clean.length });
    }
    if (p.startsWith('/api/')) {
      const tok = (req.headers.get('authorization') || '').replace(/^Bearer\s+/i, '');
      if (!safeEq(tok, env.APP_TOKEN)) return json({ error: 'unauthorized' }, 401);
      try {
        return await api(req, env, url);
      } catch (e) {
        return json({ error: String(e?.message || e) }, 500);
      }
    }
    return env.ASSETS.fetch(req);
  },
};
