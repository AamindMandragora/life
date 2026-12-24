// Plan time: put a task into a work block. The task becomes due when the block ends (the server keeps that in sync,
// and keeps the task's real date as fields.deadline). The block goes in the first free stretch before the deadline.
import { S, api, toast, createItem, live, today, nowLocal, isTimed, addMin, addDay, fmtDay, fmtTime, reindex } from '/ui.js';
import { occurrences } from '/core.js';

const DAY_START = 9 * 60, DAY_END = 22 * 60, STEP = 30;
const mins = (iso) => Number(iso.slice(11, 13)) * 60 + Number(iso.slice(14, 16));
const at = (ymd, m) => `${ymd}T${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;

// Busy stretches from your events and linked calendars (all-day ones don't block time).
function busy(from, to) {
  const evs = [...live().filter((x) => x.kind === 'event'), ...(S.ext || []).filter((x) => !x._holiday)];
  return occurrences(evs, from, to).filter((o) => !o.allDay && o.end).map((o) => [o.start, o.end]);
}
export function freeSlot(len, before) {
  const now = nowLocal();
  const t = today();
  const last = before && before.slice(0, 10) >= t ? before.slice(0, 10) : addDay(t, 7);
  const taken = busy(t, last);
  const free = (s, e) => !taken.some(([a, b]) => a < e && b > s);
  for (let d = t; d <= last; d = addDay(d, 1)) {
    let m = DAY_START;
    if (d === t) m = Math.max(m, Math.ceil((mins(now) + 1) / STEP) * STEP);
    for (; m + len <= DAY_END; m += STEP) {
      const s = at(d, m), e = addMin(s, len);
      if (before && before >= now && e > before) return null;
      if (free(s, e)) return s;
    }
  }
  return null;
}

// opts: {minutes, start}. With a start (a drop on the calendar) the block goes exactly there.
export async function planTime(task, opts = {}) {
  if (typeof opts === 'number') opts = { minutes: opts };
  const len = Number(opts.minutes || task.fields?.minutes) || 60;
  const dl = task.fields?.deadline || task.due;
  const deadline = dl ? (isTimed(dl) ? dl : dl + 'T23:59') : null;
  let start = opts.start || freeSlot(len, deadline), late = false;
  if (!start) { start = freeSlot(len, null); late = true; }
  if (!start) return toast('No free hour in the next week. Make a block on the calendar and link it.');
  const ev = await createItem({ kind: 'event', title: task.title, tags: task.tags || [], start, end: addMin(start, len), rels: [{ type: 'during', from: task.id }] });
  // The server moved the task's due to the block's end: bring that copy in.
  const fresh = await api('items/' + encodeURIComponent(task.id));
  const { rels, ...item } = fresh;
  S.items = S.items.map((x) => (x.id === item.id ? item : x));
  reindex();
  const day = start.slice(0, 10);
  toast(`${late ? 'Nothing free before the deadline, so: ' : opts.start ? 'Blocked out ' : 'Planned '}${day === today() ? 'today' : fmtDay(day)}, ${fmtTime(start.slice(11))}–${fmtTime(addMin(start, len).slice(11))}. Drag it on the calendar to move it.`);
  window.dispatchEvent(new Event('life:changed'));
  return ev;
}
