// D1 data access for Life v2. Every function takes the user id; nothing crosses users.
import { FORMS, TYPES, normTag, utcToLocal, isDone, formKey, doneStatus, repeatsAfter, nextAfterDone, matchQuery, splitRef, occStart, prepDue } from '../public/model.js';

export const now = () => new Date().toISOString();
const J = (s, d = {}) => { try { return s ? JSON.parse(s) : d; } catch { return d; } };

export function rowToEntry(r, tags = []) {
  return { id: r.id, type: r.type, form: r.form, title: r.title, status: r.status, date: r.date, minutes: r.minutes, rrule: r.rrule, notes: r.notes, data: J(r.data), tags, created_at: r.created_at, updated_at: r.updated_at };
}
const rowToLink = (r) => ({ id: r.id, from_id: r.from_id, to_id: r.to_id, to_occ: r.to_occ ?? null, type: r.type, offset_min: r.offset_min, data: J(r.data), created_at: r.created_at });

export async function getSettings(env, uid) {
  const { results } = await env.DB.prepare('SELECT key, value FROM settings WHERE user_id=?').bind(uid).all();
  return Object.fromEntries(results.map((r) => [r.key, J(r.value, null)]));
}
export async function putSetting(env, uid, key, value) {
  await env.DB.prepare('INSERT INTO settings (user_id,key,value) VALUES (?,?,?) ON CONFLICT(user_id,key) DO UPDATE SET value=excluded.value').bind(uid, key, JSON.stringify(value)).run();
}
export async function localNow(env, uid, settings) {
  const tz = (settings || (await getSettings(env, uid))).tz || 'America/Chicago';
  return utcToLocal(Date.now(), tz);
}

async function tagMap(env, uid, ids = null) {
  const { results } = await env.DB.prepare('SELECT entry_id, tag FROM entry_tags WHERE user_id=?').bind(uid).all();
  const m = new Map();
  for (const r of results) if (!ids || ids.has(r.entry_id)) (m.get(r.entry_id) || m.set(r.entry_id, []).get(r.entry_id)).push(r.tag);
  return m;
}

// Everything the PWA needs in one round trip.
export async function loadAll(env, uid) {
  const [e, t, l, tg, s] = await env.DB.batch([
    env.DB.prepare('SELECT * FROM entries WHERE user_id=? ORDER BY (date IS NULL), date, created_at').bind(uid),
    env.DB.prepare('SELECT entry_id, tag FROM entry_tags WHERE user_id=?').bind(uid),
    env.DB.prepare('SELECT * FROM links WHERE user_id=?').bind(uid),
    env.DB.prepare('SELECT path, config FROM tags WHERE user_id=?').bind(uid),
    env.DB.prepare('SELECT key, value FROM settings WHERE user_id=?').bind(uid),
  ]);
  const tm = new Map();
  for (const r of t.results) (tm.get(r.entry_id) || tm.set(r.entry_id, []).get(r.entry_id)).push(r.tag);
  return {
    entries: e.results.map((r) => rowToEntry(r, tm.get(r.id) || [])),
    links: l.results.map(rowToLink),
    tags: Object.fromEntries(tg.results.map((r) => [r.path, J(r.config)])),
    settings: Object.fromEntries(s.results.map((r) => [r.key, J(r.value, null)])),
  };
}

