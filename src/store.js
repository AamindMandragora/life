// D1 data access. Every function takes the user id; nothing crosses users.
import { onItemChange } from './game.js';
import { KINDS, REL, DATE_RE, OCC_RE, isTimed, addMin, minutesBetween, normTag, splitRef, matches, sortValue, anchor, occurrences } from '../public/core.js';

export const now = () => new Date().toISOString();
const J = (s, d = {}) => { try { return s ? JSON.parse(s) : d; } catch { return d; } };
const uid16 = () => crypto.randomUUID();

export function httpError(status, message) {
  const e = new Error(message);
  e.status = status;
  return e;
}

export function rowToItem(r, tags = []) {
  return {
    id: r.id, kind: r.kind, title: r.title, body: r.body ?? null,
    start: r.start_at ?? null, end: r.end_at ?? null, due: r.due_at ?? null, done_at: r.done_at ?? null,
    rrule: r.rrule ?? null, occ: J(r.occ), fields: J(r.fields), tags,
    created_at: r.created_at, updated_at: r.updated_at,
  };
}
const rowToRel = (r) => ({ id: r.id, from_id: r.from_id, to_id: r.to_id, to_occ: r.to_occ ?? null, type: r.type, created_at: r.created_at });

// ---------- settings ----------
export async function getSettings(env, uid) {
  const { results } = await env.DB.prepare('SELECT key, value FROM settings WHERE user_id=?').bind(uid).all();
  return Object.fromEntries(results.map((r) => [r.key, J(r.value, null)]));
}
export async function putSetting(env, uid, key, value) {
  if (value === null) return env.DB.prepare('DELETE FROM settings WHERE user_id=? AND key=?').bind(uid, key).run();
  await env.DB.prepare('INSERT INTO settings (user_id,key,value) VALUES (?,?,?) ON CONFLICT(user_id,key) DO UPDATE SET value=excluded.value').bind(uid, key, JSON.stringify(value)).run();
}

// ---------- everything at once (the app loads this) ----------
export async function loadAll(env, uid) {
  const [it, tg, rl, td, vw, wg, st] = await env.DB.batch([
    env.DB.prepare('SELECT * FROM items WHERE user_id=?').bind(uid),
    env.DB.prepare('SELECT item_id, tag FROM item_tags WHERE user_id=?').bind(uid),
    env.DB.prepare('SELECT * FROM rels WHERE user_id=?').bind(uid),
    env.DB.prepare('SELECT path, config FROM tagdefs WHERE user_id=?').bind(uid),
    env.DB.prepare('SELECT * FROM views WHERE user_id=? ORDER BY position, created_at').bind(uid),
    env.DB.prepare('SELECT * FROM widgets WHERE user_id=? ORDER BY position, created_at').bind(uid),
    env.DB.prepare('SELECT key, value FROM settings WHERE user_id=?').bind(uid),
  ]);
  const tm = new Map();
  for (const r of tg.results) (tm.get(r.item_id) || tm.set(r.item_id, []).get(r.item_id)).push(r.tag);
  return {
    items: it.results.map((r) => rowToItem(r, tm.get(r.id) || [])),
    rels: rl.results.map(rowToRel),
    tags: Object.fromEntries(td.results.map((r) => [r.path, J(r.config)])),
    views: vw.results.map((r) => ({ id: r.id, name: r.name, config: J(r.config), position: r.position })),
    widgets: wg.results.map((r) => ({ id: r.id, name: r.name, code: r.code, config: J(r.config), position: r.position, updated_at: r.updated_at })),
    settings: Object.fromEntries(st.results.map((r) => [r.key, J(r.value, null)])),
  };
}

async function allItems(env, uid) {
  const [it, tg] = await env.DB.batch([
    env.DB.prepare('SELECT * FROM items WHERE user_id=?').bind(uid),
    env.DB.prepare('SELECT item_id, tag FROM item_tags WHERE user_id=?').bind(uid),
  ]);
  const tm = new Map();
  for (const r of tg.results) (tm.get(r.item_id) || tm.set(r.item_id, []).get(r.item_id)).push(r.tag);
  return it.results.map((r) => rowToItem(r, tm.get(r.id) || []));
}

