#!/usr/bin/env node
// Three-way merge for the cut-over. Start from <merged> = a fresh migration of prod (made with --reuse <base-seed>),
// then carry over everything that was created, changed or deleted in life-v2 since it was seeded from <base-seed>.
// Conflicts (changed on both sides) go to the newer updated_at; recurring-event occurrence maps are unioned.
// Usage: node migrate/merge.mjs --merged m.sqlite --base-seed seed.sqlite --v2now v2.sqlite --prod-base v1base.sqlite --prod-new v1new.sqlite
import { DatabaseSync } from 'node:sqlite';

const arg = (k) => { const i = process.argv.indexOf('--' + k); return i > 0 ? process.argv[i + 1] : null; };
const db = new DatabaseSync(arg('merged'));
db.exec(`ATTACH '${arg('base-seed')}' AS seed; ATTACH '${arg('v2now')}' AS v2; ATTACH '${arg('prod-base')}' AS pb; ATTACH '${arg('prod-new')}' AS pn;`);
const J = (s) => JSON.parse(s || '{}');
const log = { v2: [], prod: [], conflicts: [] };
const short = (r) => `"${r.title}" (${r.form || r.type}${r.date ? ', ' + r.date : ''})`;
const COLS = ['type', 'form', 'title', 'status', 'date', 'minutes', 'rrule', 'notes', 'data', 'created_at', 'updated_at'];
const one = (sql, ...b) => db.prepare(sql).get(...b);
const all = (sql, ...b) => db.prepare(sql).all(...b);
const tags = (schema, id) => all(`SELECT tag FROM ${schema}.entry_tags WHERE entry_id=?`, id).map((r) => r.tag);
const same = (a, b) => COLS.filter((c) => c !== 'updated_at' && c !== 'created_at').every((c) => String(a[c] ?? '') === String(b[c] ?? '')) && JSON.stringify(tags('seed', a.id).sort()) === JSON.stringify(tags('main', b.id).sort());

// What did prod change since the snapshot? v1 items: by updated_at; generated entries: by content.
const v1Base = new Map(all('SELECT id, updated_at FROM pb.items').map((r) => [r.id, r.updated_at]));
const v1New = new Map(all('SELECT id, updated_at FROM pn.items').map((r) => [r.id, r.updated_at]));
function prodChanged(id) {
  if (v1Base.has(id) || v1New.has(id)) return v1Base.get(id) !== v1New.get(id);
  const s = one('SELECT * FROM seed.entries WHERE id=?', id), m = one('SELECT * FROM main.entries WHERE id=?', id);
  return !s || !m || !same(s, m);
}
function put(row, tagList) {
  db.prepare(`INSERT OR REPLACE INTO main.entries (id,user_id,${COLS.join(',')}) VALUES (?,?,${COLS.map(() => '?').join(',')})`).run(row.id, row.user_id || 'owner', ...COLS.map((c) => row[c] ?? null));
  db.prepare('DELETE FROM main.entry_tags WHERE entry_id=?').run(row.id);
  for (const t of tagList) db.prepare('INSERT OR IGNORE INTO main.entry_tags (entry_id,user_id,tag) VALUES (?,?,?)').run(row.id, 'owner', t);
}
function drop(id) {
  db.prepare('DELETE FROM main.entries WHERE id=?').run(id);
  db.prepare('DELETE FROM main.entry_tags WHERE entry_id=?').run(id);
  db.prepare('DELETE FROM main.links WHERE from_id=? OR to_id=?').run(id, id);
}

// ---- prod side: report what the fresh export brought in ----
for (const [id, u] of v1New) {
  const r = one('SELECT * FROM pn.items WHERE id=?', id);
  if (!v1Base.has(id)) log.prod.push(`new ${r.kind} "${r.title}"`);
  else if (v1Base.get(id) !== u) log.prod.push(`changed ${r.kind} "${r.title}"${r.status ? ' → ' + r.status : ''}${r.date ? ' · ' + r.date : ''}`);
}
for (const id of v1Base.keys()) if (!v1New.has(id)) log.prod.push(`deleted "${one('SELECT title FROM pb.items WHERE id=?', id).title}"`);
for (const r of all("SELECT n.key FROM pn.settings n LEFT JOIN pb.settings b ON b.key=n.key WHERE (b.value IS NULL OR b.value<>n.value) AND n.key NOT IN ('push_last','push_subs')")) log.prod.push(`setting ${r.key}`);