// Filtered list. f: {type, form, tag, status, from, to, q, open, limit, ids}
export async function listEntries(env, uid, f = {}, forms = FORMS) {
  const where = ['e.user_id=?'], b = [uid];
  const multi = (col, v) => { const xs = String(v).split(',').map((x) => x.trim()).filter(Boolean); where.push(`${col} IN (${xs.map(() => '?').join(',')})`); b.push(...xs); };
  if (f.type) multi('e.type', f.type);
  if (f.form) {
    const xs = String(f.form).split(',').map((x) => x.trim());
    const plain = xs.filter((x) => TYPES.includes(x)), named = xs.filter((x) => !TYPES.includes(x));
    const parts = [];
    if (named.length) { parts.push(`e.form IN (${named.map(() => '?').join(',')})`); b.push(...named); }
    if (plain.length) { parts.push(`(e.form IS NULL AND e.type IN (${plain.map(() => '?').join(',')}))`); b.push(...plain); }
    where.push(`(${parts.join(' OR ')})`);
  }
  if (f.status) multi('e.status', f.status);
  if (f.from) { where.push('substr(e.date,1,10) >= ?'); b.push(f.from); }
  if (f.to) { where.push('substr(e.date,1,10) <= ?'); b.push(f.to); }
  if (f.tag) {
    for (const t of String(f.tag).split(',').map(normTag).filter(Boolean)) {
      where.push("EXISTS (SELECT 1 FROM entry_tags x WHERE x.entry_id=e.id AND (x.tag=? OR x.tag LIKE ? || '/%'))");
      b.push(t, t);
    }
  }
  if (f.q) { where.push("(e.title LIKE ? OR IFNULL(e.notes,'') LIKE ? OR e.data LIKE ?)"); const like = `%${f.q}%`; b.push(like, like, like); }
  const { results } = await env.DB.prepare(`SELECT e.* FROM entries e WHERE ${where.join(' AND ')} ORDER BY (e.date IS NULL), e.date, e.created_at`).bind(...b).all();
  const tm = await tagMap(env, uid, new Set(results.map((r) => r.id)));
  let out = results.map((r) => rowToEntry(r, tm.get(r.id) || []));
  if (f.open === true || f.open === '1' || f.open === 'true') {
    out = out.filter((e) => !isDone(e, forms));
  }
  // Saved views: ?view=<tag path whose config has a query>, or an ad-hoc ?query=...
  let query = f.query;
  if (f.view) {
    const r = await env.DB.prepare('SELECT config FROM tags WHERE user_id=? AND path=?').bind(uid, normTag(f.view)).first();
    query = J(r?.config).query;
    if (!query) throw httpError(404, `No saved view called ${f.view}`);
  }
  if (query) { const today = (await localNow(env, uid)).slice(0, 10); out = out.filter((e) => matchQuery(query, e, { today, forms })); }
  if (f.limit) out = out.slice(0, Number(f.limit));
  return out;
}

// Mark done (or undo). Recurring: one occurrence. Repeat-after-done tasks: move the due date forward and log it.
export async function completeEntry(env, uid, id, { on, undo } = {}, forms = FORMS) {
  const e = await getEntry(env, uid, id);
  if (e.rrule) {
    if (!on) throw httpError(400, 'Recurring: pass on=YYYY-MM-DD for the occurrence');
    return updateEntry(env, uid, e.id, { occ: { [on]: { done: undo ? null : true } } }, forms);
  }
  if (repeatsAfter(e) && !undo) {
    const day = (await localNow(env, uid)).slice(0, 10);
    return updateEntry(env, uid, e.id, { date: nextAfterDone(e, day), data: { last: day, log: [...(e.data.log || []), { d: day }].slice(-120) } }, forms);
  }
  return updateEntry(env, uid, e.id, { status: undo ? forms[formKey(e)]?.statuses?.[0] ?? null : doneStatus(formKey(e), forms) }, forms);
}

export async function getEntry(env, uid, id) {
  if (!id) throw httpError(400, 'id is required');
  let r = await env.DB.prepare('SELECT * FROM entries WHERE user_id=? AND id=?').bind(uid, id).first();
  if (!r && id.length >= 4) {
    const { results } = await env.DB.prepare('SELECT * FROM entries WHERE user_id=? AND id LIKE ? LIMIT 2').bind(uid, id.replace(/[%_]/g, '') + '%').all();
    if (results.length > 1) throw httpError(400, 'Id prefix is ambiguous; use more characters');
    r = results[0];
  }
  if (!r) throw httpError(404, 'No entry with id ' + id);
  const { results: t } = await env.DB.prepare('SELECT tag FROM entry_tags WHERE entry_id=?').bind(r.id).all();
  return rowToEntry(r, t.map((x) => x.tag));
}

export function httpError(status, message) {
  const e = new Error(message);
  e.status = status;
  return e;
}