// f: the shared filter (core.matches) plus sort ('date', '-date', 'title', a field), limit.
export async function listItems(env, uid, f = {}, today = null) {
  let out = (await allItems(env, uid)).filter((x) => matches(x, f, today));
  const s = f.sort || 'date';
  const desc = s.startsWith('-'), key = desc ? s.slice(1) : s;
  out.sort((a, b) => sortValue(a, key).localeCompare(sortValue(b, key)) * (desc ? -1 : 1) || a.created_at.localeCompare(b.created_at));
  if (f.limit) out = out.slice(0, Number(f.limit));
  return out;
}

export async function getItem(env, uid, id) {
  if (!id) throw httpError(400, 'id is required');
  id = splitRef(id).id;
  let r = await env.DB.prepare('SELECT * FROM items WHERE user_id=? AND id=?').bind(uid, id).first();
  if (!r && id.length >= 4) {
    const { results } = await env.DB.prepare('SELECT * FROM items WHERE user_id=? AND id LIKE ? LIMIT 2').bind(uid, id.replace(/[%_]/g, '') + '%').all();
    if (results.length > 1) throw httpError(400, 'That id prefix matches more than one item; use more characters');
    r = results[0];
  }
  if (!r) throw httpError(404, 'No item with id ' + id);
  const { results: t } = await env.DB.prepare('SELECT tag FROM item_tags WHERE item_id=?').bind(r.id).all();
  return rowToItem(r, t.map((x) => x.tag));
}

// ---------- validation: the required fields per kind, and nothing else ----------
const clean = (o) => { const x = { ...(o || {}) }; for (const k of Object.keys(x)) if (x[k] === null || x[k] === undefined) delete x[k]; return x; };
const cleanTags = (ts) => [...new Set((Array.isArray(ts) ? ts : String(ts || '').split(',')).map(normTag).filter(Boolean))];
function checkDate(name, v) {
  if (v == null) return;
  if (!DATE_RE.test(v)) throw httpError(400, `${name} must be YYYY-MM-DD or YYYY-MM-DDTHH:MM (got ${v})`);
}
export function validate(x) {
  if (!KINDS.includes(x.kind)) throw httpError(400, 'kind must be task, event or info');
  if (!x.title) throw httpError(400, 'title is required');
  checkDate('start', x.start); checkDate('end', x.end); checkDate('due', x.due);
  if (x.kind === 'task' && !x.due) throw httpError(400, 'A task needs a due date (due)');
  if (x.kind === 'event') {
    if (!x.start || !x.end) throw httpError(400, 'An event needs start and end (or start and minutes)');
    if (isTimed(x.start) !== isTimed(x.end)) throw httpError(400, 'start and end must both be dates (all day) or both be date-times');
    if (x.end < x.start) throw httpError(400, 'end is before start');
  }
  if (x.kind === 'info' && !String(x.body || '').trim()) throw httpError(400, 'An info needs a body');
  if (x.rrule && x.kind === 'info') throw httpError(400, 'Only tasks and events repeat');
}
// Normalizes an incoming item. Accepts shorthands: minutes (event length), date (start or due), notes (body).
function normalize(it) {
  if (!it || typeof it !== 'object') throw httpError(400, 'item must be an object');
  const kind = it.kind || it.type;
  const x = {
    kind,
    title: String(it.title ?? it.name ?? '').trim(),
    body: it.body ?? it.notes ?? null,
    start: it.start ?? (kind === 'event' ? it.date : null) ?? null,
    end: it.end ?? null,
    due: it.due ?? (kind === 'task' ? it.date : null) ?? null,
    // Completion times always come from the server clock, so nothing can be backdated.
    done_at: it.done_at || it.done === true ? now() : null,
    rrule: it.rrule ? String(it.rrule).replace(/^RRULE:/i, '') : null,
    occ: it.occ || {},
    fields: clean(it.fields),
    tags: cleanTags(it.tags),
  };
  if (x.kind === 'event' && x.start && !x.end && it.minutes != null) x.end = isTimed(x.start) ? addMin(x.start, Number(it.minutes)) : x.start;
  if (x.kind !== 'event') { x.start = null; x.end = null; }
  if (x.kind !== 'task') x.due = null;
  if (x.kind === 'info') x.done_at = null;
  return x;
}

const insertItem = (env, uid, x) => env.DB.prepare('INSERT INTO items (id,user_id,kind,title,body,start_at,end_at,due_at,done_at,rrule,occ,fields,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)')
  .bind(x.id, uid, x.kind, x.title, x.body, x.start, x.end, x.due, x.done_at, x.rrule, JSON.stringify(x.occ || {}), JSON.stringify(x.fields || {}), x.created_at, x.updated_at);
