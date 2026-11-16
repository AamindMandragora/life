// Builds the subscribable ICS feed (Apple Calendar: File > New Calendar Subscription).
// Times are "floating" local times, so they show in whatever timezone the phone is in.
import { prepAt, prepTodo, label, linkIndex } from './reminders.js';

const DONE = new Set(['done', 'rejected', 'ghosted', 'dead', 'thanked', 'merged', 'out', 'bought', 'offer']);

const esc = (s) => String(s ?? '').replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n');

function fold(line) {
  const chars = Array.from(line);
  const out = [];
  let cur = '';
  let bytes = 0;
  const enc = new TextEncoder();
  for (const ch of chars) {
    const b = enc.encode(ch).length;
    if (bytes + b > 73) {
      out.push(cur);
      cur = ' ';
      bytes = 1;
    }
    cur += ch;
    bytes += b;
  }
  out.push(cur);
  return out.join('\r\n');
}

const ymd = (d) => d.replace(/-/g, '').slice(0, 8);
const stamp = () => new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d+/, '');

function nextDay(d) {
  const t = new Date(d.slice(0, 10) + 'T12:00:00Z');
  t.setUTCDate(t.getUTCDate() + 1);
  return t.toISOString().slice(0, 10);
}

function addMinutes(dt, mins) {
  // dt is 'YYYY-MM-DDTHH:MM' floating; do the math in UTC to avoid DST shifts.
  const t = new Date(dt + ':00Z');
  t.setUTCMinutes(t.getUTCMinutes() + mins);
  return t.toISOString().slice(0, 16);
}
const floating = (dt) => dt.replace(/[-:]/g, '').slice(0, 13) + '00';

function alarm(trigger, text) {
  return ['BEGIN:VALARM', 'ACTION:DISPLAY', `DESCRIPTION:${esc(text)}`, `TRIGGER:${trigger}`, 'END:VALARM'];
}

const ALARMS = {
  assignment: ['-P1D', '-PT2H'], jobevent: ['-P1D', '-PT1H'], app: ['-PT15H'], startup: ['PT9H'],
  project: ['PT9H'], task: ['PT9H'], pantry: ['PT9H'], event: ['-PT1H'], friend: ['PT18H'],
};
function describe(it) {
  if (!ALARMS[it.kind] && it.kind !== 'person') return null;
  const d = it.data || {};
  const alarms = it.kind === 'person' ? (it.status === 'scheduled' ? ['-PT1H'] : ['PT9H']) : ALARMS[it.kind];
  const minutes = it.kind === 'jobevent' ? d.minutes || 60 : it.kind === 'event' ? d.minutes || 120 : it.kind === 'person' && it.status === 'scheduled' ? d.minutes || 30 : 30;
  return { title: label(it), alarms, minutes };
}