const cleanData = (d) => { const o = { ...(d || {}) }; for (const k of Object.keys(o)) if (o[k] === null || o[k] === undefined) delete o[k]; return o; };
const cleanTags = (ts) => [...new Set((ts || []).map(normTag).filter(Boolean))];

// Normalizes an incoming entry (API shape) and returns statements to insert it plus its tags and links.
export function prepareEntry(env, uid, it, forms = FORMS) {
  if (!it || typeof it !== 'object') throw httpError(400, 'entry must be an object');
  let { type, form } = it;
  if (form && TYPES.includes(form)) { type ||= form; form = null; }
  if (form && !forms[form]) throw httpError(400, `Unknown form "${form}". Known: ${Object.keys(forms).filter((k) => !TYPES.includes(k)).join(', ')}`);
  if (form && !type) type = forms[form].type;
  if (!TYPES.includes(type)) throw httpError(400, 'type must be one of thing, task, event, log');
  if (form && forms[form].type !== type) throw httpError(400, `form "${form}" is a ${forms[form].type}, not a ${type}`);
  const f = forms[form || type];
  const t = now();
  const e = {
    id: it.id || crypto.randomUUID(), type, form: form || null,
    title: String(it.title || '').trim() || '(untitled)',
    status: it.status !== undefined ? it.status : f?.statuses?.[0] ?? null,
    date: it.date || null,
    minutes: it.minutes != null && it.minutes !== '' ? Math.round(Number(it.minutes)) : null,
    rrule: (type === 'event' || type === 'task') && it.rrule ? String(it.rrule).replace(/^RRULE:/i, '') : null,
    notes: it.notes ?? it.data?.notes ?? null,
    data: cleanData({ ...(it.data || {}), notes: undefined }),
    tags: cleanTags(it.tags !== undefined ? it.tags : f?.tags || []),
    created_at: it.created_at || t, updated_at: t,
  };
  if (e.date && !/^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2})?$/.test(e.date)) throw httpError(400, `date must be YYYY-MM-DD or YYYY-MM-DDTHH:MM (got ${e.date})`);
  const stmts = [
    env.DB.prepare('INSERT INTO entries (id,user_id,type,form,title,status,date,minutes,rrule,notes,data,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)')
      .bind(e.id, uid, e.type, e.form, e.title, e.status, e.date, e.minutes, e.rrule, e.notes, JSON.stringify(e.data), e.created_at, e.updated_at),
    ...e.tags.map((tag) => env.DB.prepare('INSERT OR IGNORE INTO entry_tags (entry_id,user_id,tag) VALUES (?,?,?)').bind(e.id, uid, tag)),
  ];
  const links = [];
  for (const l of it.links || []) {
    if (!l || (!l.to && !l.from) || !l.type) continue;
    const to = l.to ? splitRef(l.to, l.occ || l.to_occ) : { id: e.id, occ: l.occ || l.to_occ || null };
    const link = { id: crypto.randomUUID(), from_id: l.from || e.id, to_id: to.id, to_occ: to.occ, type: l.type, offset_min: l.offset_min ?? null, data: l.data || {}, created_at: t };
    links.push(link);
    stmts.push(linkStmt(env, uid, link));
  }
  return { entry: e, links, stmts };
}
const linkStmt = (env, uid, l) => env.DB.prepare('INSERT INTO links (id,user_id,from_id,to_id,to_occ,type,offset_min,data,created_at) VALUES (?,?,?,?,?,?,?,?,?)').bind(l.id, uid, l.from_id, l.to_id, l.to_occ || null, l.type, l.offset_min, JSON.stringify(l.data || {}), l.created_at);

