// One-off data migration (2026-11-17): people are things, reaching out is a task.
//
// For every open person thing dated with a time (the daily DM targets):
//   - a task "DM <name>" due at that time, linked about the person (an open task already linked to the
//     person that day, like the hand-made "Send one LinkedIn DM" on the 17th, is reused and renamed),
//   - a work-session event "DM <name>" at the same time, linked session-of the task (its time block),
//   - the task linked part-of the repeating "Send one LinkedIn DM" at that day's occurrence (to_occ),
//     so that day's generic occurrence is stood in for by the specific task (no duplicate, one reminder),
//   - the person's date is cleared (the task carries the date now).
// Also adds links.to_occ if it is missing.
//
// Usage: node migrate/people-dm.mjs --local | --staging | --prod   -> writes migrate/data/people-dm-<target>.sql
// Then run it with: npx wrangler d1 execute <db> [--remote --env production] --file <that file>
import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';

const target = process.argv[2] || '--local';
const DB = target === '--prod' ? ['life-prod-v2', '--remote', '--env', 'production'] : target === '--staging' ? ['life-v2', '--remote'] : ['life-v2', '--local'];
const q = (sql) => JSON.parse(execFileSync('npx', ['wrangler', 'd1', 'execute', ...DB, '--json', '--command', sql], { encoding: 'utf8', maxBuffer: 1 << 26 }))[0].results;

const cols = q("PRAGMA table_info(links)").map((c) => c.name);
const entries = q('SELECT * FROM entries');
const tags = q('SELECT entry_id, tag FROM entry_tags');
const links = q('SELECT * FROM links');
const tagsOf = (id) => tags.filter((t) => t.entry_id === id).map((t) => t.tag);
const J = (s) => { try { return JSON.parse(s || '{}'); } catch { return {}; } };
const S = (v) => (v === null || v === undefined ? 'NULL' : typeof v === 'number' ? String(v) : `'${String(v).replace(/'/g, "''")}'`);
const now = new Date().toISOString();
const uuid = () => crypto.randomUUID();
const out = [];
const log = [];

if (!cols.includes('to_occ')) out.push('ALTER TABLE links ADD COLUMN to_occ TEXT;');

const DONE = new Set(['thanked']);
const people = entries.filter((e) => e.form === 'person' && e.date && e.date.length > 10 && !DONE.has(e.status));
const series = entries.find((e) => e.type === 'task' && e.rrule && /linkedin dm/i.test(e.title));
const seriesData = series ? J(series.data) : null;
const until = series && (series.rrule.match(/UNTIL=(\d{4})(\d{2})(\d{2})/) || []).slice(1).join('-');
const inSeries = (day) => series && day >= series.date.slice(0, 10) && (!until || day <= until);
const minutes = series?.minutes || 60;

