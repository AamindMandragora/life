// When each push reminder fires, in local floating time ('YYYY-MM-DDTHH:MM'). Used by the cron in worker.js.
import { FORMS, formKey, isDone, occurrences, linkIndex, addMin, addDay, isTimed, reminderLabel, dowOf, repeatsAfter, prepAt, coveredBy } from '../public/model.js';

export { utcToLocal, prepAt } from '../public/model.js';

function human(min) {
  if (min < 60) return `${min} min`;
  if (min < 1440) return `${min / 60} hour${min === 60 ? '' : 's'}`;
  return `${min / 1440} day${min === 1440 ? '' : 's'}`;
}
const fmtClock = (local) => {
  let [h, m] = local.slice(11, 16).split(':').map(Number);
  const ap = h >= 12 ? 'pm' : 'am';
  h = h % 12 || 12;
  return m ? `${h}:${String(m).padStart(2, '0')}${ap}` : `${h}${ap}`;
};


export function context(all) {
  const forms = { ...FORMS, ...(all.settings?.forms || {}) };
  const byId = new Map(all.entries.map((e) => [e.id, e]));
  const L = linkIndex(all.links || []);
  const places = new Map(all.entries.filter((e) => e.form === 'place').map((p) => [p.title.toLowerCase(), p]));
  const parentOf = (e, type) => { const l = L.out(e.id, type)[0]; return l ? byId.get(l.to_id) : null; };
  // Open prep tasks of an entry, or of one occurrence (key) of a recurring one.
  const prepOpen = (id, key = null) => L.inOcc(id, 'before', key).map((l) => byId.get(l.from_id)).filter((t) => t && !isDone(t, forms));
  // Recurring-task occurrences stood in for by a specific task ("Send one LinkedIn DM" on the 18th = "DM Alan Turing").
  const coverOf = (e, key) => coveredBy(L, e, key).map((l) => byId.get(l.from_id)).filter(Boolean);
  // A task "scheduled" by a work session that starts exactly when it is due: the task's reminder is the one that fires.
  const scheduledTask = (s) => { const t = parentOf(s, 'session-of'); return t && t.type === 'task' && !isDone(t, forms) && t.date && s.date && t.date.slice(0, 16) === s.date.slice(0, 16) ? t : null; };
  const label = (e) => { const p = formKey(e) === 'session' ? parentOf(e, 'session-of') : null; return p && p.type === 'task' && !p.form && p.title === e.title ? e.title : reminderLabel(e, { course: formKey(e) === 'assignment' ? parentOf(e, 'part-of')?.title : null, parent: parentOf(e, 'session-of')?.title }); };
  const placeOf = (n) => n && places.get(String(n).toLowerCase().trim());
  return { forms, byId, L, placeOf, parentOf, prepOpen, coverOf, scheduledTask, label };
}

