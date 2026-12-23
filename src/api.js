// Life REST API under /api. See API.md.
import * as db from './store.js';
import { upsert, syncCanvas } from './school.js';
import { transit } from './transit.js';
import { occurrences, utcToLocal, addDay, matches, relIndex, REL, KINDS, liveItems } from '../public/core.js';
import { makeToken } from './auth.js';
import { handleSocial, userName, ensureHandle, friendsOf, requestsOf, friendIds, loginsOf, sharesOf } from './social.js';
import { handleGame } from './game.js';
import { widgetData } from './widgetdata.js';

export const json = (d, status = 200, headers = {}) => new Response(JSON.stringify(d), { status, headers: { 'content-type': 'application/json', ...headers } });
const PRIVATE = new Set(['push_subs', 'push_last', 'push_log', 'nudged']);
const publicSettings = (s) => Object.fromEntries(Object.entries(s).filter(([k]) => !PRIVATE.has(k)));

export async function localNow(env, uid, settings) {
  const tz = (settings || (await db.getSettings(env, uid))).tz || 'America/Chicago';
  return utcToLocal(Date.now(), tz);
}

// Occurrences in a window, flattened for clients: one row per event occurrence or task due.
export function rangeRows(items, from, to, f = {}) {
  return occurrences(items.filter((x) => matches(x, { kind: f.kind, tag: f.tag, q: f.q })), from, to).map((o) => ({
    ref: o.ref, id: o.x.id, occ: o.key, kind: o.x.kind, title: o.x.title,
    start: o.x.kind === 'event' ? o.start : null, end: o.end, due: o.x.kind === 'task' ? o.start : null,
    all_day: o.allDay, done: o.done, repeats: !!o.x.rrule, tags: o.x.tags, fields: o.x.fields,
  }));
}

// The day at a glance: events, tasks due, overdue tasks, and what hangs on each event.
export function dayView(all, day, nowL) {
  const R = relIndex(all.rels);
  const byId = new Map(all.items.map((x) => [x.id, x]));
  const items = liveItems(all.items, all.tags);
  const rows = rangeRows(items, day, day);
  const hang = (r, type) => R.in(r.id, type, r.occ ?? undefined).map((l) => byId.get(l.from_id)).filter(Boolean).map((t) => ({ id: t.id, title: t.title, done: !!t.done_at }));
  return {
    date: day, now: nowL,
    events: rows.filter((r) => r.kind === 'event').map((r) => ({ ...r, before: hang(r, 'before'), during: hang(r, 'during'), after: hang(r, 'after') })),
    due: rows.filter((r) => r.kind === 'task'),
    overdue: items.filter((x) => matches(x, { kind: 'task', due: 'overdue' }, day)).map((x) => ({ id: x.id, title: x.title, due: x.due, tags: x.tags })),
  };
}

// An item with its relations spelled out both ways.
export async function itemDetail(env, uid, id) {
  const x = await db.getItem(env, uid, id);
  const rels = await db.listRels(env, uid, x.id);
  const others = new Map();
  for (const r of rels) for (const o of [r.from_id, r.to_id]) if (o !== x.id && !others.has(o)) others.set(o, await db.getItem(env, uid, o).catch(() => null));
  return {
    ...x,
    rels: rels.map((r) => {
      const out = r.from_id === x.id, o = others.get(out ? r.to_id : r.from_id);
      return { id: r.id, type: r.type, direction: out ? 'out' : 'in', reads: out ? REL[r.type]?.reads || r.type : REL[r.type]?.inverse || r.type, other: o ? { id: o.id, kind: o.kind, title: o.title } : null, occ: r.to_occ || undefined };
    }),
  };
}