for (const p of people) {
  const uid = p.user_id, day = p.date.slice(0, 10), title = `DM ${p.title}`;
  const ptags = tagsOf(p.id).length ? tagsOf(p.id) : ['jobs'];
  // An open task already tied to this person on that day (any link direction) becomes the DM task.
  const tied = links.filter((l) => (l.from_id === p.id || l.to_id === p.id)).map((l) => ({ l, t: entries.find((e) => e.id === (l.from_id === p.id ? l.to_id : l.from_id)) }))
    .find(({ t }) => t && t.type === 'task' && !t.rrule && t.status !== 'done' && t.date && t.date.slice(0, 10) === day && !/study|prep|thank/i.test(t.title));
  let taskId;
  if (tied) {
    taskId = tied.t.id;
    out.push(`UPDATE entries SET title=${S(title)}, date=${S(p.date)}, notes=NULL, updated_at=${S(now)} WHERE id=${S(taskId)};`);
    out.push(`DELETE FROM links WHERE id=${S(tied.l.id)};`);
    out.push(`INSERT OR IGNORE INTO entry_tags (entry_id,user_id,tag) VALUES ${ptags.map((t) => `(${S(taskId)},${S(uid)},${S(t)})`).join(',')};`);
    log.push(`${day}: reused task ${taskId.slice(0, 8)} "${tied.t.title}" ${tied.t.date} -> "${title}" ${p.date}`);
  } else {
    taskId = uuid();
    out.push(`INSERT INTO entries (id,user_id,type,form,title,status,date,minutes,rrule,notes,data,created_at,updated_at) VALUES (${S(taskId)},${S(uid)},'task',NULL,${S(title)},'todo',${S(p.date)},NULL,NULL,NULL,'{}',${S(now)},${S(now)});`);
    out.push(`INSERT OR IGNORE INTO entry_tags (entry_id,user_id,tag) VALUES ${ptags.map((t) => `(${S(taskId)},${S(uid)},${S(t)})`).join(',')};`);
    log.push(`${day}: new task "${title}" ${p.date}`);
  }
  const link = (from, to, type, occ = null) => out.push(`INSERT INTO links (id,user_id,from_id,to_id,to_occ,type,offset_min,data,created_at) VALUES (${S(uuid())},${S(uid)},${S(from)},${S(to)},${S(occ)},${S(type)},NULL,'{}',${S(now)});`);
  link(taskId, p.id, 'about');
  // Its time block on the timeline.
  const sid = uuid();
  out.push(`INSERT INTO entries (id,user_id,type,form,title,status,date,minutes,rrule,notes,data,created_at,updated_at) VALUES (${S(sid)},${S(uid)},'event','session',${S(title)},'upcoming',${S(p.date)},${minutes},NULL,NULL,'{}',${S(now)},${S(now)});`);
  out.push(`INSERT OR IGNORE INTO entry_tags (entry_id,user_id,tag) VALUES ${ptags.map((t) => `(${S(sid)},${S(uid)},${S(t)})`).join(',')};`);
  link(sid, taskId, 'session-of');
  // That day's "Send one LinkedIn DM" is this task.
  if (inSeries(day)) {
    link(taskId, series.id, 'part-of', day);
    if (seriesData.occ?.[day]?.skip) { delete seriesData.occ[day].skip; if (!Object.keys(seriesData.occ[day]).length) delete seriesData.occ[day]; log.push(`${day}: un-skipped the series occurrence (the DM task stands in for it)`); }
  }
  out.push(`UPDATE entries SET date=NULL, updated_at=${S(now)} WHERE id=${S(p.id)};`);
  log.push(`${day}: ${p.title} undated (was ${p.date})`);
}
// Hand-made one-off copies of the generic DM task that were tied to a person (e.g. the 17th, Ada linked "during" it):
// they become that person's DM task; done when the person was already marked messaged that day.
for (const t of entries.filter((e) => e.type === 'task' && !e.rrule && /linkedin dm/i.test(e.title) && e.date && e.date.slice(0, 10) >= new Date(Date.now() - 2 * 864e5).toISOString().slice(0, 10))) {
  const l = links.find((x) => (x.from_id === t.id || x.to_id === t.id) && entries.find((e) => e.id === (x.from_id === t.id ? x.to_id : x.from_id))?.form === 'person');
  if (!l) continue;
  const p = entries.find((e) => e.id === (l.from_id === t.id ? l.to_id : l.from_id));
  if (people.includes(p)) continue; // handled above
  const day = t.date.slice(0, 10), title = `DM ${p.title}`, pd = J(p.data);
  const wasSent = t.status === 'done' || (p.status !== 'to-reach' && pd.messaged_on === day);
  const td = { ...J(t.data), ...(wasSent ? { done_on: day } : {}) };
  out.push(`UPDATE entries SET title=${S(title)}, notes=NULL, status=${S(wasSent ? 'done' : 'todo')}, data=${S(JSON.stringify(td))}, updated_at=${S(now)} WHERE id=${S(t.id)};`);
  out.push(`DELETE FROM links WHERE id=${S(l.id)};`);
  out.push(`INSERT INTO links (id,user_id,from_id,to_id,to_occ,type,offset_min,data,created_at) VALUES (${S(uuid())},${S(t.user_id)},${S(t.id)},${S(p.id)},NULL,'about',NULL,'{}',${S(now)});`);
  if (inSeries(day)) {
    out.push(`INSERT INTO links (id,user_id,from_id,to_id,to_occ,type,offset_min,data,created_at) VALUES (${S(uuid())},${S(t.user_id)},${S(t.id)},${S(series.id)},${S(day)},'part-of',NULL,'{}',${S(now)});`);
    if (seriesData.occ?.[day]?.skip) { delete seriesData.occ[day].skip; if (!Object.keys(seriesData.occ[day]).length) delete seriesData.occ[day]; log.push(`${day}: un-skipped the series occurrence (the DM task stands in for it)`); }
  }
  log.push(`${day}: hand-made task ${t.id.slice(0, 8)} "${t.title}" -> "${title}"${wasSent ? ' (done: already messaged that day)' : ''}, linked about ${p.title}`);
}
if (series) out.push(`UPDATE entries SET data=${S(JSON.stringify(seriesData))}, updated_at=${S(now)} WHERE id=${S(series.id)};`);

const file = `migrate/data/people-dm-${target.slice(2)}.sql`;
writeFileSync(file, out.join('\n') + '\n');
console.log(log.join('\n'));
console.log(`\n${people.length} people, ${out.length} statements -> ${file}`);
