#!/usr/bin/env node
// Migrates a Life v1 database (a sqlite file made from `wrangler d1 export`) to the v2 schema.
// Usage: node migrate/migrate.mjs <v1.db> <out.sql> [--ics <school.ics>] [--url https://life-v2...] [--feed-token X] [--keep-push] [--reuse <earlier-v2.sqlite>]
// Output is a full SQL script (schema + data) for an empty v2 D1 database. IDs of v1 items are preserved.
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import ICAL from 'ical.js';
import { DEFAULT_GYM } from '../public/data.js';
import { DEFAULT_TAGS, dowOf, addDay } from '../public/model.js';

const args = process.argv.slice(2);
const flag = (k) => { const i = args.indexOf('--' + k); return i >= 0 ? args[i + 1] : null; };
const [dbPath, outPath] = args;
if (!dbPath || !outPath) { console.error('usage: migrate.mjs <v1.db> <out.sql> [--ics school.ics] [--url URL] [--feed-token T]'); process.exit(1); }
const TZ = 'America/Chicago';
const U = 'owner';
const NOW = new Date().toISOString();
const TODAY = new Intl.DateTimeFormat('en-CA', { timeZone: TZ }).format(new Date());

const q = (sql) => JSON.parse(execFileSync('sqlite3', ['-json', dbPath, sql], { encoding: 'utf8' }) || '[]');
const items = q('SELECT * FROM items ORDER BY created_at').map((r) => ({ ...r, data: JSON.parse(r.data || '{}') }));
const settings = Object.fromEntries(q('SELECT key, value FROM settings').map((r) => [r.key, JSON.parse(r.value)]));
const byId = new Map(items.map((i) => [i.id, i]));

const entries = [], links = [], report = {};
// --reuse <v2.sqlite>: give generated entries (places, gym, class meetings, sessions...) the ids they had in an earlier
// migration, matched by type/form/title/date, so two migrations of the same data can be diffed and merged.
const reuse = new Map();
const usedIds = new Set(items.map((i) => i.id));
if (flag('reuse')) {
  for (const r of JSON.parse(execFileSync('sqlite3', ['-json', flag('reuse'), 'SELECT id, type, form, title, date FROM entries'], { encoding: 'utf8' }) || '[]')) {
    const k = `${r.type}|${r.form || ''}|${r.title}|${r.date || ''}`;
    if (!usedIds.has(r.id) && !reuse.has(k)) reuse.set(k, r.id);
  }
}
const reuseId = (e) => { const id = reuse.get(`${e.type}|${e.form || ''}|${e.title || '(untitled)'}|${e.date || ''}`); if (id && !usedIds.has(id)) { usedIds.add(id); return id; } return null; };
const count = (k) => (report[k] = (report[k] || 0) + 1);
function add(e) {
  const tags = [...new Set(e.tags || [])];
  const data = { ...(e.data || {}) };
  for (const k of Object.keys(data)) if (data[k] === null || data[k] === undefined || data[k] === '') delete data[k];
  entries.push({
    id: e.id || reuseId(e) || randomUUID(), user_id: U, type: e.type, form: e.form || null, title: e.title || '(untitled)', status: e.status ?? null,
    date: e.date || null, minutes: e.minutes != null && e.minutes !== '' ? Math.round(Number(e.minutes)) : null, rrule: e.rrule || null,
    notes: e.notes || null, data, created_at: e.created_at || NOW, updated_at: e.updated_at || NOW, tags,
  });
  return entries.at(-1);
}
const link = (from, to, type, offset = null) => links.push({ id: randomUUID(), user_id: U, from_id: from, to_id: to, type, offset_min: offset, data: {}, created_at: NOW });
// Pulls notes/minutes out of data into their v2 columns.
function lift(it, extra = {}) {
  const { notes, minutes, ...data } = it.data;
  return { id: it.id, title: it.title, status: it.status, date: it.date, notes, minutes, data, created_at: it.created_at, updated_at: it.updated_at, ...extra };
}
const codeOf = (title) => { const m = String(title).match(/([A-Z]{2,5})\s*(\d{3})/i); return m ? `${m[1].toUpperCase()} ${m[2]}` : String(title).trim(); };

