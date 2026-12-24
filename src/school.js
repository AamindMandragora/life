// School sync: assignments become tasks tagged school and school/<COURSE> (e.g. school/CS 374).
// - Canvas: its calendar link (settings.canvas_ics), pulled hourly by the cron and on POST /api/sync/canvas.
// - Gradescope and PrairieLearn: the Life school script (public/school.user.js) runs while you're signed in there and
//   POSTs /api/sync/<source> {items: [{id, title, due, course, link, done}]}.
// Each task keeps fields.sync = "<source>:<id>", so a later sync updates it (title, due date, link) instead of adding
// another. A submitted assignment gets checked off; Life never un-checks one you finished.
import * as db from './store.js';
import { utcToLocal } from '../public/core.js';
import { OWNER } from './auth.js';

export const SOURCES = { canvas: 'Canvas', gradescope: 'Gradescope', prairielearn: 'PrairieLearn' };
// "CS 374", "cs374", "CS_374_ALL" -> "CS 374"
export const courseCode = (s) => { const m = String(s || '').match(/(?:^|[^A-Za-z])([A-Za-z]{2,5})[ _-]?(\d{3})(?!\d)/); return m ? `${m[1].toUpperCase()} ${m[2]}` : null; };

// Any due date as Life's local "YYYY-MM-DDTHH:MM": with a zone (Z, -0600, -06:00) it's converted to yours.
function localDue(v, tz) {
  const s = String(v || '').trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s + 'T23:59';
  const m = s.match(/^(\d{4}-\d{2}-\d{2})[T ](\d{2}:\d{2})(?::\d{2}(?:\.\d+)?)?\s*(Z|[+-]\d{2}:?\d{2})?$/);
  if (!m) return null;
  if (!m[3]) return `${m[1]}T${m[2]}`;
  const off = m[3] === 'Z' ? '+00:00' : m[3].replace(/^([+-]\d{2})(\d{2})$/, '$1:$2');
  const ms = Date.parse(`${m[1]}T${m[2]}:00${off}`);
  return isNaN(ms) ? null : utcToLocal(ms, tz);
}

export async function upsert(env, uid, source, list) {
  if (!SOURCES[source]) throw db.httpError(404, 'Sync sources: ' + Object.keys(SOURCES).join(', '));
  if (!Array.isArray(list)) throw db.httpError(400, 'items must be an array');
  const s = await db.getSettings(env, uid);
  const tz = s.tz || 'America/Chicago';
  const cutoff = utcToLocal(Date.now() - 2 * 864e5, tz).slice(0, 10);
  const all = await db.loadAll(env, uid);
  const have = new Map(all.items.filter((x) => String(x.fields?.sync || '').startsWith(source + ':')).map((x) => [x.fields.sync, x]));
  const make = [];
  let changed = 0, checked = 0;
  for (const a of list.slice(0, 600)) {
    const title = String(a?.title || '').replace(/\s+/g, ' ').trim().slice(0, 200);
    const due = localDue(a?.due, tz);
    if (!title || !due || a.id == null) continue;
    const key = `${source}:${String(a.id).slice(0, 120)}`;
    const link = /^https:\/\//.test(a.link || '') ? String(a.link).slice(0, 500) : null;
    const x = have.get(key);
    if (x) {
      const patch = {};
      // A task you've planned into a work block keeps that block's end as its due; the real date is its deadline.
      if (x.fields.deadline != null) { if (x.fields.deadline !== due) patch.fields = { deadline: due }; }
      else if (x.due !== due) patch.due = due;
      if (x.title !== title) patch.title = title;
      if (link && x.fields.link !== link) patch.fields = { ...(patch.fields || {}), link };
      if (Object.keys(patch).length) { await db.updateItem(env, uid, x.id, patch); changed++; }
      if (a.done && !x.done_at) { await db.completeItem(env, uid, x.id, {}); checked++; }
      continue;
    }
    if (a.done || due.slice(0, 10) < cutoff) continue; // already handed in, or long past: not worth a task
    const code = courseCode(a.course) || courseCode(title);
    make.push({ kind: 'task', title, due, tags: ['school', ...(code ? ['school/' + code] : [])], fields: { sync: key, source: SOURCES[source], ...(link ? { link } : {}) } });
  }
  const made = make.length ? await db.createItems(env, uid, make) : [];
  const res = { added: made.length, changed, checked, seen: list.length, at: new Date().toISOString() };
  await db.putSetting(env, uid, 'sync:' + source, res);
  return res;
}