// ---- v2 side: entries ----
const seedRows = new Map(all('SELECT * FROM seed.entries').map((r) => [r.id, r]));
const nowRows = new Map(all('SELECT * FROM v2.entries').map((r) => [r.id, r]));
for (const [id, r] of nowRows) {
  const s = seedRows.get(id);
  if (!s) {
    if (one('SELECT 1 FROM main.entries WHERE id=?', id)) { log.conflicts.push(`${short(r)} exists on both sides with the same id; kept prod`); continue; }
    put(r, tags('v2', id));
    log.v2.push(`new ${short(r)}`);
    continue;
  }
  if (s.updated_at === r.updated_at) continue;
  const m = one('SELECT * FROM main.entries WHERE id=?', id);
  if (!m) {
    log.conflicts.push(`${short(r)} was edited in v2 (${r.updated_at}) but deleted in prod; kept deleted`);
    continue;
  }
  if (!prodChanged(id)) { put(r, tags('v2', id)); log.v2.push(`changed ${short(r)}`); continue; }
  // Both sides changed.
  const v2Newer = r.updated_at > (v1New.get(id) || ''); // generated entries have no prod timestamp: the v2 edit wins
  const win = v2Newer ? r : m, lose = v2Newer ? m : r;
  const data = J(win.data);
  if (J(lose.data).occ || data.occ) data.occ = { ...(J(lose.data).occ || {}), ...(data.occ || {}) };
  put({ ...win, data: JSON.stringify(data) }, v2Newer ? tags('v2', id) : tags('main', id));
  log.conflicts.push(`${short(r)} changed on both sides; took ${v2Newer ? 'v2' : 'prod'} (newer)${data.occ && Object.keys(data.occ).length ? ', occurrence changes combined' : ''}`);
}
for (const [id, s] of seedRows) {
  if (nowRows.has(id)) continue;
  if (!one('SELECT 1 FROM main.entries WHERE id=?', id)) { log.v2.push(`deleted ${short(s)} (also gone in prod)`); continue; }
  if (prodChanged(id)) { log.conflicts.push(`${short(s)} deleted in v2 but changed in prod; kept prod`); continue; }
  drop(id);
  log.v2.push(`deleted ${short(s)}`);
}

// ---- v2 side: links (by from/to/type) ----
const key = (l) => `${l.from_id}|${l.to_id}|${l.type}`;
const seedL = new Map(all('SELECT * FROM seed.links').map((l) => [key(l), l]));
const nowL = new Map(all('SELECT * FROM v2.links').map((l) => [key(l), l]));
const exists = (id) => !!one('SELECT 1 FROM main.entries WHERE id=?', id);
const title = (id) => one('SELECT title FROM main.entries WHERE id=?', id)?.title || id.slice(0, 8);
for (const [k, l] of nowL) {
  if (seedL.has(k) || one('SELECT 1 FROM main.links WHERE from_id=? AND to_id=? AND type=?', l.from_id, l.to_id, l.type)) continue;
  if (!exists(l.from_id) || !exists(l.to_id)) continue;
  db.prepare('INSERT INTO main.links (id,user_id,from_id,to_id,type,offset_min,data,created_at) VALUES (?,?,?,?,?,?,?,?)').run(l.id, 'owner', l.from_id, l.to_id, l.type, l.offset_min, l.data, l.created_at);
  log.v2.push(`link "${title(l.from_id)}" ${l.type} "${title(l.to_id)}"`);
}
for (const [k, l] of seedL) {
  if (nowL.has(k)) continue;
  const r = db.prepare('DELETE FROM main.links WHERE from_id=? AND to_id=? AND type=?').run(l.from_id, l.to_id, l.type);
  if (r.changes) log.v2.push(`unlinked ${l.type} ${l.from_id.slice(0, 8)} → ${l.to_id.slice(0, 8)}`);
}

// ---- v2 side: settings and tag config ----
for (const r of all("SELECT n.key, n.value FROM v2.settings n LEFT JOIN seed.settings b ON b.key=n.key WHERE (b.value IS NULL OR b.value<>n.value) AND n.key NOT IN ('push_last','push_subs')")) {
  const prodChangedIt = !!one("SELECT 1 FROM pn.settings n LEFT JOIN pb.settings b ON b.key=n.key WHERE n.key=? AND (b.value IS NULL OR b.value<>n.value)", r.key);
  if (prodChangedIt && r.key.startsWith('pushcal:')) { log.conflicts.push(`setting ${r.key} changed on both sides; kept prod (Apps Script feed)`); continue; }
  db.prepare("INSERT INTO main.settings (user_id,key,value) VALUES ('owner',?,?) ON CONFLICT(user_id,key) DO UPDATE SET value=excluded.value").run(r.key, r.value);
  log.v2.push(`setting ${r.key}${prodChangedIt ? ' (also changed in prod; took v2)' : ''}`);
}
for (const r of all('SELECT n.path, n.config FROM v2.tags n LEFT JOIN seed.tags b ON b.path=n.path WHERE b.config IS NULL OR b.config<>n.config')) {
  db.prepare("INSERT INTO main.tags (user_id,path,config) VALUES ('owner',?,?) ON CONFLICT(user_id,path) DO UPDATE SET config=excluded.config").run(r.path, r.config);
  log.v2.push(`tag settings #${r.path}`);
}

console.log('FROM PROD (since the v2 snapshot):\n' + (log.prod.map((x) => '  ' + x).join('\n') || '  (none)'));
console.log('FROM LIFE-V2:\n' + (log.v2.map((x) => '  ' + x).join('\n') || '  (none)'));
console.log('CONFLICTS:\n' + (log.conflicts.map((x) => '  ' + x).join('\n') || '  (none)'));
