// Pulls new or changed items from the user's private Canvas calendar feed (secret CANVAS_ICS):
//   Canvas assignments      -> task/assignment, tagged school + school/<code>, part-of the course
//   Canvas calendar events  -> event, tagged the same way
// Runs hourly from the cron and on POST /api/v2/canvas-sync (also /api/canvas-sync). No-op when CANVAS_ICS is unset.
import { utcToLocal } from '../public/model.js';
import * as db from './db.js';

const CLASS_RE = /\b(cs|ie|rst|math|ece|stat)_(\d{3})_/i;

function parseIcs(text) {
  const lines = text.replace(/\r?\n[ \t]/g, '').split(/\r?\n/);
  const out = [];
  let ev = null;
  for (const l of lines) {
    if (l === 'BEGIN:VEVENT') ev = {};
    else if (l === 'END:VEVENT') { if (ev) out.push(ev); ev = null; }
    else if (ev) {
      const i = l.indexOf(':');
      if (i < 0) continue;
      const [name, ...params] = l.slice(0, i).split(';');
      ev[name] = { value: l.slice(i + 1), params: params.join(';') };
    }
  }
  return out;
}
const unesc = (s) => s.replace(/\\n/g, '\n').replace(/\\([,;\\])/g, '$1');
function localOf(v, tz, allDayTime) {
  if (!v) return null;
  if (/^\d{8}$/.test(v)) return `${v.slice(0, 4)}-${v.slice(4, 6)}-${v.slice(6, 8)}${allDayTime}`;
  const ms = Date.UTC(+v.slice(0, 4), +v.slice(4, 6) - 1, +v.slice(6, 8), +v.slice(9, 11), +v.slice(11, 13));
  return v.endsWith('Z') ? utcToLocal(ms, tz) : `${v.slice(0, 4)}-${v.slice(4, 6)}-${v.slice(6, 8)}T${v.slice(9, 11)}:${v.slice(11, 13)}`;
}

export async function syncCanvas(env, uid, settings) {
  if (!env.CANVAS_ICS) return { skipped: true, reason: 'CANVAS_ICS is not set' };
  const tz = settings.tz || 'America/Chicago';
  const res = await fetch(env.CANVAS_ICS, { headers: { 'user-agent': 'life-sync' } });
  if (!res.ok) return { error: res.status };
  const evs = parseIcs(await res.text()).filter((e) => /^event-(assignment|calendar-event)-\d+$/.test(e.UID?.value || ''));
  const cutoff = utcToLocal(Date.now() - 864e5, tz).slice(0, 10);
  const all = await db.loadAll(env, uid);
  const courses = all.entries.filter((e) => e.form === 'course');
  const synced = all.entries.filter((e) => e.data?.canvas_id || e.data?.canvas_event_id || /\/assignments\/\d+$/.test(e.data?.link || ''));
  let added = 0, changed = 0;
  const create = [];
  for (const e of evs) {
    const isAsg = e.UID.value.startsWith('event-assignment-');
    const cid = e.UID.value.split('-').pop();
    const date = localOf(e.DTSTART?.value || '', tz, isAsg ? 'T23:59' : '');
    if (!date || date.slice(0, 10) < cutoff) continue;
    const raw = unesc(e.SUMMARY?.value || '');
    const m = raw.match(CLASS_RE);
    const code = m ? `${m[1].toUpperCase()} ${m[2]}` : null;
    const title = raw.replace(/\s*\[[^\]]*\]?\s*$/, '').trim() || '(untitled)';
    const key = isAsg ? 'canvas_id' : 'canvas_event_id';
    const existing = synced.find((x) => x.data[key] === cid || (isAsg && (x.data.link || '').endsWith('/assignments/' + cid)));
    if (existing) {
      if (existing.date !== date || !existing.data[key]) { await db.updateEntry(env, uid, existing.id, { date, data: { [key]: cid } }); changed++; }
      continue;
    }
    const course = code && courses.find((c) => c.title.toUpperCase().startsWith(code));
    const tags = ['school', ...(code ? [`school/${code}`] : [])];
    const cm = raw.match(/\[([a-z]+_\d{3})_(\d+)_(\d+)/i);
    const data = { [key]: cid, source: 'canvas', ...(course ? {} : code ? { class: code } : {}) };
    if (isAsg && cm) data.link = `https://canvas.illinois.edu/courses/${cm[3]}/assignments/${cid}`;
    let minutes = null;
    if (!isAsg && e.DTEND) { const end = localOf(e.DTEND.value, tz, ''); if (end && date.length > 10) minutes = Math.max(0, Math.round((Date.parse(end + ':00Z') - Date.parse(date + ':00Z')) / 60000)) || null; }
    create.push({ type: isAsg ? 'task' : 'event', form: isAsg ? 'assignment' : null, title, status: isAsg ? 'todo' : 'upcoming', date, minutes, tags, data, links: course ? [{ type: 'part-of', to: course.id }] : [] });
    added++;
  }
  if (create.length) await db.createEntries(env, uid, create);
  return { added, changed, seen: evs.length };
}
