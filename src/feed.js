// ICS feed of a user's events and timed tasks (subscribe from Google / Apple Calendar).
import { liveItems, isTimed, addDay, addMin } from '../public/core.js';

const esc = (s) => String(s || '').replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n');
function fold(line) {
  const out = [];
  let s = line;
  while (s.length > 74) { out.push(s.slice(0, 74)); s = ' ' + s.slice(74); }
  out.push(s);
  return out.join('\r\n');
}
const dt = (d) => (isTimed(d) ? d.slice(0, 16).replace(/[-:]/g, '') + '00' : d.slice(0, 10).replace(/-/g, ''));
const prop = (k, d) => (isTimed(d) ? `${k}:${dt(d)}` : `${k};VALUE=DATE:${dt(d)}`);

export function buildFeed(all) {
  const stamp = new Date().toISOString().replace(/[-:]/g, '').slice(0, 15) + 'Z';
  const L = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//life//v3//EN', 'X-WR-CALNAME:Life', 'CALSCALE:GREGORIAN'];
  const ev = (uid, title, start, end, x, extra = []) => {
    L.push('BEGIN:VEVENT', `UID:${uid}@life`, `DTSTAMP:${stamp}`, prop('DTSTART', start), prop('DTEND', end), fold(`SUMMARY:${esc(title)}`));
    if (x.body) L.push(fold(`DESCRIPTION:${esc(x.body)}`));
    if (x.fields?.location) L.push(fold(`LOCATION:${esc(x.fields.location)}`));
    L.push(...extra, 'END:VEVENT');
  };
  for (const x of liveItems(all.items, all.tags)) {
    let start, end;
    if (x.kind === 'event') { start = x.start; end = isTimed(x.end) ? x.end : addDay(x.end, 1); }
    else if (x.kind === 'task' && x.due && isTimed(x.due) && !x.done_at) { start = x.due; end = addMin(x.due, 15); }
    else continue;
    const title = x.kind === 'task' ? `Due: ${x.title}` : x.title;
    const extra = [];
    if (x.rrule) {
      extra.push(`RRULE:${x.rrule}`);
      for (const [k, o] of Object.entries(x.occ || {})) if (o.skip || o.start) extra.push(isTimed(start) ? `EXDATE:${dt(k + start.slice(10))}` : `EXDATE;VALUE=DATE:${dt(k)}`);
    }
    ev(x.id, title, start, end, x, extra);
    // Moved occurrences become their own events.
    for (const [k, o] of Object.entries(x.rrule ? x.occ || {} : {})) if (o.start && !o.skip) ev(`${x.id}-${k}`, title, o.start, o.end || (isTimed(o.start) ? addMin(o.start, 60) : addDay(o.start, 1)), x);
  }
  L.push('END:VCALENDAR');
  return L.join('\r\n') + '\r\n';
}
