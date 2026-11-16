// Computes when each reminder should fire, in local "floating" time ('YYYY-MM-DDTHH:MM').
// Used by the push cron (src/worker.js) and the ICS feed (src/feed.js).

export const DONE = new Set(['done', 'rejected', 'ghosted', 'dead', 'thanked', 'merged', 'out', 'bought', 'offer', 'paused']);
export const DEFAULT_LEAD = { jobevent: 60, event: 60, person: 30, assignment: 180, task: 0, app: 0, startup: 0, project: 0 };

export function addMin(local, m) {
  const t = new Date(local.slice(0, 16) + ':00Z');
  t.setUTCMinutes(t.getUTCMinutes() + m);
  return t.toISOString().slice(0, 16);
}
export const addDay = (ymd, n) => addMin(ymd.slice(0, 10) + 'T00:00', n * 1440).slice(0, 10);

export function label(it) {
  const d = it.data || {};
  switch (it.kind) {
    case 'assignment': return `${d.class ? d.class + ': ' : ''}${it.title} due`;
    case 'jobevent': return `${d.type || 'Interview'}: ${it.title}`;
    case 'app': return `Application deadline: ${it.title}`;
    case 'startup': return `Follow up: ${it.title}`;
    case 'person': return it.status === 'scheduled' ? `Coffee chat: ${it.title}` : it.status === 'chatted' ? `Thank-you note: ${it.title}` : `Reach out: ${it.title}`;
    case 'project': return `${it.title}${d.next ? ': ' + d.next : ''}`;
    case 'pantry': return `Use soon: ${it.title}`;
    case 'friend': return `${d.action || 'Check in with'} ${it.title}`;
    default: return it.title;
  }
}

// Tasks attached to an event's "before you go" list point at it with data.before.
export function linkIndex(items) {
  const idx = {};
  for (const t of items) if (t.kind === 'task' && t.data?.before) (idx[t.data.before] ||= []).push(t);
  return idx;
}

// The item's moment: its timed date, or 9am for an all-day date.
const momentOf = (it) => (it.date.length > 10 ? it.date.slice(0, 16) : `${it.date}T09:00`);

export function prepTodo(it, idx) {
  return (idx[it.id] || []).filter((t) => !DONE.has(t.status)).map((t) => t.title);
}
export function prepAt(it) {
  const pl = it.data?.prep_lead || 'night';
  if (pl === 'night') return `${addDay(it.date, -1)}T20:00`;
  if (pl === 'morning') return `${it.date.slice(0, 10)}T09:00`;
  return addMin(momentOf(it), -Number(pl));
}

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