const tagStmts = (env, uid, id, tags) => tags.map((t) => env.DB.prepare('INSERT OR IGNORE INTO item_tags (item_id,user_id,tag) VALUES (?,?,?)').bind(id, uid, t));
const relStmt = (env, uid, r) => env.DB.prepare('INSERT INTO rels (id,user_id,from_id,to_id,to_occ,type,created_at) VALUES (?,?,?,?,?,?,?)').bind(r.id, uid, r.from_id, r.to_id, r.to_occ || null, r.type, r.created_at);

// Checks a relation against the kinds it connects (custom types are allowed between anything).
function checkRel(type, a, b) {
  if (!type || !/^[a-z][a-z0-9-]{0,30}$/.test(type)) throw httpError(400, 'relation type must be a short lowercase word');
  if (a.id === b.id) throw httpError(400, 'An item cannot relate to itself');
  const d = REL[type];
  if (!d) return;
  if (d.from !== 'any' && a.kind !== d.from) throw httpError(400, `"${type}" goes from a ${d.from} (got a ${a.kind}: ${a.title})`);
  if (b.kind !== d.to) throw httpError(400, `"${type}" points at a${d.to === 'event' || d.to === 'info' ? 'n' : ''} ${d.to} (got a ${b.kind}: ${b.title})`);
}

// list: items, each optionally with rels: [{type, to, occ}] (this item -> to) or [{type, from}] (from -> this item).
// Items in the same call can refer to each other by a temporary "id" they give themselves.
export async function createItems(env, uid, list, opts = {}) {
  const t = now();
  const made = list.map((it) => {
    const x = normalize(it);
    validate(x);
    return { ...x, id: it.id && /^[A-Za-z0-9_-]{8,64}$/.test(it.id) ? it.id : uid16(), created_at: t, updated_at: t, _rels: it.rels || it.links || [] };
  });
  const local = new Map(made.map((m) => [m.id, m]));
  const stmts = [];
  for (const m of made) stmts.push(insertItem(env, uid, m), ...tagStmts(env, uid, m.id, m.tags));
  const rels = [];
  for (const m of made) {
    for (const r of m._rels) {
      if (!r?.type || (!r.to && !r.from)) continue;
      const other = splitRef(r.to || r.from, r.occ || r.to_occ);
      const o = local.get(other.id) || (await getItem(env, uid, other.id));
      const [a, b] = r.to ? [m, o] : [o, m];
      checkRel(r.type, a, b);
      const rel = { id: uid16(), from_id: a.id, to_id: b.id, to_occ: r.to && b.rrule ? other.occ : null, type: r.type, created_at: t };
      rels.push(rel);
      stmts.push(relStmt(env, uid, rel));
    }
  }
  for (let i = 0; i < stmts.length; i += 80) await env.DB.batch(stmts.slice(i, i + 80));
  if (!opts.imported) for (const m of made) if (m.done_at) await onItemChange(env, uid, null, m);
  for (const id of new Set(rels.filter((r) => r.type === 'during').map((r) => r.from_id))) await syncDuring(env, uid, id);
  return made.map(({ _rels, ...x }) => ({ ...x, rels: rels.filter((r) => r.from_id === x.id || r.to_id === x.id) }));
}

