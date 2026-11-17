#!/usr/bin/env node
// v2.0 → v2.1 data upgrade, run on a sqlite copy of a v2 database (idempotent):
//  1. Daily series of identical tasks ("Send one LinkedIn DM" x26) become one repeating task (rrule) with per-day done state.
//  2. Friend cadences (data.every/action/time + date) become a repeating "again N days after done" task linked about the friend.
//  3. Seeds starter templates, a "Due soon" saved view, and the "Apply to jobs" repeating task if missing.
// Usage: node migrate/upgrade.mjs <v2.sqlite> [--today YYYY-MM-DD]
import { DatabaseSync } from 'node:sqlite';
import { createHash } from 'node:crypto';
import { EVERY_DAYS, addDay, dayDiff } from '../public/model.js';

const [dbPath] = process.argv.slice(2);
const ti = process.argv.indexOf('--today');
const TODAY = ti > 0 ? process.argv[ti + 1] : new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Chicago' }).format(new Date());
const db = new DatabaseSync(dbPath);
const NOW = new Date().toISOString();
const U = 'owner';
const uuid = (seed) => { const h = createHash('sha1').update(seed).digest('hex'); return `${h.slice(0, 8)}-${h.slice(8, 12)}-5${h.slice(13, 16)}-a${h.slice(17, 20)}-${h.slice(20, 32)}`; };
const J = (s) => JSON.parse(s || '{}');
const report = [];
const tagsOf = (id) => db.prepare('SELECT tag FROM entry_tags WHERE entry_id=?').all(id).map((r) => r.tag);
const insertEntry = (e, tags = []) => {
  db.prepare('INSERT INTO entries (id,user_id,type,form,title,status,date,minutes,rrule,notes,data,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)').run(e.id, U, e.type, e.form ?? null, e.title, e.status ?? null, e.date ?? null, e.minutes ?? null, e.rrule ?? null, e.notes ?? null, JSON.stringify(e.data || {}), NOW, NOW);
  for (const t of tags) db.prepare('INSERT OR IGNORE INTO entry_tags (entry_id,user_id,tag) VALUES (?,?,?)').run(e.id, U, t);
};
const link = (from, to, type) => db.prepare('INSERT INTO links (id,user_id,from_id,to_id,type,offset_min,data,created_at) VALUES (?,?,?,?,?,NULL,\'{}\',?)').run(uuid(`${from}|${to}|${type}`), U, from, to, type, NOW);
const dropEntry = (id) => { db.prepare('DELETE FROM entries WHERE id=?').run(id); db.prepare('DELETE FROM entry_tags WHERE entry_id=?').run(id); db.prepare('DELETE FROM links WHERE from_id=? OR to_id=?').run(id, id); };

// 1. collapse daily series
const tasks = db.prepare("SELECT * FROM entries WHERE type='task' AND form IS NULL AND rrule IS NULL AND date IS NOT NULL").all();
const groups = {};
for (const t of tasks) (groups[[t.title, t.date.slice(10), t.minutes, t.notes || ''].join('|')] ||= []).push(t);
export const collapsed = {};
for (const g of Object.values(groups)) {
  if (g.length < 5) continue;
  g.sort((a, b) => a.date.localeCompare(b.date));
  const days = g.map((t) => t.date.slice(0, 10));
  if (new Set(days).size !== days.length) continue;
  const span = dayDiff(days[0], days.at(-1)) + 1;
  if (span > g.length * 1.5) continue;
  const keep = g[0];
  const occ = {};
  for (let d = days[0]; d <= days.at(-1); d = addDay(d, 1)) if (!days.includes(d)) occ[d] = { skip: true };
  for (const t of g) if (t.status === 'done') occ[t.date.slice(0, 10)] = { done: true };
  const latest = g.map((t) => t.updated_at).sort().at(-1);
  const data = { ...J(keep.data) };
  delete data.done_on;
  db.prepare('UPDATE entries SET rrule=?, status=?, data=?, updated_at=? WHERE id=?').run(`FREQ=DAILY;UNTIL=${days.at(-1).replace(/-/g, '')}`, 'todo', JSON.stringify({ ...data, occ }), latest, keep.id);
  for (const t of g.slice(1)) { collapsed[t.id] = { series: keep.id, day: t.date.slice(0, 10) }; dropEntry(t.id); }
  report.push(`collapsed ${g.length} × "${keep.title}" (${days[0]} → ${days.at(-1)}, ${Object.values(occ).filter((o) => o.done).length} done) into repeating task ${keep.id.slice(0, 8)}`);
}

// 2. friend cadences → check-in tasks
for (const f of db.prepare("SELECT * FROM entries WHERE form='friend'").all()) {
  const d = J(f.data);
  if (!d.every && !f.date) continue;
  const id = uuid(`checkin|${f.id}`);
  if (db.prepare('SELECT 1 FROM entries WHERE id=?').get(id)) continue;
  const n = EVERY_DAYS[d.every] || 7;
  const due = (f.date ? f.date.slice(0, 10) : TODAY) + (d.time ? `T${d.time}` : '');
  insertEntry({ id, type: 'task', title: `${d.action || 'Check in with'} ${f.title}`, status: 'todo', date: due, data: { repeat: { after: n }, ...(d.last ? { last: d.last } : {}) } }, tagsOf(f.id).length ? tagsOf(f.id) : ['social']);
  link(id, f.id, 'about');
  const { every, action, time, ...rest } = d;
  db.prepare('UPDATE entries SET data=?, date=NULL, updated_at=? WHERE id=?').run(JSON.stringify(rest), NOW, f.id);
  report.push(`friend "${f.title}": check-in → repeating task "${d.action || 'Check in with'} ${f.title}" every ${n} day(s) after done, next ${due}`);
}

// 3. seeds
const has = (sql, ...b) => !!db.prepare(sql).get(...b);
const tpl = (name, data) => {
  if (has("SELECT 1 FROM entries WHERE form='template' AND title=?", name)) return;
  insertEntry({ id: uuid(`template|${name}`), type: 'thing', form: 'template', title: name, data });
  report.push(`template "${name}"`);
};
tpl('Interview', { form: 'interview', minutes: 60, tags: ['jobs'], before: ['Research the company and team', 'Prepare 3 questions to ask', 'Review your resume stories'], during: [], after: ['Send a thank-you note'] });
tpl('Coffee chat', { form: 'chat', minutes: 30, tags: ['jobs'], before: ['Read their LinkedIn', 'Write 3 questions'], during: [], after: ['Send a thank-you note'] });
if (!has("SELECT 1 FROM tags WHERE user_id=? AND path='due-soon'", U)) {
  db.prepare('INSERT INTO tags (user_id,path,config) VALUES (?,?,?)').run(U, 'due-soon', JSON.stringify({ label: 'Due soon', query: 'type:task open due:<7d', color: '#5d6fd6', icon: 'tag', tile: false, order: 30 }));
  report.push('saved view "Due soon" (type:task open due:<7d)');
}
if (!has("SELECT 1 FROM entries WHERE type='task' AND title='Apply to jobs'")) {
  const id = uuid('task|apply-to-jobs');
  insertEntry({ id, type: 'task', title: 'Apply to jobs', status: 'todo', date: '2026-11-17', minutes: 60, notes: '2-3 applications. Inbox: ~/.local/share/job-apply/inbox.txt. Weekly target: 10.', data: { repeat: { after: 2 } } }, ['jobs']);
  report.push('repeating task "Apply to jobs" (again 2 days after done, first due 2026-11-17)');
}
console.log(report.map((r) => '  ' + r).join('\n') || '  (nothing to upgrade)');