// All reminders with fire time in (from, to].
export function computeReminders(all, from, to) {
  const out = [];
  const add = (at, title, body, tag, url = '/#/') => { if (at > from && at <= to) out.push({ at, title, body, tag, url }); };
  const cx = context(all);
  const { forms } = cx;
  const leadOf = (e, f) => {
    const r = e.data?.remind;
    if (r === 'none') return null;
    if (r != null && r !== '') return Number(r);
    return f.remind ?? null;
  };
  const travel = (e, start, loc) => {
    const pl = cx.placeOf(loc);
    if (pl?.data?.travel) add(addMin(start, -Number(pl.data.travel)), `Leave now for ${e.title}`, `${pl.data.travel} min to ${pl.title}`, `go-${e.id}-${start.slice(0, 10)}`);
  };
  const prep = (e, date, key = null) => {
    const todo = cx.prepOpen(e.id, key).map((t) => t.title);
    if (!todo.length) return;
    const k = key ? `${e.id}-${key}` : e.id;
    add(prepAt(date, e.data?.prep_lead || 'night'), `Before ${e.title}`, `Still to do: ${todo.join(', ')}`, `prep-${k}`, `/#/e/${e.id}`);
    if (isTimed(date)) add(addMin(date, -75), `Leaving soon for ${e.title}?`, `Still not done: ${todo.join(', ')}`, `prep2-${k}`, `/#/e/${e.id}`);
  };

  // Events (one-off and every occurrence of recurring ones).
  for (const o of occurrences(all.entries, addDay(from, -1), addDay(to, 3), forms)) {
    const e = o.e, f = forms[formKey(e)] || FORMS.event;
    if (o.done || (!o.recurring && isDone(e, forms))) continue;
    if (e.type === 'task' && cx.coverOf(e, o.key).length) continue; // the standing-in task reminds instead
    if (formKey(e) === 'session' && !o.recurring && cx.scheduledTask(e)) continue; // its task reminds at the same moment
    if (formKey(e) === 'session' && (() => { const t = cx.parentOf(e, 'session-of'); return t && t.type === 'task' && t.title === e.title && isDone(t, forms); })()) continue; // its task is already done
    if (formKey(e) === 'gym') {
      const pl = cx.placeOf(o.location);
      const lead = pl?.data?.travel ? Number(pl.data.travel) : 30;
      add(addMin(o.start, -lead), pl?.data?.travel ? 'Leave for the gym' : 'Gym in 30 min', pl?.data?.travel ? `${pl.data.travel} min to ${pl.title}` : 'Open Life for today\'s session', `gym-${o.key}`, '/#/gym');
      continue;
    }
    const lead = leadOf(e, f);
    if (lead != null && !e.data?.external && o.timed) {
      const title = cx.label(e);
      const body = formKey(e) === 'session' ? `${o.minutes || 60} min starting at ${fmtClock(o.start)}` : (lead ? `In ${human(lead)} (${fmtClock(o.start)})` : `Now (${fmtClock(o.start)})`) + (o.location ? ` · ${o.location}` : '');
      add(addMin(o.start, -lead), title, body, `i-${o.occId}`);
    } else if (lead != null && !o.timed) add(`${o.start}T09:00`, cx.label(e), 'Today', `i-${o.occId}`);
    if (o.timed) travel(e, o.start, o.location);
    prep(e, o.start, o.recurring ? o.key : null);
  }

  // Tasks and things with a date.
  for (const e of all.entries) {
    if (e.type === 'event' || e.type === 'log' || !e.date || e.rrule || isDone(e, forms)) continue;
    const d = e.data || {}, f = forms[formKey(e)] || {};
    const timed = isTimed(e.date);
    if (cx.L.out(e.id, 'before').length) continue; // covered by the target's prep reminder
    if (repeatsAfter(e)) {
      // Repeats after done: remind on the due day, and again each day after until it's done.
      const at = isTimed(e.date) ? e.date.slice(11, 16) : '09:00';
      for (let day = from.slice(0, 10); day <= to.slice(0, 10); day = addDay(day, 1)) if (day >= e.date.slice(0, 10)) add(`${day}T${at}`, cx.label(e), day === e.date.slice(0, 10) ? 'Today' : `Due since ${e.date.slice(5, 10).replace('-', '/')}`, `r-${e.id}-${day}`);
      continue;
    }
    if (formKey(e) === 'friend') {
      const ago = d.last ? Math.round((Date.parse(e.date.slice(0, 10)) - Date.parse(d.last)) / 864e5) : null;
      const title = `${d.action || 'Check in with'} ${e.title}`;
      for (let day = from.slice(0, 10); day <= to.slice(0, 10); day = addDay(day, 1)) {
        if (day < e.date.slice(0, 10)) continue;
        add(`${day}T${d.time || '18:00'}`, title, d.every === 'day' ? 'Tap Checked in when you\'re done' : ago != null ? `Last talked ${ago} days ago` : 'See how they\'re doing', `f-${e.id}-${day}`, '/#/social');
      }
      continue;
    }
    if (formKey(e) === 'pantry') {
      if (e.status === 'in') add(`${addDay(e.date, -1)}T09:00`, cx.label(e), 'Use it by tomorrow', `p-${e.id}`, '/#/food/have');
      continue;
    }
    const lead = leadOf(e, f);
    const url = e.type === 'task' ? `/#/e/${e.id}` : '/#/';
    if (lead != null) {
      if (timed) add(addMin(e.date, -lead), cx.label(e), (lead ? `In ${human(lead)} (${fmtClock(e.date)})` : `Now (${fmtClock(e.date)})`) + (d.location ? ` · ${d.location}` : ''), `i-${e.id}`, url);
      else add(`${e.date}T09:00`, cx.label(e), formKey(e) === 'assignment' ? 'Due today' : 'Today', `i-${e.id}`, url);
      if (f.dayBefore) add(`${addDay(e.date, -1)}T09:00`, cx.label(e), 'Due tomorrow', `a-${e.id}`);
    }
    if (timed) travel(e, e.date, d.location);
    prep(e, e.date);
  }

  // Thursday evening: nudge to make weekend plans if behind on hangouts.
  const goal = all.settings?.targets?.hangouts ?? 2;
  const friends = all.entries.filter((i) => i.form === 'friend');
  if (goal && friends.length) {
    for (let day = from.slice(0, 10); day <= to.slice(0, 10); day = addDay(day, 1)) {
      if (dowOf(day) !== 'TH') continue;
      const ws = addDay(day, -3);
      const n = friends.reduce((k, f) => k + (f.data?.log || []).filter((l) => l.t === 'hangout' && l.d >= ws).length, 0);
      if (n < goal) add(`${day}T18:30`, 'Make weekend plans', `${n} of ${goal} hangouts so far this week. Text someone.`, `hang-${day}`, '/#/social');
    }
  }
  return out;
}