export async function createEntries(env, uid, list, forms) {
  const made = list.map((it) => prepareEntry(env, uid, it, forms));
  const stmts = made.flatMap((m) => m.stmts);
  for (let i = 0; i < stmts.length; i += 80) await env.DB.batch(stmts.slice(i, i + 80));
  // An undated task created "before" something is due by its prep time.
  let nowL = null;
  for (const m of made) {
    const l = m.links.find((x) => x.type === 'before' && x.from_id === m.entry.id);
    if (!l || m.entry.type !== 'task' || m.entry.date || m.entry.rrule) continue;
    const b = made.find((x) => x.entry.id === l.to_id)?.entry || (await getEntry(env, uid, l.to_id).catch(() => null));
    const start = b && (l.to_occ ? occStart(b, l.to_occ) : b.rrule ? null : b.date);
    if (!start) continue;
    nowL ||= await localNow(env, uid);
    m.entry.date = prepDue(start, b.data?.prep_lead || 'night', nowL);
    await env.DB.prepare('UPDATE entries SET date=? WHERE user_id=? AND id=?').bind(m.entry.date, uid, m.entry.id).run();
  }
  return made.map((m) => ({ ...m.entry, links: m.links }));
}

// patch: {title,status,date,minutes,rrule,notes,type,form, data (merged; null deletes), tags (replace), add_tags, remove_tags, occ ({key: obj|null} merged into data.occ)}
export async function updateEntry(env, uid, id, patch, forms = FORMS) {
  const c = await getEntry(env, uid, id);
  const data = { ...c.data };
  for (const [k, v] of Object.entries(patch.data || {})) { if (v === null) delete data[k]; else data[k] = v; }
  if (patch.data && 'notes' in patch.data && patch.notes === undefined) { patch.notes = patch.data.notes; delete data.notes; }
  if (patch.occ) {
    const occ = { ...(data.occ || {}) };
    for (const [k, v] of Object.entries(patch.occ)) { if (v === null) delete occ[k]; else occ[k] = { ...(occ[k] || {}), ...v }; for (const kk of Object.keys(occ[k] || {})) if (occ[k][kk] === null) delete occ[k][kk]; if (occ[k] && !Object.keys(occ[k]).length) delete occ[k]; }
    data.occ = occ;
  }
  const n = { ...c, data };
  for (const k of ['title', 'status', 'date', 'minutes', 'rrule', 'notes', 'type', 'form']) if (patch[k] !== undefined) n[k] = patch[k] === '' && k !== 'title' ? null : patch[k];
  if (n.minutes != null) n.minutes = Math.round(Number(n.minutes));
  if (n.date && !/^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2})?$/.test(n.date)) throw httpError(400, 'date must be YYYY-MM-DD or YYYY-MM-DDTHH:MM');
  if (n.form && !forms[n.form]) throw httpError(400, `Unknown form "${n.form}"`);
  if (n.form && forms[n.form].type !== n.type) n.type = forms[n.form].type;
  if (n.type !== 'event' && n.type !== 'task') n.rrule = null;
  if (patch.status !== undefined && patch.status !== c.status && patch.status) {
    const day = (await localNow(env, uid)).slice(0, 10);
    n.data[`${patch.status}_on`] ??= day;
  }
  n.updated_at = now();
  let tags = c.tags;
  if (patch.tags !== undefined) tags = cleanTags(patch.tags);
  if (patch.add_tags) tags = cleanTags([...tags, ...patch.add_tags]);
  if (patch.remove_tags) { const rm = new Set(cleanTags(patch.remove_tags)); tags = tags.filter((t) => !rm.has(t)); }
  n.tags = tags;
  const stmts = [env.DB.prepare('UPDATE entries SET type=?,form=?,title=?,status=?,date=?,minutes=?,rrule=?,notes=?,data=?,updated_at=? WHERE user_id=? AND id=?')
    .bind(n.type, n.form ?? null, n.title, n.status ?? null, n.date || null, n.minutes ?? null, n.rrule || null, n.notes ?? null, JSON.stringify(n.data), n.updated_at, uid, c.id)];
  if (tags !== c.tags) {
    stmts.push(env.DB.prepare('DELETE FROM entry_tags WHERE entry_id=?').bind(c.id));
    for (const t of tags) stmts.push(env.DB.prepare('INSERT OR IGNORE INTO entry_tags (entry_id,user_id,tag) VALUES (?,?,?)').bind(c.id, uid, t));
  }
  for (const l of patch.links || []) {
    if (!l?.type || (!l.to && !l.from)) continue;
    const to = l.to ? splitRef(l.to, l.occ || l.to_occ) : { id: c.id, occ: l.occ || l.to_occ || null };
    stmts.push(linkStmt(env, uid, { id: crypto.randomUUID(), from_id: l.from || c.id, to_id: to.id, to_occ: to.occ, type: l.type, offset_min: l.offset_min ?? null, data: l.data || {}, created_at: now() }));
  }
  await env.DB.batch(stmts);
  // Prep tasks follow what they prepare for: moving an event (or one occurrence) re-dates its open "before" tasks.
  if (n.date !== c.date || n.rrule !== c.rrule || (n.data.prep_lead || 'night') !== (c.data.prep_lead || 'night')) n.related = await followPrep(env, uid, n, null, forms);
  else if (patch.occ) {
    const moved = Object.keys(patch.occ).filter((k) => (c.data.occ?.[k]?.start || null) !== (n.data.occ?.[k]?.start || null) || !!c.data.occ?.[k]?.skip !== !!n.data.occ?.[k]?.skip);
    if (moved.length) n.related = await followPrep(env, uid, n, moved, forms);
  }
  return n;
}

