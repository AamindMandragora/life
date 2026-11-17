// The subscribable ICS feed (Apple Calendar: File > New Calendar Subscription).
// Times are floating local times, so they show in whatever timezone the phone is in. Recurring events keep their RRULE.
import { formKey, isDone, isTimed, addMin, addDay, parseRule, FORMS, occStart } from '../public/model.js';

import { context, prepAt } from './reminders.js';

const esc = (s) => String(s ?? '').replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n');
function fold(line) {
  const out = [];
  let cur = '', bytes = 0;
  const enc = new TextEncoder();
  for (const ch of Array.from(line)) {
    const b = enc.encode(ch).length;
    if (bytes + b > 73) { out.push(cur); cur = ' '; bytes = 1; }
    cur += ch; bytes += b;
  }
  out.push(cur);
  return out.join('\r\n');
}
const ymd = (d) => d.replace(/-/g, '').slice(0, 8);
const stamp = () => new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d+/, '');
const floating = (dt) => dt.replace(/[-:]/g, '').slice(0, 13) + '00';
const alarm = (trigger, text) => ['BEGIN:VALARM', 'ACTION:DISPLAY', `DESCRIPTION:${esc(text)}`, `TRIGGER:${trigger}`, 'END:VALARM'];

const ALARMS = {
  assignment: ['-P1D', '-PT2H'], interview: ['-P1D', '-PT1H'], application: ['-PT15H'], startup: ['PT9H'], project: ['PT9H'], task: ['PT9H'],
  pantry: ['PT9H'], event: ['-PT1H'], chat: ['-PT1H'], session: ['-PT5M'], gym: ['-PT30M'], class: [],
};
const MINUTES = { interview: 60, event: 120, chat: 30, session: 60, gym: 55, class: 50 };

// Feed RRULE: UNTIL must be floating like DTSTART.
function feedRule(rrule) {
  const r = parseRule(rrule);
  if (!r) return null;
  return rrule.split(';').map((p) => (/^UNTIL=/i.test(p) && r.until ? `UNTIL=${r.until.replace(/[-:]/g, '')}00` : p)).join(';');
}

export function buildFeed(all) {
  const L = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//life//v2//EN', 'CALSCALE:GREGORIAN', 'X-WR-CALNAME:Life', 'X-PUBLISHED-TTL:PT15M', 'REFRESH-INTERVAL;VALUE=DURATION:PT15M'];
  const ds = stamp();
  const cx = context(all);
  const { forms } = cx;
  const soon = new Date(Date.now() + 14 * 864e5).toISOString().slice(0, 10);
  const vevent = (uid, title, start, mins, alarms, { desc, url, rrule, exdates, allDay } = {}) => {
    const ev = ['BEGIN:VEVENT', `UID:${uid}@life`, `DTSTAMP:${ds}`, `SUMMARY:${esc(title)}`];
    if (allDay || !isTimed(start)) ev.push(`DTSTART;VALUE=DATE:${ymd(start)}`, `DTEND;VALUE=DATE:${ymd(addDay(start, 1))}`, 'TRANSP:TRANSPARENT');
    else ev.push(`DTSTART:${floating(start)}`, `DTEND:${floating(addMin(start, mins || 30))}`);
    if (rrule) ev.push(`RRULE:${rrule}`);
    for (const x of exdates || []) ev.push(isTimed(start) ? `EXDATE:${floating(x)}` : `EXDATE;VALUE=DATE:${ymd(x)}`);
    if (desc) ev.push(`DESCRIPTION:${esc(desc)}`);
    if (url) ev.push(`URL:${esc(url)}`);
    for (const a of alarms) ev.push(...alarm(a, title));
    ev.push('END:VEVENT');
    L.push(...ev);
  };
  const prep = (e, date, key = null) => {
    const todo = cx.prepOpen(e.id, key).map((t) => t.title);
    if (todo.length) vevent(`${e.id}${key ? '-' + key : ''}-prep`, `Before ${e.title}: ${todo.join(', ')}`, prepAt(date, e.data?.prep_lead || 'night'), 15, ['PT0M']);
  };
  const descOf = (e) => [e.notes, e.data?.link].filter(Boolean).join('\n');

  for (const e of all.entries) {
    if (!e.date || e.type === 'log') continue;
    const k = formKey(e), f = forms[k] || FORMS[e.type];
    const d = e.data || {};
    if (e.type === 'event' || (e.type === 'task' && e.rrule)) {
      const isTask = e.type === 'task';
      const mins = isTask ? e.minutes || 30 : e.minutes ?? f?.defaultMinutes ?? MINUTES[k] ?? 60;
      const title = cx.label(e);
      const alarms = isTask ? (isTimed(e.date) ? ['PT0M'] : ['PT9H']) : ALARMS[k] ?? ALARMS.event;
      if (e.rrule) {
        const rule = feedRule(e.rrule);
        if (!rule) continue;
        if (d.ext_title || d.external) continue; // also lives in an imported calendar
        const occ = d.occ || {};
        const covered = isTask ? cx.L.in(e.id, 'part-of').filter((l) => l.to_occ).map((l) => l.to_occ) : [];
        const exdates = [...new Set([...Object.entries(occ).filter(([, v]) => v.skip || v.start || (isTask && v.done)).map(([day]) => day), ...covered])].map((day) => (isTimed(e.date) ? `${day}${e.date.slice(10, 16)}` : day));
        vevent(e.id, title, e.date, mins, alarms, { desc: descOf(e), rrule: rule, exdates });
        for (const [day, v] of Object.entries(occ)) if (v.start && !v.skip && !(isTask && v.done) && !covered.includes(day)) vevent(`${e.id}-${day}`, title, v.start, v.minutes ?? mins, alarms, { desc: descOf(e) });
        for (const key of new Set(cx.L.in(e.id, 'before').filter((l) => l.to_occ).map((l) => l.to_occ))) { const st = occStart(e, key); if (st) prep(e, st, key); }
        continue;
      }
      if (isDone(e, forms)) continue;
      prep(e, e.date);
      if (d.external || d.ext_title) continue;
      vevent(e.id, title, e.date, mins, alarms, { desc: descOf(e), url: d.link });
      continue;
    }
    if (isDone(e, forms)) continue;
    if (cx.L.out(e.id, 'before').length) continue; // shown inside the target's prep reminder
    if (k === 'friend') {
      const every = { day: 1, '3 days': 3, week: 7, '2 weeks': 14, month: 30 }[d.every] || 7;
      const title = `${d.action || 'Check in with'} ${e.title}`;
      const start = d.time ? `${e.date.slice(0, 10)}T${d.time}` : e.date.slice(0, 10);
      vevent(e.id, title, start, 15, [d.time ? 'PT0M' : 'PT18H'], { rrule: `FREQ=DAILY;INTERVAL=${every}` });
      continue;
    }
    prep(e, e.date);
    if (k === 'pantry' && e.date.slice(0, 10) > soon) continue;
    let alarms = ALARMS[k];
    if (k === 'person') alarms = e.status === 'scheduled' ? ['-PT1H'] : ['PT9H'];
    if (!alarms) continue;
    const mins = k === 'person' && e.status === 'scheduled' ? e.minutes || 30 : 30;
    vevent(e.id, cx.label(e), isTimed(e.date) ? e.date : e.date.slice(0, 10), mins, alarms, { desc: descOf(e), url: d.link });
  }
  L.push('END:VCALENDAR');
  return L.map(fold).join('\r\n') + '\r\n';
}