// ---------- Canvas: the calendar feed ----------
export function parseIcs(text) {
  const out = [];
  let ev = null;
  for (const l of text.replace(/\r?\n[ \t]/g, '').split(/\r?\n/)) {
    if (l === 'BEGIN:VEVENT') ev = {};
    else if (l === 'END:VEVENT') { if (ev) out.push(ev); ev = null; }
    else if (ev) { const i = l.indexOf(':'); if (i > 0) ev[l.slice(0, i).split(';')[0]] = l.slice(i + 1); }
  }
  return out;
}
const unesc = (s) => s.replace(/\\n/g, '\n').replace(/\\([,;\\])/g, '$1');
export const icsTime = (v) => (/^\d{8}$/.test(v) ? `${v.slice(0, 4)}-${v.slice(4, 6)}-${v.slice(6, 8)}` : /^\d{8}T\d{4}/.test(v) ? `${v.slice(0, 4)}-${v.slice(4, 6)}-${v.slice(6, 8)}T${v.slice(9, 11)}:${v.slice(11, 13)}${v.endsWith('Z') ? 'Z' : ''}` : null);

export async function syncCanvas(env, uid) {
  const s = await db.getSettings(env, uid);
  // The owner's link can also be the CANVAS_ICS secret (how v2 had it).
  const link = String(s.canvas_ics || (uid === OWNER && env.CANVAS_ICS) || '').trim().replace(/^webcal:/i, 'https:');
  if (!/^https:\/\//.test(link)) throw db.httpError(400, 'Add your Canvas calendar link first');
  const r = await fetch(link, { headers: { 'user-agent': 'Life school sync' } });
  if (!r.ok) throw db.httpError(502, `Canvas answered ${r.status}`);
  const items = [];
  for (const e of parseIcs(await r.text())) {
    const m = String(e.UID || '').match(/^event-assignment-(\d+)$/);
    if (!m) continue; // only assignments; Canvas calendar events can be a linked calendar instead
    const raw = unesc(e.SUMMARY || '');
    const bracket = raw.match(/\[([^\]]*)\]\s*$/)?.[1] || '';
    const ids = bracket.match(/_(\d+)$/);
    items.push({
      id: m[1], title: raw.replace(/\s*\[[^\]]*\]\s*$/, '').trim() || '(untitled)', due: icsTime(e.DTSTART || ''), course: bracket,
      link: ids ? `${new URL(link).origin}/courses/${ids[1]}/assignments/${m[1]}` : null,
    });
  }
  return upsert(env, uid, 'canvas', items);
}

// Hourly from the cron: everyone with a Canvas link.
export async function syncAllCanvas(env) {
  const { results } = await env.DB.prepare("SELECT user_id FROM settings WHERE key='canvas_ics'").all();
  const users = new Set(results.map((r) => r.user_id));
  if (env.CANVAS_ICS) users.add(OWNER);
  for (const user_id of users) await syncCanvas(env, user_id).catch((e) => console.log('canvas', user_id, e.message));
}

// The userscript: this header (server and key filled in) + public/school-sync.js.
export function userscriptHead(origin, token) {
  return `// ==UserScript==
// @name         Life: school sync
// @namespace    ${origin}
// @version      1.0
// @description  Sends your Gradescope and PrairieLearn due dates to Life while you're on those sites.
// @match        https://www.gradescope.com/*
// @match        https://us.prairielearn.com/*
// @match        https://*.prairielearn.com/*
// @match        https://prairielearn.engr.illinois.edu/*
// @grant        GM_xmlhttpRequest
// @connect      ${new URL(origin).host}
// @run-at       document-idle
// ==/UserScript==
const LIFE = ${JSON.stringify(origin)}, KEY = ${JSON.stringify(token)};
`;
}