// Re-dates the open "before" tasks of `target` (only the given occurrence keys, or all of them when keys is null).
async function followPrep(env, uid, target, keys, forms = FORMS) {
  const { results } = await env.DB.prepare("SELECT from_id, to_occ FROM links WHERE user_id=? AND to_id=? AND type='before'").bind(uid, target.id).all();
  const todo = results.filter((l) => !keys || keys.includes(l.to_occ || null));
  if (!todo.length) return [];
  const nowL = await localNow(env, uid);
  const out = [];
  for (const l of todo) {
    if (!l.to_occ && target.rrule) continue; // a whole-series link has no single time to follow
    const start = l.to_occ ? occStart(target, l.to_occ) : target.date;
    if (!start) continue;
    const t = await getEntry(env, uid, l.from_id).catch(() => null);
    if (!t || t.type !== 'task' || t.rrule || repeatsAfter(t) || isDone(t, forms)) continue;
    const due = prepDue(start, target.data?.prep_lead || 'night', nowL);
    if (t.date === due) continue;
    await env.DB.prepare('UPDATE entries SET date=?, updated_at=? WHERE user_id=? AND id=?').bind(due, now(), uid, t.id).run();
    out.push({ ...t, date: due });
  }
  return out;
}

// Deletes an entry, its tags and links. Its work sessions go with it; cascade='before' also removes its prep tasks.
export async function deleteEntry(env, uid, id, cascade = '') {
  const c = await getEntry(env, uid, id);
  const { results } = await env.DB.prepare('SELECT from_id, type FROM links WHERE user_id=? AND to_id=?').bind(uid, c.id).all();
  const kill = [c.id, ...results.filter((l) => l.type === 'session-of' || (cascade.includes('before') && l.type === 'before')).map((l) => l.from_id)];
  const stmts = [];
  for (const k of kill) {
    stmts.push(env.DB.prepare('DELETE FROM entries WHERE user_id=? AND id=?').bind(uid, k));
    stmts.push(env.DB.prepare('DELETE FROM entry_tags WHERE entry_id=?').bind(k));
    stmts.push(env.DB.prepare('DELETE FROM links WHERE user_id=? AND (from_id=? OR to_id=?)').bind(uid, k, k));
  }
  await env.DB.batch(stmts);
  return { deleted: kill, title: c.title };
}