// patch: any item field replaces; fields merges (null deletes a key); tags replaces; add_tags / remove_tags;
// occ merges per occurrence (null removes one); minutes sets an event's end from its start; rels adds relations.
export async function updateItem(env, uid, id, patch) {
  const c = await getItem(env, uid, id);
  const n = { ...c, fields: { ...c.fields }, occ: { ...c.occ } };
  for (const k of ['kind', 'title', 'body', 'start', 'end', 'due', 'rrule']) if (patch[k] !== undefined) n[k] = patch[k] === '' && k !== 'title' ? null : patch[k];
  if (patch.notes !== undefined && patch.body === undefined) n.body = patch.notes || null;
  if (patch.done_at !== undefined) n.done_at = patch.done_at ? c.done_at || now() : null;
  if (patch.done !== undefined) n.done_at = patch.done ? c.done_at || now() : null;
  if (typeof n.title === 'string') n.title = n.title.trim();
  if (n.rrule) n.rrule = String(n.rrule).replace(/^RRULE:/i, '');
  for (const [k, v] of Object.entries(patch.fields || {})) { if (v === null || v === '') delete n.fields[k]; else n.fields[k] = v; }
  for (const [k, v] of Object.entries(patch.occ || {})) {
    if (!OCC_RE.test(k)) throw httpError(400, 'occ keys are YYYY-MM-DD');
    if (v === null) { delete n.occ[k]; continue; }
    const o = { ...(n.occ[k] || {}), ...v };
    if (v.done_at !== undefined) o.done_at = v.done_at ? n.occ[k]?.done_at || now() : null;
    for (const kk of Object.keys(o)) if (o[kk] === null || o[kk] === false) delete o[kk];
    if (Object.keys(o).length) n.occ[k] = o; else delete n.occ[k];
  }
  if (patch.minutes != null && n.start && isTimed(n.start)) n.end = addMin(n.start, Number(patch.minutes));
  // Moving an event's start without giving an end keeps its length.
  if (c.kind === 'event' && patch.start !== undefined && patch.end === undefined && patch.minutes == null && c.start && c.end && n.start) {
    if (isTimed(c.start) && isTimed(n.start)) n.end = addMin(n.start, minutesBetween(c.start, c.end));
    else if (!isTimed(c.start) && !isTimed(n.start)) n.end = addMin(n.start + 'T00:00', minutesBetween(c.start, c.end)).slice(0, 10);
  }
  if (n.kind !== 'event') { n.start = null; n.end = null; }
  if (n.kind !== 'task') n.due = null;
  if (n.kind === 'info') { n.rrule = null; n.occ = {}; n.done_at = null; }
  validate(n);
  let tags = c.tags;
  if (patch.tags !== undefined) tags = cleanTags(patch.tags);
  if (patch.add_tags) tags = cleanTags([...tags, ...cleanTags(patch.add_tags)]);
  if (patch.remove_tags) { const rm = new Set(cleanTags(patch.remove_tags)); tags = tags.filter((x) => !rm.has(x)); }
  n.tags = tags;
  n.updated_at = now();
  const stmts = [env.DB.prepare('UPDATE items SET kind=?,title=?,body=?,start_at=?,end_at=?,due_at=?,done_at=?,rrule=?,occ=?,fields=?,updated_at=? WHERE user_id=? AND id=?')
    .bind(n.kind, n.title, n.body ?? null, n.start, n.end, n.due, n.done_at, n.rrule || null, JSON.stringify(n.occ), JSON.stringify(n.fields), n.updated_at, uid, c.id)];
  if (tags !== c.tags) stmts.push(env.DB.prepare('DELETE FROM item_tags WHERE item_id=?').bind(c.id), ...tagStmts(env, uid, c.id, tags));
  await env.DB.batch(stmts);
  await onItemChange(env, uid, c, n);
  if (c.kind === 'event' && (c.start !== n.start || c.end !== n.end || c.rrule !== n.rrule || JSON.stringify(c.occ) !== JSON.stringify(n.occ) || n.kind !== 'event')) await syncTasksOf(env, uid, c.id);
  const rels = [];
  for (const r of patch.rels || []) rels.push(await addRel(env, uid, r.to ? { from: c.id, to: r.to, occ: r.occ, type: r.type } : { from: r.from, to: c.id, type: r.type }));
  return rels.length ? { ...n, rels } : n;
}

// Done / not done. A repeating item is done one occurrence at a time (on = YYYY-MM-DD).
export async function completeItem(env, uid, id, { on, undo } = {}) {
  const ref = splitRef(id, on);
  const c = await getItem(env, uid, ref.id);
  if (c.kind === 'info') throw httpError(400, 'An info cannot be done');
  if (c.rrule) {
    if (!ref.occ) throw httpError(400, 'This repeats: say which occurrence (YYYY-MM-DD), e.g. id@2026-12-21');
    return updateItem(env, uid, c.id, { occ: { [ref.occ]: { done_at: undo ? null : now() } } });
  }
  return updateItem(env, uid, c.id, { done_at: undo ? null : now() });
}