// All reminders with fire time in (from, to].
export function computeReminders(items, settings, from, to) {
  const out = [];
  const add = (at, title, body, tag, url = '/#/') => {
    if (at > from && at <= to) out.push({ at, title, body, tag, url });
  };
  const idx = linkIndex(items);
  const placeOf = (n) => n && (settings.places || []).find((p) => p.name.toLowerCase() === String(n).toLowerCase().trim());
  for (const it of items) {
    const d = it.data || {};
    for (const s of d.sessions || []) {
      if (!s.done && s.start) add(addMin(s.start, -5), `Work session: ${it.title}`, `${s.minutes || 60} min starting at ${fmtClock(s.start)}`, `s-${s.id}`);
    }
    if (!it.date || DONE.has(it.status)) continue;
    const timed = it.date.length > 10;
    if (it.kind === 'task' && d.before) continue; // covered by the event's prep reminder

    if (it.kind === 'friend') {
      const ago = d.last ? Math.round((Date.parse(it.date) - Date.parse(d.last)) / 864e5) : null;
      const title = `${d.action || 'Check in with'} ${it.title}`;
      // Fires on the due day, and again each day after until it's marked done.
      for (let day = from.slice(0, 10); day <= to.slice(0, 10); day = addDay(day, 1)) {
        if (day < it.date.slice(0, 10)) continue;
        add(`${day}T${d.time || '18:00'}`, title, d.every === 'day' ? 'Tap Checked in when you\'re done' : ago != null ? `Last talked ${ago} days ago` : 'See how they\'re doing', `f-${it.id}-${day}`, '/#/social');
      }
      continue;
    }
    if (it.kind === 'pantry') {
      if (it.status === 'in') add(`${addDay(it.date, -1)}T09:00`, label(it), 'Use it by tomorrow', `p-${it.id}`, '/#/food/have');
    } else if (it.kind in DEFAULT_LEAD && d.remind !== 'none') {
      const lead = d.remind != null && d.remind !== '' ? Number(d.remind) : DEFAULT_LEAD[it.kind];
      if (timed) {
        add(addMin(it.date, -lead), label(it), (lead ? `In ${human(lead)} (${fmtClock(it.date)})` : `Now (${fmtClock(it.date)})`) + (d.location ? ` · ${d.location}` : ''), `i-${it.id}`);
      } else {
        add(`${it.date}T09:00`, label(it), it.kind === 'assignment' ? 'Due today' : 'Today', `i-${it.id}`);
      }
      if (it.kind === 'assignment') add(`${addDay(it.date, -1)}T09:00`, label(it), 'Due tomorrow', `a-${it.id}`);
    }
    const pl = timed && placeOf(d.location);
    if (pl?.travel) add(addMin(it.date, -Number(pl.travel)), `Leave now for ${it.title}`, `${pl.travel} min to ${pl.name}`, `go-${it.id}`);

    const todo = prepTodo(it, idx);
    if (todo.length) {
      add(prepAt(it), `Before ${it.title}`, `Still to do: ${todo.join(', ')}`, `prep-${it.id}`);
      if (timed) add(addMin(it.date, -75), `Leaving soon for ${it.title}?`, `Still not done: ${todo.join(', ')}`, `prep2-${it.id}`);
    }
  }

  // Thursday evening: nudge to make weekend plans if behind on hangouts.
  const goal = settings.targets?.hangouts ?? 2;
  const friends = items.filter((i) => i.kind === 'friend');
  if (goal && friends.length) {
    for (let day = from.slice(0, 10); day <= to.slice(0, 10); day = addDay(day, 1)) {
      if (new Date(day + 'T12:00:00Z').getUTCDay() !== 4) continue;
      const ws = addDay(day, -3);
      const n = friends.reduce((k, f) => k + (f.data?.log || []).filter((l) => l.t === 'hangout' && l.d >= ws).length, 0);
      if (n < goal) add(`${day}T18:30`, 'Make weekend plans', `${n} of ${goal} hangouts so far this week. Text someone.`, `hang-${day}`, '/#/social');
    }
  }

  const g = settings.gym;
  if (g?.start) {
    const codes = ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA'];
    for (let day = from.slice(0, 10); day <= addDay(to, 1); day = addDay(day, 1)) {
      const c = codes[new Date(day + 'T12:00:00Z').getUTCDay()];
      const ov = g.overrides?.[day];
      if (ov?.skip) continue;
      if (!ov?.time && (day < g.start || !(g.lift_days || []).includes(c))) continue;
      const gp = placeOf(ov?.place || (g.places && g.places[c]) || g.place);
      const lead = gp?.travel ? Number(gp.travel) : 30;
      const gt = ov?.time || (g.times && g.times[c]) || g.time || '07:00';
      add(addMin(`${day}T${gt}`, -lead), gp?.travel ? 'Leave for the gym' : 'Gym in 30 min', gp?.travel ? `${gp.travel} min to ${gp.name}` : 'Open Life for today\'s session', `gym-${day}`, '/#/gym');
    }
  }
  return out;
}

// Timezone helpers (the Worker runs in UTC; the user's tz is saved by the app).
export function utcToLocal(ms, tz) {
  const p = Object.fromEntries(
    new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' })
      .formatToParts(new Date(ms)).map((x) => [x.type, x.value])
  );
  return `${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}`;
}