export async function listLinks(env, uid, id) {
  const q = id ? env.DB.prepare('SELECT * FROM links WHERE user_id=? AND (from_id=? OR to_id=?)').bind(uid, id, id) : env.DB.prepare('SELECT * FROM links WHERE user_id=?').bind(uid);
  return (await q.all()).results.map(rowToLink);
}
// l: {from_id, to_id (or "id@YYYY-MM-DD" for one occurrence), to_occ?, type, offset_min, data}
export async function addLink(env, uid, l, forms = FORMS) {
  if (!l.from_id || !l.to_id || !l.type) throw httpError(400, 'from_id, to_id and type are required');
  const ref = splitRef(l.to_id, l.to_occ || l.occ);
  if ((l.to_occ || l.occ) && !ref.occ) throw httpError(400, 'occurrence must be YYYY-MM-DD');
  const [a, b] = await Promise.all([getEntry(env, uid, splitRef(l.from_id).id), getEntry(env, uid, ref.id)]);
  if (a.id === b.id) throw httpError(400, 'An entry cannot link to itself');
  const occ = b.rrule ? ref.occ : null;
  const dup = await env.DB.prepare('SELECT * FROM links WHERE user_id=? AND from_id=? AND to_id=? AND type=? AND IFNULL(to_occ,\'\')=?').bind(uid, a.id, b.id, String(l.type), occ || '').first();
  if (dup) return rowToLink(dup);
  const link = { id: crypto.randomUUID(), from_id: a.id, to_id: b.id, to_occ: occ, type: String(l.type), offset_min: l.offset_min ?? null, data: l.data || {}, created_at: now() };
  await linkStmt(env, uid, link).run();
  // A task linked "before" something is due by its prep time (or keeps an earlier due date it already had).
  if (link.type === 'before' && a.type === 'task' && !a.rrule && !repeatsAfter(a) && !isDone(a, forms) && (b.type === 'event' || b.date)) {
    const start = occ ? occStart(b, occ) : b.rrule ? null : b.date;
    const due = start && prepDue(start, b.data?.prep_lead || 'night', await localNow(env, uid));
    if (due && (!a.date || due < a.date)) {
      await env.DB.prepare('UPDATE entries SET date=?, updated_at=? WHERE user_id=? AND id=?').bind(due, now(), uid, a.id).run();
      link.related = [{ ...a, date: due }];
    }
  }
  return link;
}
export async function deleteLink(env, uid, id) {
  await env.DB.prepare('DELETE FROM links WHERE user_id=? AND id=?').bind(uid, id).run();
  return { ok: true };
}

export async function listTags(env, uid) {
  const [{ results: rows }, { results: counts }] = await Promise.all([
    env.DB.prepare('SELECT path, config FROM tags WHERE user_id=?').bind(uid).all(),
    env.DB.prepare('SELECT tag, COUNT(*) n FROM entry_tags WHERE user_id=? GROUP BY tag').bind(uid).all(),
  ]);
  const out = {};
  for (const r of rows) out[r.path] = { ...J(r.config), count: 0 };
  for (const c of counts) (out[c.tag] ||= { count: 0 }).count = c.n;
  return out;
}
export async function putTag(env, uid, path, config) {
  const p = normTag(path);
  if (!p) throw httpError(400, 'tag path required');
  await env.DB.prepare('INSERT INTO tags (user_id,path,config) VALUES (?,?,?) ON CONFLICT(user_id,path) DO UPDATE SET config=excluded.config').bind(uid, p, JSON.stringify(config || {})).run();
  return { path: p, config };
}
export async function deleteTag(env, uid, path) {
  const p = normTag(path);
  await env.DB.batch([
    env.DB.prepare('DELETE FROM tags WHERE user_id=? AND (path=? OR path LIKE ? || \'/%\')').bind(uid, p, p),
    env.DB.prepare('DELETE FROM entry_tags WHERE user_id=? AND (tag=? OR tag LIKE ? || \'/%\')').bind(uid, p, p),
  ]);
  return { ok: true };
}
// Renames a tag and everything nested under it.
export async function renameTag(env, uid, from, to) {
  const a = normTag(from), b = normTag(to);
  if (!a || !b) throw httpError(400, 'from and to are required');
  if (b.startsWith(a + '/')) throw httpError(400, 'cannot move a tag inside itself');
  const sub = (col, tbl) => env.DB.prepare(`UPDATE OR IGNORE ${tbl} SET ${col} = ? || substr(${col}, ?) WHERE user_id=? AND (${col}=? OR ${col} LIKE ? || '/%')`).bind(b, a.length + 1, uid, a, a);
  await env.DB.batch([sub('tag', 'entry_tags'), sub('path', 'tags'), env.DB.prepare(`DELETE FROM entry_tags WHERE user_id=? AND (tag=? OR tag LIKE ? || '/%')`).bind(uid, a, a)]);
  return { ok: true, from: a, to: b };
}