// ----- courses first (assignments and meetings point at them) -----
const courseByCode = new Map();
for (const it of items.filter((i) => i.kind === 'class')) {
  const code = codeOf(it.title);
  const e = add(lift(it, { type: 'thing', form: 'course', tags: ['school', `school/${code}`] }));
  courseByCode.set(code, e);
  count('class → thing/course');
}
// ----- projects (sub-projects "X: Y" become tasks part-of X) -----
const projects = items.filter((i) => i.kind === 'project');
const projByTitle = new Map(projects.map((p) => [p.title.toLowerCase(), p]));
const projKey = (t) => t.toLowerCase().split(/[\s:(]/)[0].replace(/[^a-z0-9]/g, '');
for (const it of projects) {
  const m = it.title.match(/^(.+?):\s*(.+)$/);
  const parent = m && projByTitle.get(m[1].toLowerCase());
  if (parent) {
    const { type, ...rest } = it.data;
    const t = m[2].charAt(0).toUpperCase() + m[2].slice(1);
    add(lift({ ...it, data: rest }, { type: 'task', form: null, title: t, status: DONEISH(it.status) ? 'done' : 'todo', tags: ['projects'] }));
    link(it.id, parent.id, 'part-of');
    count('project "X: Y" → task part-of X');
  } else {
    add(lift(it, { type: 'thing', form: 'project', tags: ['projects'] }));
    count('project → thing/project');
  }
}
function DONEISH(s) { return ['merged', 'done'].includes(s); }

// ----- everything else -----
const AREA_TAGS = new Set(['gym', 'food', 'jobs', 'school']);
for (const it of items) {
  const d = it.data;
  switch (it.kind) {
    case 'class': case 'project': break;
    case 'task': {
      const { area, before, sessions, prep, ...rest } = d;
      let tags = AREA_TAGS.has(area) ? [area] : [];
      // A task that names a project ("Build LLVM from source") belongs to Projects, not School.
      const proj = projects.find((p) => !p.title.includes(':') && new RegExp(`\\b${projKey(p.title)}\\b`, 'i').test(it.title));
      if (proj) { tags = tags.filter((t) => t !== 'school').concat('projects'); link(it.id, proj.id, 'part-of'); count('task naming a project → +projects, part-of'); }
      const e = add(lift({ ...it, data: rest }, { type: 'task', form: null, tags }));
      if (before && byId.has(before)) { link(it.id, before, 'before'); count('task.data.before → link before'); }
      sessionsOf(e, sessions);
      count('task → task');
      break;
    }
    case 'event': add(lift(it, { type: 'event', form: null, tags: [] })); count('event → event'); break;
    case 'app': add(lift(it, { type: 'task', form: 'application', tags: ['jobs'] })); count('app → task/application'); break;
    case 'jobevent': { const { sessions, ...rest } = d; const e = add(lift({ ...it, data: rest }, { type: 'event', form: 'interview', tags: ['jobs'] })); sessionsOf(e, sessions); count('jobevent → event/interview'); break; }
    case 'startup': add(lift(it, { type: 'thing', form: 'startup', tags: ['jobs'] })); count('startup → thing/startup'); break;
    case 'person': add(lift(it, { type: 'thing', form: 'person', tags: ['jobs'] })); count('person → thing/person'); break;
    case 'friend': { const { undefined_on, ...rest } = d; add(lift({ ...it, data: rest }, { type: 'thing', form: 'friend', status: null, tags: ['social'] })); count('friend → thing/friend'); break; }
    case 'goal': add(lift({ ...it, data: { ...d, target: d.target != null ? Number(d.target) : undefined } }, { type: 'thing', form: 'goal', tags: ['goals'] })); count('goal → thing/goal'); break;
    case 'assignment': {
      const { class: cls, sessions, ...rest } = d;
      const course = cls && courseByCode.get(codeOf(cls));
      const e = add(lift({ ...it, data: course ? rest : { ...rest, class: cls } }, { type: 'task', form: 'assignment', tags: ['school', ...(course ? [`school/${codeOf(cls)}`] : [])] }));
      if (course) link(it.id, course.id, 'part-of');
      sessionsOf(e, sessions);
      count('assignment → task/assignment (+part-of course)');
      break;
    }
    case 'pantry': add(lift(it, { type: 'thing', form: 'pantry', tags: ['food'] })); count('pantry → thing/pantry'); break;
    case 'shop': add(lift(it, { type: 'task', form: 'shop', tags: ['food'] })); count('shop → task/shop'); break;
    case 'meal': add(lift(it, { type: 'thing', form: 'meal', tags: ['food'] })); count('meal → thing/meal'); break;
    case 'lift': add(lift(it, { type: 'log', form: 'lift', status: null, tags: ['gym'] })); count('lift → log/lift'); break;
    case 'weigh': add(lift(it, { type: 'log', form: 'weigh', status: null, tags: ['gym'] })); count('weigh → log/weigh'); break;
    default: add(lift(it, { type: 'thing', form: it.kind, tags: [] })); count(`${it.kind} → thing/${it.kind} (unknown kind)`);
  }
}
function sessionsOf(parent, sessions) {
  for (const s of sessions || []) {
    if (!s.start) continue;
    const e = add({ type: 'event', form: 'session', title: parent.title, status: s.done ? 'done' : 'upcoming', date: s.start.slice(0, 16), minutes: s.minutes || 60, tags: parent.tags, data: {} });
    link(e.id, parent.id, 'session-of');
    count('data.sessions[] → event/session + session-of');
  }
}

// ----- places → things -----
const placeIds = new Map();
for (const p of settings.places || []) {
  const { name, ...data } = p;
  const e = add({ type: 'thing', form: 'place', title: name, tags: ['places'], data });
  placeIds.set(name, e.id);
  count('settings.places[] → thing/place');
}

// ----- gym: plan thing + recurring events -----
const { sessions, names, short, about, order, first, intro, cardio, rules } = DEFAULT_GYM;
const plan = add({ type: 'thing', form: 'plan', title: 'Upper / Lower', tags: ['gym'], data: { sessions, names, short, about, order, first, intro, cardio, rules } });
count('gym plan → thing/plan');
const g = settings.gym;
if (g?.lift_days?.length) {
  const groups = {};
  for (const c of g.lift_days) {
    const t = g.times?.[c] || g.time || '07:00', pl = g.places?.[c] || g.place || '';
    (groups[t + '|' + pl] ||= []).push(c);
  }
  const codesOrder = ['MO', 'TU', 'WE', 'TH', 'FR', 'SA', 'SU'];
  const evByDow = {};
  for (const [key, days] of Object.entries(groups)) {
    const [time, place] = key.split('|');
    let day = g.start || TODAY;
    for (let i = 0; i < 7 && !days.includes(dowOf(day)); i++) day = addDay(day, 1);
    const e = add({ type: 'event', form: 'gym', title: 'Gym', date: `${day}T${time}`, minutes: g.minutes || 55, rrule: `FREQ=WEEKLY;BYDAY=${days.sort((a, b) => codesOrder.indexOf(a) - codesOrder.indexOf(b)).join(',')}`, tags: ['gym'], data: { location: place || null, occ: {} } });
    link(e.id, plan.id, 'about');
    for (const c of days) evByDow[c] = e;
    count('settings.gym → recurring event/gym');
  }
  for (const [d, ov] of Object.entries(g.overrides || {})) {
    const e = evByDow[dowOf(d)];
    if (e) e.data.occ[d] = ov.skip ? { skip: true } : { start: `${d}T${ov.time}`, ...(ov.place ? { location: ov.place } : {}) };
    else if (!ov.skip && ov.time) { const one = add({ type: 'event', form: 'gym', title: 'Gym', date: `${d}T${ov.time}`, minutes: g.minutes || 55, tags: ['gym'], data: { location: ov.place || g.place } }); link(one.id, plan.id, 'about'); }
    count('gym.overrides → occ');
  }
}

// ----- class meetings from the School calendar -----
const icsPath = flag('ics');
if (icsPath) {
  const comp = new ICAL.Component(ICAL.parse(readFileSync(icsPath, 'utf8')));
  const local = (t) => {
    if (!t) return null;
    if (t.isDate) return t.toString().slice(0, 10);
    if (t.zone && t.zone.tzid === 'UTC' || t.timezone === 'Z' || t.zone === ICAL.Timezone.utcTimezone) {
      return new Intl.DateTimeFormat('sv-SE', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }).format(t.toJSDate()).replace(' ', 'T');
    }
    return t.toString().slice(0, 16);
  };
  const vevents = comp.getAllSubcomponents('vevent');
  const overrides = {};
  for (const v of vevents) {
    const rid = v.getFirstPropertyValue('recurrence-id');
    if (rid) (overrides[v.getFirstPropertyValue('uid')] ||= []).push(v);
  }
  for (const v of vevents) {
    const r = v.getFirstPropertyValue('rrule');
    if (!r || v.getFirstPropertyValue('recurrence-id')) continue;
    const until = r.until ? local(r.until) : null;
    if (until && until.slice(0, 10) < TODAY) continue;
    const summary = v.getFirstPropertyValue('summary') || '';
    const code = (summary.match(/\b([A-Z]{2,5})\s*(\d{3})\b/) || []).slice(1).join(' ');
    const course = code && courseByCode.get(code);
    if (!course) continue;
    const start = local(v.getFirstPropertyValue('dtstart'));
    const end = local(v.getFirstPropertyValue('dtend'));
    const minutes = end ? Math.round((Date.parse(end + ':00Z') - Date.parse(start + ':00Z')) / 60000) : 50;
    const parts = summary.split(' - ').map((s) => s.trim());
    const room = parts.length >= 3 ? parts[0] : null;
    const who = parts.length >= 3 ? parts.slice(2).join(' - ') : null;
    const occ = {};
    for (const p of v.getAllProperties('exdate')) for (const val of p.getValues()) occ[local(val).slice(0, 10)] = { skip: true };
    for (const o of overrides[v.getFirstPropertyValue('uid')] || []) {
      const origStart = local(o.getFirstPropertyValue('recurrence-id'));
      const orig = origStart.slice(0, 10);
      const ns = local(o.getFirstPropertyValue('dtstart'));
      if (o.getFirstPropertyValue('status') === 'CANCELLED') occ[orig] = { skip: true };
      else if (ns !== origStart) occ[orig] = { start: ns };
    }
    const byday = r.parts?.BYDAY || [];
    const rule = ['FREQ=WEEKLY', r.interval > 1 ? `INTERVAL=${r.interval}` : null, byday.length ? `BYDAY=${byday.join(',')}` : null, until ? `UNTIL=${until.slice(0, 10).replace(/-/g, '')}` : null].filter(Boolean).join(';');
    const e = add({
      type: 'event', form: 'class', title: who ? `${code} · ${who}` : code, date: start, minutes, rrule: rule,
      tags: ['school', `school/${code}`],
      data: { location: room, address: v.getFirstPropertyValue('location') || null, ext_title: summary, occ },
    });
    link(e.id, course.id, 'part-of');
    count('School calendar recurring class → event/class (+part-of course)');
  }
}

