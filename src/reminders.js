// Which push reminders came due in (from, to] (floating local times).
// Events: fields.remind minutes before the start (default 10). Tasks with a time: at the due time; all-day tasks: 9am.
// fields.remind = 'none' turns one off.
import { occurrences, liveItems, addMin, isTimed } from '../public/core.js';

const human = (min) => (min >= 1440 ? `in ${Math.round(min / 1440)} day${min >= 2880 ? 's' : ''}` : min >= 60 ? `in ${Math.round(min / 60)} h` : min > 0 ? `in ${min} min` : 'now');

export function computeReminders(all, from, to) {
  const out = [];
  const day0 = from.slice(0, 10), day1 = addMin(to, 2 * 1440).slice(0, 10);
  for (const o of occurrences(liveItems(all.items, all.tags), day0, day1)) {
    const x = o.x;
    if (o.done || x.fields?.remind === 'none') continue;
    let at, body;
    if (x.kind === 'event') {
      const lead = Number(x.fields?.remind ?? 10) || 0;
      if (!isTimed(o.start)) continue;
      at = addMin(o.start, -lead);
      body = `Starts ${human(lead)}${x.fields?.location ? ' · ' + x.fields.location : ''}`;
    } else {
      at = isTimed(o.start) ? addMin(o.start, -(Number(x.fields?.remind) || 0)) : o.start + 'T09:00';
      body = isTimed(o.start) ? 'Due ' + o.start.slice(11, 16) : 'Due today';
    }
    if (at > from && at <= to) out.push({ title: x.title, body, tag: o.ref, url: `/#/i/${x.id}` });
  }
  return out;
}