export async function handleApi(req, env, url, uid) {
  const m = req.method;
  const parts = url.pathname.split('/').filter(Boolean).slice(1).map(decodeURIComponent);
  const [res, id, sub] = parts;
  const body = async () => { try { return await req.json(); } catch { throw db.httpError(400, 'Body must be JSON'); } };
  const sp = Object.fromEntries(url.searchParams);

  if (!res) return json({ api: 'life', version: 3, docs: `${url.origin}/api.md`, sdk: `${url.origin}/sdk.js`, kinds: KINDS, relations: REL });
  const game = await handleGame(req, env, url, uid, res, id, sub, { friendIds, userName });
  if (game) return game;
  const social = await handleSocial(req, env, url, uid, res, id, sub);
  if (social) return social;
  if (res === 'me') return json({ user: uid, name: await userName(env, uid), handle: await ensureHandle(env, uid), logins: await loginsOf(env, uid) });
  if (res === 'all' && m === 'GET') {
    const all = await db.loadAll(env, uid);
    const [name, handle, friends, requests, logins, shares] = await Promise.all([userName(env, uid), ensureHandle(env, uid), friendsOf(env, uid), requestsOf(env, uid), loginsOf(env, uid), sharesOf(env, uid)]);
    return json({ ...all, settings: publicSettings(all.settings), user: uid, name, handle, friends, requests, logins, shares, now: await localNow(env, uid, all.settings) });
  }

  if (res === 'items') {
    if (!id) {
      if (m === 'GET') {
        const f = { ...sp };
        if (sp.where) try { f.where = JSON.parse(sp.where); } catch { throw db.httpError(400, 'where must be JSON'); }
        return json(await db.listItems(env, uid, f, (await localNow(env, uid)).slice(0, 10)));
      }
      if (m === 'POST') {
        const b = await body();
        const list = Array.isArray(b) ? b : Array.isArray(b.items) ? b.items : [b];
        const made = await db.createItems(env, uid, list);
        return json(Array.isArray(b) || b.items ? made : made[0], 201);
      }
    } else {
      if (sub === 'done' && m === 'POST') {
        const b = await req.json().catch(() => ({}));
        return json(await db.completeItem(env, uid, id, { on: b.on || sp.on, undo: b.undo || sp.undo === '1' }));
      }
      if (m === 'GET') return json(await itemDetail(env, uid, id));
      if (m === 'PATCH' || m === 'PUT') return json(await db.updateItem(env, uid, id, await body()));
      if (m === 'DELETE') return json(await db.deleteItem(env, uid, id));
    }
  }

  if (res === 'widget' && m === 'GET') return json(await widgetData(env, uid, sp));
  if (res === 'range' && m === 'GET') {
    const nowL = await localNow(env, uid);
    const from = sp.from || nowL.slice(0, 10), to = sp.to || addDay(from, 6);
    const { items, tags } = await db.loadAll(env, uid);
    return json(rangeRows(liveItems(items, tags, sp.tag), from, to, sp));
  }
  if ((res === 'day' || res === 'today') && m === 'GET') {
    const all = await db.loadAll(env, uid);
    const nowL = await localNow(env, uid, all.settings);
    return json(dayView(all, id || sp.date || nowL.slice(0, 10), nowL));
  }

  if (res === 'rels') {
    if (m === 'GET') return json(await db.listRels(env, uid, sp.item));
    if (m === 'POST' && !id) {
      const b = await body();
      const list = Array.isArray(b) ? b : [b];
      const out = [];
      for (const r of list) out.push(await db.addRel(env, uid, { from: r.from || r.from_id, to: r.to || r.to_id, occ: r.occ || r.to_occ, type: r.type }));
      return json(Array.isArray(b) ? out : out[0], 201);
    }
    if (m === 'DELETE' && id) return json(await db.deleteRel(env, uid, id));
  }

  if (res === 'tags') {
    const path = parts.slice(1).join('/');
    if (m === 'GET') return json(await db.listTags(env, uid));
    if (m === 'POST' && path === 'rename') { const b = await body(); return json(await db.renameTag(env, uid, b.from, b.to)); }
    if (m === 'PUT' && path) return json(await db.putTag(env, uid, path, await body()));
    if (m === 'DELETE' && path) return json(await db.deleteTag(env, uid, path));
  }

  if (res === 'views') {
    if (m === 'GET') return json((await db.loadAll(env, uid)).views);
    if (m === 'POST' && !id) return json(await db.saveView(env, uid, null, await body()), 201);
    if ((m === 'PUT' || m === 'PATCH') && id) return json(await db.saveView(env, uid, id, await body()));
    if (m === 'DELETE' && id) return json(await db.deleteView(env, uid, id));
  }
  if (res === 'widgets') {
    if (m === 'GET') return json((await db.loadAll(env, uid)).widgets);
    if (m === 'POST' && !id) return json(await db.saveWidget(env, uid, null, await body()), 201);
    if ((m === 'PUT' || m === 'PATCH') && id) return json(await db.saveWidget(env, uid, id, await body()));
    if (m === 'DELETE' && id) return json(await db.deleteWidget(env, uid, id));
  }

  if (res === 'settings') {
    if (m === 'GET') return json(publicSettings(await db.getSettings(env, uid)));
    if (m === 'PUT' && id) {
      if (PRIVATE.has(id)) throw db.httpError(400, 'That setting is managed by the server');
      await db.putSetting(env, uid, id, await body());
      return json({ ok: true });
    }
    if (m === 'DELETE' && id) {
      if (PRIVATE.has(id)) throw db.httpError(400, 'That setting is managed by the server');
      await env.DB.prepare('DELETE FROM settings WHERE user_id=? AND key=?').bind(uid, id).run();
      return json({ ok: true });
    }
  }

  // Buses (MTD): near | departures | go | plan | search. Needs the MTD_API_KEY secret.
  if (res === 'transit' && m === 'GET') return json(await transit(env, id, sp, await db.getSettings(env, uid)));

  // School sync: GET status; POST /sync/canvas pulls Canvas now; POST /sync/<source> {items} from the school script.
  if (res === 'sync') {
    if (m === 'GET') return json(Object.fromEntries(Object.entries(await db.getSettings(env, uid)).filter(([k]) => k.startsWith('sync:')).map(([k, v]) => [k.slice(5), v])));
    if (m === 'POST' && id) {
      const b = await req.json().catch(() => ({}));
      if (id === 'canvas' && !Array.isArray(b.items)) return json(await syncCanvas(env, uid));
      return json(await upsert(env, uid, id, b.items));
    }
  }

  // A linked calendar's iCal file, fetched here so the browser can read it (calendar hosts don't allow cross-origin reads).
  if (res === 'ics' && m === 'GET') {
    const cals = (await db.getSettings(env, uid)).calendars || [];
    const cal = cals[Number(url.searchParams.get('i'))];
    if (!cal) return json({ error: 'No such calendar' }, 404);
    const link = String(cal.url || '').trim().replace(/^webcal:/i, 'https:');
    if (!/^https:\/\//i.test(link)) return json({ error: 'The link should start with https:// or webcal://' }, 400);
    const r = await fetch(link, { headers: { 'user-agent': 'Life calendar' }, cf: { cacheTtl: 600, cacheEverything: true } });
    if (!r.ok) return json({ error: `the calendar answered ${r.status}` }, 502);
    return new Response(r.body, { headers: { 'content-type': 'text/calendar; charset=utf-8' } });
  }

  if (res === 'tokens') {
    if (m === 'GET') return json((await env.DB.prepare('SELECT substr(hash,1,12) id, scope, label, created_at, last_used FROM tokens WHERE user_id=?').bind(uid).all()).results);
    if (m === 'POST') {
      const b = await req.json().catch(() => ({}));
      const scope = ['api', 'feed', 'mcp'].includes(b.scope) ? b.scope : 'api';
      const token = await makeToken(env, uid, scope, b.label || null);
      return json({ token, scope, ...(scope === 'feed' ? { url: `${url.origin}/cal/${token}.ics` } : scope === 'mcp' ? { url: `${url.origin}/mcp/${token}` } : {}) }, 201);
    }
    if ((m === 'PATCH' || m === 'PUT') && id) {
      const b = await req.json().catch(() => ({}));
      const label = String(b.label ?? '').trim().slice(0, 60) || null;
      await env.DB.prepare('UPDATE tokens SET label=? WHERE user_id=? AND substr(hash,1,12)=?').bind(label, uid, id).run();
      return json({ ok: true, id, label });
    }
    if (m === 'DELETE' && id) { await env.DB.prepare('DELETE FROM tokens WHERE user_id=? AND substr(hash,1,12)=?').bind(uid, id).run(); return json({ ok: true }); }
  }

  if (res === 'export' && m === 'GET') {
    const all = await db.loadAll(env, uid);
    return json({ version: 3, exported_at: new Date().toISOString(), ...all, settings: publicSettings(all.settings) });
  }
  if (res === 'import' && m === 'POST') {
    // Restores an export: {items, rels} with their ids (existing ids are skipped).
    const b = await body();
    const have = new Set((await db.loadAll(env, uid)).items.map((x) => x.id));
    const items = (b.items || []).filter((x) => !have.has(x.id));
    const made = await db.createItems(env, uid, items.map(({ rels, ...x }) => x), { imported: true });
    let rels = 0;
    for (const r of b.rels || []) { try { await db.addRel(env, uid, { from: r.from_id, to: r.to_id, occ: r.to_occ, type: r.type }); rels++; } catch {} }
    return json({ created: made.length, rels });
  }
  return json({ error: 'not found' }, 404);
}