export async function deleteItem(env, uid, id) {
  const c = await getItem(env, uid, id);
  const hung = c.kind === 'event' ? (await env.DB.prepare("SELECT from_id FROM rels WHERE user_id=? AND to_id=? AND type='during'").bind(uid, c.id).all()).results.map((r) => r.from_id) : [];
  await env.DB.batch([
    env.DB.prepare('DELETE FROM items WHERE user_id=? AND id=?').bind(uid, c.id),
    env.DB.prepare('DELETE FROM item_tags WHERE item_id=?').bind(c.id),
    env.DB.prepare('DELETE FROM rels WHERE user_id=? AND (from_id=? OR to_id=?)').bind(uid, c.id, c.id),
  ]);
  for (const t of new Set(hung)) await syncDuring(env, uid, t);
  return { deleted: c.id, title: c.title };
}

// ---------- relations ----------
export async function listRels(env, uid, id) {
  const q = id ? env.DB.prepare('SELECT * FROM rels WHERE user_id=? AND (from_id=? OR to_id=?)').bind(uid, id, id) : env.DB.prepare('SELECT * FROM rels WHERE user_id=?').bind(uid);
  return (await q.all()).results.map(rowToRel);
}
// r: {from, to (or "id@YYYY-MM-DD"), occ?, type}
export async function addRel(env, uid, r) {
  if (!r.from || !r.to || !r.type) throw httpError(400, 'from, to and type are required');
  const ref = splitRef(r.to, r.occ || r.to_occ);
  const [a, b] = await Promise.all([getItem(env, uid, r.from), getItem(env, uid, ref.id)]);
  checkRel(String(r.type), a, b);
  const occ = b.rrule ? ref.occ : null;
  const dup = await env.DB.prepare("SELECT * FROM rels WHERE user_id=? AND from_id=? AND to_id=? AND type=? AND IFNULL(to_occ,'')=?").bind(uid, a.id, b.id, String(r.type), occ || '').first();
  if (dup) return rowToRel(dup);
  const rel = { id: uid16(), from_id: a.id, to_id: b.id, to_occ: occ, type: String(r.type), created_at: now() };
  await relStmt(env, uid, rel).run();
  if (rel.type === 'during') await syncDuring(env, uid, a.id);
  return rel;
}
export async function deleteRel(env, uid, id) {
  const r = await env.DB.prepare('SELECT from_id, type FROM rels WHERE user_id=? AND id=?').bind(uid, id).first();
  await env.DB.prepare('DELETE FROM rels WHERE user_id=? AND id=?').bind(uid, id).run();
  if (r?.type === 'during') await syncDuring(env, uid, r.from_id);
  return { ok: true };
}

// ---------- tasks scheduled during events ----------
// A task you scheduled into an event (a work block) is due when that event ends, and moves with it.
// Its own due date is kept as fields.deadline, and comes back when it's no longer scheduled anywhere.
function endOf(ev, occ) {
  if (!ev.rrule) return ev.end || ev.start;
  const from = occ || new Date().toISOString().slice(0, 10);
  const o = occurrences([ev], from, addMin(from + 'T00:00', 400 * 1440).slice(0, 10)).find((q) => !occ || q.key === occ);
  return o ? o.end || o.start : null;
}
export async function syncDuring(env, uid, taskId) {
  const t = await getItem(env, uid, taskId).catch(() => null);
  if (!t || t.kind !== 'task' || t.rrule) return;
  const links = (await env.DB.prepare("SELECT to_id, to_occ FROM rels WHERE user_id=? AND from_id=? AND type='during'").bind(uid, t.id).all()).results;
  const ends = [];
  for (const l of links) { const ev = await getItem(env, uid, l.to_id).catch(() => null); const e = ev && ev.kind === 'event' ? endOf(ev, l.to_occ) : null; if (e) ends.push(e); }
  const fields = { ...t.fields };
  let due = t.due;
  if (ends.length) {
    if (fields.deadline == null) fields.deadline = t.due;
    due = ends.sort().at(-1);
  } else if (fields.deadline != null) {
    due = fields.deadline;
    delete fields.deadline;
  }
  if (due === t.due && JSON.stringify(fields) === JSON.stringify(t.fields)) return;
  await env.DB.prepare('UPDATE items SET due_at=?, fields=?, updated_at=? WHERE user_id=? AND id=?').bind(due, JSON.stringify(fields), now(), uid, t.id).run();
}
async function syncTasksOf(env, uid, eventId) {
  const ts = (await env.DB.prepare("SELECT DISTINCT from_id FROM rels WHERE user_id=? AND to_id=? AND type='during'").bind(uid, eventId).all()).results;
  for (const r of ts) await syncDuring(env, uid, r.from_id);
}