export function buildFeed(items, settings) {
  const L = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//life//EN', 'CALSCALE:GREGORIAN', 'X-WR-CALNAME:Life', 'X-PUBLISHED-TTL:PT15M', 'REFRESH-INTERVAL;VALUE=DURATION:PT15M'];
  const ds = stamp();
  const soon = new Date(Date.now() + 14 * 864e5).toISOString().slice(0, 10);

  const addEv = (uid, title, start, mins, alarmTrig, desc) => {
    L.push('BEGIN:VEVENT', `UID:${uid}@life`, `DTSTAMP:${ds}`, `SUMMARY:${esc(title)}`, `DTSTART:${floating(start)}`, `DTEND:${floating(addMinutes(start, mins))}`);
    if (desc) L.push(`DESCRIPTION:${esc(desc)}`);
    L.push(...alarm(alarmTrig, title), 'END:VEVENT');
  };
  const idx = linkIndex(items);
  for (const it of items) {
    for (const s of it.data?.sessions || []) {
      if (!s.done && s.start) addEv(`${it.id}-${s.id}`, `Work: ${it.title}`, s.start.slice(0, 16), s.minutes || 60, '-PT5M', it.data?.notes);
    }
    if (!it.date || DONE.has(it.status)) continue;
    if (it.kind === 'task' && it.data?.before) continue; // shown inside the event's prep reminder
    if (it.kind === 'friend') {
      // Recurring check-in: repeats on its cadence from the next due date.
      const fd = it.data || {};
      const every = { day: 1, '3 days': 3, week: 7, '2 weeks': 14, month: 30 }[fd.every] || 7;
      const title = `${fd.action || 'Check in with'} ${it.title}`;
      const ev = ['BEGIN:VEVENT', `UID:${it.id}@life`, `DTSTAMP:${ds}`, `SUMMARY:${esc(title)}`];
      if (fd.time) { const st = `${it.date.slice(0, 10)}T${fd.time}`; ev.push(`DTSTART:${floating(st)}`, `DTEND:${floating(addMinutes(st, 15))}`); }
      else ev.push(`DTSTART;VALUE=DATE:${ymd(it.date)}`, `DTEND;VALUE=DATE:${ymd(nextDay(it.date))}`, 'TRANSP:TRANSPARENT');
      ev.push(`RRULE:FREQ=DAILY;INTERVAL=${every}`, ...alarm(fd.time ? 'PT0M' : 'PT18H', title), 'END:VEVENT');
      L.push(...ev);
      continue;
    }
    const todo = prepTodo(it, idx);
    if (todo.length) addEv(`${it.id}-prep`, `Before ${it.title}: ${todo.join(', ')}`, prepAt(it), 15, 'PT0M');
    if (it.data?.external) continue; // event already lives in Google/Outlook; only the prep reminder goes here
    const info = describe(it);
    if (!info) continue;
    if (it.kind === 'pantry' && it.date.slice(0, 10) > soon) continue; // only nag about food that's actually close
    const ev = ['BEGIN:VEVENT', `UID:${it.id}@life`, `DTSTAMP:${ds}`, `SUMMARY:${esc(info.title)}`];
    if (it.date.length > 10) {
      ev.push(`DTSTART:${floating(it.date)}`, `DTEND:${floating(addMinutes(it.date, info.minutes || 30))}`);
    } else {
      ev.push(`DTSTART;VALUE=DATE:${ymd(it.date)}`, `DTEND;VALUE=DATE:${ymd(nextDay(it.date))}`, 'TRANSP:TRANSPARENT');
    }
    const notes = [it.data?.notes, it.data?.link].filter(Boolean).join('\n');
    if (notes) ev.push(`DESCRIPTION:${esc(notes)}`);
    if (it.data?.link) ev.push(`URL:${esc(it.data.link)}`);
    for (const a of info.alarms) ev.push(...alarm(a, info.title));
    ev.push('END:VEVENT');
    L.push(...ev);
  }

  // Recurring gym blocks.
  const g = settings.gym;
  if (g?.start) {
    // One recurring block per distinct start time (weekday mornings vs. weekend hours).
    const byTime = {};
    for (const d of g.lift_days || []) { const t = (g.times && g.times[d]) || g.time || '07:00'; const pl = (g.places && g.places[d]) || g.place || ''; (byTime[t + '|' + pl] ||= []).push(d); }
    const codes = ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA'];
    for (const [key, days] of Object.entries(byTime)) {
      const [time, place] = key.split('|');
      let day = g.start;
      for (let i = 0; i < 7 && !days.includes(codes[new Date(day + 'T12:00:00Z').getUTCDay()]); i++) day = nextDay(day);
      const startDt = `${day}T${time}`;
      const title = place ? `Gym (${place})` : 'Gym';
      L.push(
        'BEGIN:VEVENT', `UID:gym-${time.replace(':', '')}-${place.replace(/\W/g, '')}@life`, `DTSTAMP:${ds}`, `SUMMARY:${esc(title)}`,
        `DTSTART:${floating(startDt)}`, `DTEND:${floating(addMinutes(startDt, g.minutes || 55))}`,
        `RRULE:FREQ=WEEKLY;BYDAY=${days.join(',')}`,
        ...Object.keys(g.overrides || {}).filter((d) => days.includes(codes[new Date(d + 'T12:00:00Z').getUTCDay()]) && d >= g.start).map((d) => `EXDATE:${floating(`${d}T${time}`)}`),
        ...alarm('-PT30M', title),
        'END:VEVENT'
      );
    }
  }

  // One-off gym sessions that were moved or added.
  for (const [d, ov] of Object.entries(g?.overrides || {})) {
    if (!ov?.time) continue;
    const st = `${d}T${ov.time}`, title = ov.place || g.place ? `Gym (${ov.place || g.place})` : 'Gym';
    L.push('BEGIN:VEVENT', `UID:gym-ov-${d}@life`, `DTSTAMP:${ds}`, `SUMMARY:${esc(title)}`, `DTSTART:${floating(st)}`, `DTEND:${floating(addMinutes(st, g.minutes || 55))}`, ...alarm('-PT30M', title), 'END:VEVENT');
  }
  L.push('END:VCALENDAR');
  return L.map(fold).join('\r\n') + '\r\n';
}