// ----- settings -----
const outSettings = {};
for (const [k, v] of Object.entries(settings)) {
  if (['gym', 'places'].includes(k)) continue;
  if (['push_subs', 'push_last'].includes(k) && !args.includes('--keep-push')) continue; // device subscriptions only survive if VAPID_JWK is kept too
  outSettings[k] = v;
}
outSettings.tz ||= TZ;
const base = flag('url'), ft = flag('feed-token');
if (base && ft) outSettings.feed_url = `${base}/cal/${ft}.ics`; // new feed token; otherwise the v1 feed_url is kept

// ----- SQL -----
const s = (v) => (v === null || v === undefined ? 'NULL' : typeof v === 'number' ? String(v) : `'${String(v).replace(/'/g, "''")}'`);
const L = [readFileSync(new URL('../schema.sql', import.meta.url), 'utf8')];
L.push(`INSERT INTO users (id,name,email,created_at) VALUES ('owner','Owner',NULL,${s(NOW)});`);
for (const e of entries) {
  L.push(`INSERT INTO entries (id,user_id,type,form,title,status,date,minutes,rrule,notes,data,created_at,updated_at) VALUES (${[e.id, e.user_id, e.type, e.form, e.title, e.status, e.date, e.minutes, e.rrule, e.notes, JSON.stringify(e.data), e.created_at, e.updated_at].map(s).join(',')});`);
  for (const t of e.tags) L.push(`INSERT INTO entry_tags (entry_id,user_id,tag) VALUES (${s(e.id)},'owner',${s(t)});`);
}
for (const l of links) L.push(`INSERT INTO links (id,user_id,from_id,to_id,type,offset_min,data,created_at) VALUES (${[l.id, l.user_id, l.from_id, l.to_id, l.type, l.offset_min, '{}', l.created_at].map(s).join(',')});`);
for (const [path, cfg] of Object.entries(DEFAULT_TAGS)) L.push(`INSERT INTO tags (user_id,path,config) VALUES ('owner',${s(path)},${s(JSON.stringify(cfg))});`);
for (const [k, v] of Object.entries(outSettings)) L.push(`INSERT INTO settings (user_id,key,value) VALUES ('owner',${s(k)},${s(JSON.stringify(v))});`);
writeFileSync(outPath, L.join('\n') + '\n');

console.log(`v1 items: ${items.length} → v2 entries: ${entries.length}, links: ${links.length}, settings: ${Object.keys(outSettings).length}`);
for (const [k, n] of Object.entries(report)) console.log(`  ${String(n).padStart(3)}  ${k}`);
const types = {};
for (const e of entries) types[`${e.type}/${e.form || '-'}`] = (types[`${e.type}/${e.form || '-'}`] || 0) + 1;
console.log('by type/form:', JSON.stringify(types));