// ---------- tags ----------
export async function listTags(env, uid) {
  const [{ results: rows }, { results: counts }] = await Promise.all([
    env.DB.prepare('SELECT path, config FROM tagdefs WHERE user_id=?').bind(uid).all(),
    env.DB.prepare('SELECT tag, COUNT(*) n FROM item_tags WHERE user_id=? GROUP BY tag').bind(uid).all(),
  ]);
  const out = {};
  for (const r of rows) out[r.path] = { ...J(r.config), count: 0 };
  for (const c of counts) (out[c.tag] ||= { count: 0 }).count = c.n;
  return out;
}
export async function putTag(env, uid, path, config) {
  const p = normTag(path);
  if (!p) throw httpError(400, 'tag path required');
  const { count, ...cfg } = config || {};
  await env.DB.prepare('INSERT INTO tagdefs (user_id,path,config) VALUES (?,?,?) ON CONFLICT(user_id,path) DO UPDATE SET config=excluded.config').bind(uid, p, JSON.stringify(cfg)).run();
  return { path: p, config: cfg };
}
export async function deleteTag(env, uid, path) {
  const p = normTag(path);
  await env.DB.batch([
    env.DB.prepare("DELETE FROM tagdefs WHERE user_id=? AND (path=? OR path LIKE ? || '/%')").bind(uid, p, p),
    env.DB.prepare("DELETE FROM item_tags WHERE user_id=? AND (tag=? OR tag LIKE ? || '/%')").bind(uid, p, p),
  ]);
  return { ok: true };
}
// Renames a tag and everything nested under it.
export async function renameTag(env, uid, from, to) {
  const a = normTag(from), b = normTag(to);
  if (!a || !b) throw httpError(400, 'from and to are required');
  if (b.startsWith(a + '/')) throw httpError(400, 'cannot move a tag inside itself');
  const sub = (col, tbl) => env.DB.prepare(`UPDATE OR IGNORE ${tbl} SET ${col} = ? || substr(${col}, ?) WHERE user_id=? AND (${col}=? OR ${col} LIKE ? || '/%')`).bind(b, a.length + 1, uid, a, a);
  await env.DB.batch([sub('tag', 'item_tags'), sub('path', 'tagdefs'), env.DB.prepare("DELETE FROM item_tags WHERE user_id=? AND (tag=? OR tag LIKE ? || '/%')").bind(uid, a, a)]);
  return { ok: true, from: a, to: b };
}

// ---------- views and widgets (same shape: name + config, widgets also have code) ----------
export async function saveView(env, uid, id, v) {
  if (!v?.name) throw httpError(400, 'name is required');
  const vid = id || uid16();
  await env.DB.prepare('INSERT INTO views (id,user_id,name,config,position,created_at) VALUES (?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET name=excluded.name, config=excluded.config, position=excluded.position WHERE views.user_id=excluded.user_id')
    .bind(vid, uid, String(v.name).slice(0, 80), JSON.stringify(v.config || {}), Number(v.position) || 0, now()).run();
  return { id: vid, name: v.name, config: v.config || {}, position: Number(v.position) || 0 };
}
export async function deleteView(env, uid, id) {
  await env.DB.prepare('DELETE FROM views WHERE user_id=? AND id=?').bind(uid, id).run();
  return { ok: true };
}
export async function saveWidget(env, uid, id, w) {
  if (!w?.name || typeof w.code !== 'string') throw httpError(400, 'name and code are required');
  if (w.code.length > 100000) throw httpError(400, 'widget code is limited to 100 KB');
  const wid = id || uid16(), t = now();
  await env.DB.prepare('INSERT INTO widgets (id,user_id,name,code,config,position,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET name=excluded.name, code=excluded.code, config=excluded.config, position=excluded.position, updated_at=excluded.updated_at WHERE widgets.user_id=excluded.user_id')
    .bind(wid, uid, String(w.name).slice(0, 80), w.code, JSON.stringify(w.config || {}), Number(w.position) || 0, t, t).run();
  return { id: wid, name: w.name, code: w.code, config: w.config || {}, position: Number(w.position) || 0, updated_at: t };
}
export async function deleteWidget(env, uid, id) {
  await env.DB.prepare('DELETE FROM widgets WHERE user_id=? AND id=?').bind(uid, id).run();
  return { ok: true };
}

export { anchor };
