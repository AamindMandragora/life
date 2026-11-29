// Life core model, shared by the Worker (src/) and the PWA (public/app.js).
// Pure functions only: no DOM, no fetch, no local-timezone Date math (times are floating local strings).

// ---------- floating-time helpers ('YYYY-MM-DD' and 'YYYY-MM-DDTHH:MM') ----------
export const pad = (n) => String(n).padStart(2, '0');
export function addMin(local, m) {
  const t = new Date(local.slice(0, 16) + ':00Z');
  t.setUTCMinutes(t.getUTCMinutes() + m);
  return t.toISOString().slice(0, 16);
}
export const addDay = (ymd, n) => addMin(ymd.slice(0, 10) + 'T00:00', n * 1440).slice(0, 10);
export const dayDiff = (a, b) => Math.round((Date.parse(b.slice(0, 10) + 'T00:00:00Z') - Date.parse(a.slice(0, 10) + 'T00:00:00Z')) / 864e5);
export const DOW = ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA'];
export const dowOf = (ymd) => DOW[new Date(ymd.slice(0, 10) + 'T12:00:00Z').getUTCDay()];
export const weekStartOf = (ymd) => addDay(ymd, -((new Date(ymd.slice(0, 10) + 'T12:00:00Z').getUTCDay() + 6) % 7));
export const isTimed = (d) => !!d && d.length > 10;
export function minutesBetween(a, b) {
  return Math.round((Date.parse(b.slice(0, 16) + ':00Z') - Date.parse(a.slice(0, 16) + ':00Z')) / 60000);
}
export function utcToLocal(ms, tz) {
  const p = Object.fromEntries(
    new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' })
      .formatToParts(new Date(ms)).map((x) => [x.type, x.value])
  );
  return `${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}`;
}

// ---------- forms: named field presets on top of the four primitive types ----------
// Field: [key, label, type, options]. Keys 'location' etc. live in data; 'minutes' maps to the minutes column.
const LOC = ['location', 'Where', 'loc'];
const LEN = ['minutes', 'Length (min)', 'number'];
export const FORMS = {
  // plain primitives
  task: { type: 'task', label: 'Task', statuses: ['todo', 'done'], done: ['done'], dateLabel: 'Due', check: true, remind: 0, sessions: true, prep: true, fields: [LOC, LEN] },
  event: { type: 'event', label: 'Event', statuses: ['upcoming', 'done'], done: ['done'], dateLabel: 'When', check: true, remind: 60, defaultMinutes: 90, prep: true, recur: true, fields: [LOC, LEN] },
  thing: { type: 'thing', label: 'Thing', title: 'Name', fields: [['link', 'Link', 'url']] },
  log: { type: 'log', label: 'Log', fields: [] },

  // tasks
  assignment: { type: 'task', label: 'Assignment', tags: ['school'], statuses: ['todo', 'doing', 'done'], done: ['done'], dateLabel: 'Due', check: true, remind: 180, dayBefore: true, sessions: true, prep: true, parent: 'course', fields: [LOC, ['link', 'Link', 'url'], LEN] },
  application: { type: 'task', label: 'Application', title: 'Company', tags: ['jobs'], statuses: ['wishlist', 'applied', 'oa', 'interview', 'offer', 'rejected', 'ghosted'], done: ['offer', 'rejected', 'ghosted'], dateLabel: 'Next deadline', remind: 0, primary: ['role', 'link'], fields: [['role', 'Role'], ['link', 'Posting link', 'url'], ['applied', 'Applied on', 'date']] },
  shop: { type: 'task', label: 'To buy', title: 'Item', tags: ['food'], statuses: ['need', 'bought'], done: ['bought'], check: true, noDate: true, primary: ['store', 'qty'], fields: [['store', 'Store', 'place'], ['qty', 'Amount', 'qty'], ['priority', 'Priority', 'select', ['now', 'soon', 'later']], ['where', 'Keep in', 'select', ['fridge', 'freezer', 'pantry', 'gear']], ['shelf', 'Lasts (days)', 'number']] },

  // events
  interview: { type: 'event', label: 'OA / Interview', title: 'Company', tags: ['jobs'], statuses: ['upcoming', 'done'], done: ['done'], dateLabel: 'When', check: true, remind: 60, defaultMinutes: 60, sessions: true, prep: true, primary: ['type'], fields: [['type', 'Type', 'select', ['OA', 'Phone screen', 'Technical', 'Behavioral', 'Final round', 'Recruiter call']], LOC, LEN, ['link', 'Link', 'url'], ['prep', 'Prep plan', 'textarea']] },
  chat: { type: 'event', label: 'Coffee chat', title: 'With', tags: ['jobs'], statuses: ['upcoming', 'done'], done: ['done'], dateLabel: 'When', check: true, remind: 30, defaultMinutes: 30, prep: true, fields: [LOC, LEN, ['link', 'Link', 'url']] },
  class: { type: 'event', label: 'Class meeting', title: 'Class', tags: ['school'], statuses: null, dateLabel: 'Starts', defaultMinutes: 50, remind: null, recur: true, prep: true, parent: 'course', fields: [LOC, LEN] },
  gym: { type: 'event', label: 'Gym session', title: 'Gym', tags: ['gym'], statuses: null, dateLabel: 'Starts', defaultMinutes: 55, remind: null, recur: true, fields: [['location', 'Where', 'loc'], LEN] },
  session: { type: 'event', label: 'Work session', statuses: ['upcoming', 'done'], done: ['done'], dateLabel: 'When', check: true, remind: 5, defaultMinutes: 60, fields: [LEN, ['actual', 'Actual (min)', 'number']] },

  // things
  course: { type: 'thing', label: 'Course', title: 'Course', tags: ['school'], statuses: ['active', 'done'], done: ['done'], fields: [['link', 'Course site', 'url'], ['location', 'Room / building', 'loc']] },
  project: { type: 'thing', label: 'Project', title: 'Project', tags: ['projects'], statuses: ['idea', 'active', 'pr-open', 'merged', 'paused'], done: ['merged', 'paused'], dateLabel: 'Next milestone', remind: 0, sessions: true, primary: ['next'], fields: [['type', 'Type', 'select', ['project', 'oss', 'research']], ['link', 'Repo / PR link', 'url'], ['next', 'Next step']] },
  person: { type: 'thing', label: 'Person', title: 'Name', tags: ['jobs'], statuses: ['to-reach', 'messaged', 'scheduled', 'chatted', 'thanked'], done: ['thanked'], dateLabel: 'Next step / chat time', remind: 30, prep: true, primary: ['company', 'ask'], fields: [['company', 'Company'], ['role', 'Role'], LOC, ['how', 'How you found them'], ['link', 'LinkedIn / email'], ['ask', 'What you want to learn', 'textarea']] },
  startup: { type: 'thing', label: 'Startup to email', title: 'Startup', tags: ['jobs'], statuses: ['idea', 'drafted', 'sent', 'followed-up', 'replied', 'dead'], done: ['replied', 'dead'], dateLabel: 'Follow up on', remind: 0, primary: ['contact', 'hook'], fields: [['contact', 'Founder / contact'], ['email', 'Email'], ['link', 'Website', 'url'], ['hook', 'Why them (one specific line)', 'textarea']] },
  friend: { type: 'thing', label: 'Friend', title: 'Name', tags: ['social'], dateLabel: 'Next check-in', dateOnly: true, primary: ['every'], fields: [['every', 'Check in every', 'select', ['day', '3 days', 'week', '2 weeks', 'month']], ['action', 'Reminder says', 'select', ['Check in with', 'Call', 'Text']], ['time', 'Remind at', 'time'], ['contact', 'Phone / handle']] },
  goal: { type: 'thing', label: 'Goal', tags: ['goals'], statuses: ['active', 'done'], done: ['done'], dateLabel: 'By', dateOnly: true, primary: ['metric', 'target'], fields: [['metric', 'Track it by', 'select', ['manual', 'weight lost (lb)', 'gym days / week', 'hangouts / week', 'applications', 'new recipes / week', 'calories on target / week']], ['target', 'Target', 'number'], ['progress', 'Progress (manual goals)', 'number']] },
  pantry: { type: 'thing', label: 'Food on hand', title: 'Item', tags: ['food'], statuses: ['in', 'out'], done: ['out'], dateLabel: 'Use by', dateOnly: true, primary: ['qty', 'where'], fields: [['qty', 'Amount', 'qty'], ['where', 'Where', 'select', ['fridge', 'freezer', 'pantry']]] },
  meal: { type: 'thing', label: 'Recipe', title: 'Recipe', tags: ['food'], primary: ['ingredients', 'steps'], fields: [['cuisine', 'Cuisine', 'select', ['indian', 'mexican', 'italian', 'american', 'asian']], ['ingredients', 'Ingredients (comma separated, add "?" for optional)', 'list'], ['minutes', 'Time (min)', 'number'], ['servings', 'Servings', 'number'], ['kcal', 'kcal per serving', 'number'], ['protein', 'Protein g per serving', 'number'], ['carbs', 'Carbs g per serving', 'number'], ['fat', 'Fat g per serving', 'number'], ['steps', 'Steps (one per line)', 'textarea'], ['source_url', 'Recipe link', 'url']] },
  place: { type: 'thing', label: 'Place', title: 'Name', tags: ['places'], fields: [['address', 'Address'], ['walk', 'Walk (min)', 'number'], ['bus', 'Bus (min)', 'number']] },
  plan: { type: 'thing', label: 'Gym plan', title: 'Plan', tags: ['gym'], fields: [] },
  template: { type: 'thing', label: 'Template', title: 'Name', fields: [] },

  // logs
  food: { type: 'log', label: 'Food', title: 'What you ate', tags: ['food'], dateLabel: 'When', primary: ['kcal', 'protein', 'carbs', 'fat'], fields: [['kcal', 'kcal', 'number'], ['protein', 'Protein (g)', 'number'], ['carbs', 'Carbs (g)', 'number'], ['fat', 'Fat (g)', 'number'], ['servings', 'Servings', 'number']] },
  lift: { type: 'log', label: 'Workout', tags: ['gym'], fields: [] },
  weigh: { type: 'log', label: 'Weigh-in', tags: ['gym'], fields: [['lbs', 'Weight (lb)', 'number']] },
};
export const TYPES = ['task', 'event', 'thing', 'log'];
export const formKey = (e) => e.form || e.type;
export const formOf = (e, forms = FORMS) => forms[formKey(e)] || forms[e.type] || FORMS.thing;
export const mergeForms = (custom) => ({ ...FORMS, ...(custom || {}) });

const DONE_ANY = new Set(['done', 'rejected', 'ghosted', 'dead', 'thanked', 'merged', 'out', 'bought', 'offer', 'paused', 'replied']);
export function isDone(e, forms = FORMS) {
  if (!e.status) return false;
  const f = forms[formKey(e)];
  return f?.done ? f.done.includes(e.status) : DONE_ANY.has(e.status);
}
export const firstStatus = (form, forms = FORMS) => forms[form]?.statuses?.[0] ?? null;
export const doneStatus = (form, forms = FORMS) => forms[form]?.done?.[0] ?? 'done';

// ---------- links ----------
// [label when this entry is the from side, label when it is the to side, group label on the target's page]
export const LINK_TYPES = {
  before: ['Before', 'Before this', 'Before this'],
  during: ['During', 'During this', 'During this'],
  after: ['After', 'After this', 'After this'],
  'part-of': ['Part of', 'Includes', 'Parts'],
  about: ['Related', 'Related', 'Related'],
  'session-of': ['Time for', 'Scheduled', 'Sessions'],
};
// The five choices the app offers when you link by hand.
export const LINK_PICK = [['before', 'Before'], ['during', 'During'], ['after', 'After'], ['part-of', 'Part of'], ['about', 'Related']];
export const OCC_RE = /^\d{4}-\d{2}-\d{2}$/;
// "id@YYYY-MM-DD" (an occurrence id, as get_day and the app use) -> {id, occ}
export function splitRef(ref, occ = null) {
  const m = String(ref || '').match(/^(.+)@(\d{4}-\d{2}-\d{2})$/);
  return m ? { id: m[1], occ: m[2] } : { id: ref, occ: occ && OCC_RE.test(occ) ? occ : null };
}
export function linkIndex(links) {
  const from = new Map(), to = new Map();
  for (const l of links) {
    (from.get(l.from_id) || from.set(l.from_id, []).get(l.from_id)).push(l);
    (to.get(l.to_id) || to.set(l.to_id, []).get(l.to_id)).push(l);
  }
  return {
    from, to,
    out: (id, type) => (from.get(id) || []).filter((l) => !type || l.type === type),
    in: (id, type) => (to.get(id) || []).filter((l) => !type || l.type === type),
    // Links that point at one occurrence (occ = 'YYYY-MM-DD') or, with occ null, at the entry as a whole.
    inOcc: (id, type, occ = null) => (to.get(id) || []).filter((l) => (!type || l.type === type) && (l.to_occ || null) === (occ || null)),
  };
}
// Original start of one occurrence after per-occurrence moves; null when it is skipped.
export function occStart(e, key) {
  if (!e?.date) return null;
  if (!e.rrule || !key) return e.date;
  const ov = e.data?.occ?.[key] || {};
  if (ov.skip) return null;
  return ov.start || key + e.date.slice(10);
}
// When "before" tasks are due: night before 8pm by default, 'morning' = 9am that day, a number = minutes before.
export function prepAt(date, lead = 'night') {
  if (lead === 'night') return `${addDay(date, -1)}T20:00`;
  if (lead === 'morning') return `${date.slice(0, 10)}T09:00`;
  const moment = isTimed(date) ? date.slice(0, 16) : `${date}T09:00`;
  return addMin(moment, -Number(lead) || 0);
}
// The due time of a prep task for something starting at `start`. If the lead time has already passed, it is due at the start.
export function prepDue(start, lead = 'night', nowLocal = null) {
  if (!start) return null;
  const at = prepAt(start, lead || 'night');
  if (nowLocal && at < nowLocal.slice(0, 16)) return isTimed(start) ? start.slice(0, 16) : start.slice(0, 10);
  return at;
}
// Recurring-task occurrences that a specific task stands in for (that task linked part-of the series at that occurrence).
export function coveredBy(L, e, key) {
  return e?.rrule ? L.inOcc(e.id, 'part-of', key) : [];
}

// ---------- tags ----------
export const DEFAULT_TAGS = {
  gym: { label: 'Gym', color: 'var(--gym)', icon: 'gym', tile: true, order: 1, widgets: ['gym'] },
  food: { label: 'Food', color: 'var(--food)', icon: 'food', tile: true, order: 2, widgets: ['food'] },
  jobs: { label: 'Jobs', color: 'var(--jobs)', icon: 'jobs', tile: true, order: 3, widgets: ['jobs'] },
  school: { label: 'School', color: 'var(--school)', icon: 'school', tile: true, order: 4, widgets: ['school'] },
  projects: { label: 'Projects', color: 'var(--projects)', icon: 'code', tile: true, order: 5, widgets: ['projects'] },
  social: { label: 'Social', color: 'var(--social)', icon: 'social', tile: true, order: 6, widgets: ['social'] },
  goals: { label: 'Goals', color: 'var(--ink-2)', icon: 'goals', tile: true, order: 7, widgets: ['goals'] },
  places: { label: 'Places', color: 'var(--ink-2)', icon: 'places', tile: false, order: 8, widgets: ['places'] },
};
export const tagTop = (t) => t.split('/')[0];
export const tagLeaf = (t) => t.split('/').at(-1);
export const hasTag = (e, path) => (e.tags || []).some((t) => t === path || t.startsWith(path + '/'));
export function normTag(t) {
  return String(t || '').trim().replace(/^#/, '').replace(/\s*\/\s*/g, '/').replace(/^\/+|\/+$/g, '').replace(/\s+/g, ' ');
}

// ---------- recurrence (RFC 5545 subset) ----------
export function parseRule(s) {
  if (!s) return null;
  const r = {};
  for (const part of String(s).replace(/^RRULE:/i, '').split(';')) {
    const [k, v] = part.split('=');
    if (k && v) r[k.toUpperCase()] = v.toUpperCase();
  }
  if (!r.FREQ) return null;
  return {
    freq: r.FREQ, interval: Math.max(1, Number(r.INTERVAL) || 1), count: r.COUNT ? Number(r.COUNT) : null,
    until: r.UNTIL ? untilLocal(r.UNTIL) : null,
    byday: r.BYDAY ? r.BYDAY.split(',').filter(Boolean) : null,
    bymonthday: r.BYMONTHDAY ? r.BYMONTHDAY.split(',').map(Number) : null,
  };
}
function untilLocal(u) {
  const m = u.match(/^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2}))?/);
  if (!m) return null;
  return m[4] ? `${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}` : `${m[1]}-${m[2]}-${m[3]}T23:59`;
}
export function ruleString(r) {
  const parts = [`FREQ=${r.freq}`];
  if (r.interval > 1) parts.push(`INTERVAL=${r.interval}`);
  if (r.byday?.length) parts.push(`BYDAY=${r.byday.join(',')}`);
  if (r.bymonthday?.length) parts.push(`BYMONTHDAY=${r.bymonthday.join(',')}`);
  if (r.until) parts.push(`UNTIL=${r.until.slice(0, 10).replace(/-/g, '')}`);
  if (r.count) parts.push(`COUNT=${r.count}`);
  return parts.join(';');
}
const nthWeekday = (y, m, code, n) => {
  // n-th (1..5, or -1 last) weekday `code` of month m (1-12), or null.
  const want = DOW.indexOf(code);
  const days = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const hits = [];
  for (let d = 1; d <= days; d++) if (new Date(Date.UTC(y, m - 1, d)).getUTCDay() === want) hits.push(d);
  const d = n < 0 ? hits[hits.length + n] : hits[n - 1];
  return d ? `${y}-${pad(m)}-${pad(d)}` : null;
};
// Original start times ('YYYY-MM-DDTHH:MM') of a recurring event whose start date is within [fromYmd, toYmd].
export function expandRule(rule, dtstart, fromYmd, toYmd, cap = 3000) {
  const r = typeof rule === 'string' ? parseRule(rule) : rule;
  const time = isTimed(dtstart) ? dtstart.slice(10, 16) : '';
  const d0 = dtstart.slice(0, 10);
  if (!r) return d0 >= fromYmd && d0 <= toYmd ? [dtstart] : [];
  const out = [];
  let n = 0;
  const emit = (ymd) => {
    if (ymd < d0) return true;
    const st = ymd + time;
    if (r.until && (time ? st : ymd + 'T00:00') > r.until) return false;
    if (r.count && n >= r.count) return false;
    n++;
    if (ymd > toYmd) return false;
    if (ymd >= fromYmd) out.push(st);
    return true;
  };
  const [y0, m0, dd0] = d0.split('-').map(Number);
  let guard = 0;
  if (r.freq === 'DAILY') {
    for (let k = 0; guard++ < cap; k += r.interval) if (!emit(addDay(d0, k))) break;
  } else if (r.freq === 'WEEKLY') {
    const days = (r.byday?.length ? r.byday : [dowOf(d0)]).map((c) => c.slice(-2));
    const offs = days.map((c) => (DOW.indexOf(c) + 6) % 7).sort((a, b) => a - b);
    const ws = weekStartOf(d0);
    outer: for (let w = 0; guard++ < cap; w += r.interval) {
      for (const o of offs) if (!emit(addDay(ws, w * 7 + o))) break outer;
    }
  } else if (r.freq === 'MONTHLY') {
    outer: for (let k = 0; guard++ < cap; k += r.interval) {
      const mi = m0 - 1 + k, y = y0 + Math.floor(mi / 12), m = (mi % 12) + 1;
      const days = new Date(Date.UTC(y, m, 0)).getUTCDate();
      let dates = [];
      if (r.byday?.length) {
        for (const c of r.byday) { const mm = c.match(/^([+-]?\d)?([A-Z]{2})$/); if (mm) { if (mm[1]) dates.push(nthWeekday(y, m, mm[2], Number(mm[1]))); else for (let i = 1; i <= 5; i++) dates.push(nthWeekday(y, m, mm[2], i)); } }
      } else for (const md of r.bymonthday?.length ? r.bymonthday : [dd0]) if (md <= days) dates.push(`${y}-${pad(m)}-${pad(md)}`);
      dates = dates.filter(Boolean).sort();
      for (const d of dates) if (!emit(d)) break outer;
      if (`${y}-${pad(m)}` > toYmd.slice(0, 7) && !r.count) break;
    }
  } else if (r.freq === 'YEARLY') {
    for (let k = 0; guard++ < cap; k += r.interval) {
      const y = y0 + k;
      if (new Date(Date.UTC(y, m0 - 1, dd0)).getUTCMonth() !== m0 - 1) continue;
      if (!emit(`${y}-${pad(m0)}-${pad(dd0)}`)) break;
    }
  }
  return out;
}
export function describeRule(rrule) {
  const r = parseRule(rrule);
  if (!r) return '';
  const names = { MO: 'Mon', TU: 'Tue', WE: 'Wed', TH: 'Thu', FR: 'Fri', SA: 'Sat', SU: 'Sun' };
  let s = r.freq === 'DAILY' ? (r.interval > 1 ? `Every ${r.interval} days` : 'Daily')
    : r.freq === 'WEEKLY' ? `${r.interval === 2 ? 'Every other week' : r.interval > 2 ? `Every ${r.interval} weeks` : 'Weekly'}${r.byday ? ' on ' + r.byday.map((d) => names[d.slice(-2)]).join(', ') : ''}`
    : r.freq === 'MONTHLY' ? (r.interval > 1 ? `Every ${r.interval} months` : 'Monthly') : 'Yearly';
  if (r.until) s += ` until ${r.until.slice(5, 10).replace('-', '/')}`;
  if (r.count) s += `, ${r.count} times`;
  return s;
}

// ---------- occurrences: every event (one-off or recurring) that lands in a date window ----------
// Returns [{e, key, start, end, minutes, done, recurring, location, notes, moved}] sorted by start.
export function occurrences(entries, fromYmd, toYmd, forms = FORMS) {
  const out = [];
  for (const e of entries) {
    if (!e.date || !(e.type === 'event' || (e.type === 'task' && e.rrule))) continue;
    const f = forms[formKey(e)] || FORMS.event;
    const baseMin = e.minutes ?? (e.type === 'task' ? 0 : f.defaultMinutes ?? 60);
    if (!e.rrule) {
      const d = e.date.slice(0, 10);
      const endDay = isTimed(e.date) ? addMin(e.date, baseMin).slice(0, 10) : d;
      if (endDay < fromYmd || d > toYmd) continue;
      out.push(occ(e, e.date.slice(0, 10), e.date, baseMin, isDone(e, forms), {}, false));
      continue;
    }
    const occMap = e.data?.occ || {};
    const seen = new Set();
    for (const st of expandRule(e.rrule, e.date, addDay(fromYmd, -7), addDay(toYmd, 7))) {
      const key = st.slice(0, 10);
      seen.add(key);
      const ov = occMap[key] || {};
      if (ov.skip) continue;
      const start = ov.start || st;
      const day = start.slice(0, 10);
      if (day < fromYmd || day > toYmd) continue;
      out.push(occ(e, key, start, ov.minutes ?? baseMin, !!ov.done, ov, true));
    }
    // Moved occurrences whose original date is far outside the window.
    for (const [key, ov] of Object.entries(occMap)) {
      if (seen.has(key) || ov.skip || !ov.start) continue;
      const day = ov.start.slice(0, 10);
      if (day >= fromYmd && day <= toYmd) out.push(occ(e, key, ov.start, ov.minutes ?? baseMin, !!ov.done, ov, true));
    }
  }
  return out.sort((a, b) => a.start.localeCompare(b.start));
}
function occ(e, key, start, minutes, done, ov, recurring) {
  const timed = isTimed(start);
  return {
    e, key, start, minutes, done, recurring, timed,
    end: timed ? addMin(start, minutes || 0) : start,
    location: ov.location ?? e.data?.location ?? null,
    notes: ov.notes ?? null,
    moved: !!ov.start,
    occId: recurring ? `${e.id}@${key}` : e.id,
  };
}

// ---------- repeating tasks ----------
// Fixed cadence: a task with an rrule (one occurrence per day, done per occurrence in data.occ).
// After done: data.repeat = {after: N}; completing it moves the due date N days past the completion day.
export const repeatsAfter = (e) => Number(e?.data?.repeat?.after) || 0;
export function nextAfterDone(e, todayYmd) {
  const n = repeatsAfter(e);
  const d = addDay(todayYmd, n);
  return isTimed(e.date) ? d + e.date.slice(10, 16) : d;
}

// ---------- saved views: a tag defined as a search ----------
// Query language: words match title/notes; type:task form:a,b tag:school -tag:x status:todo open done
// due:today|tomorrow|week|overdue|none|<7d|>3d   has:date   repeat
export function parseQuery(q) {
  const out = { words: [], conds: [] };
  for (const tok of String(q || '').match(/-?\w+:"[^"]*"|-?\w+:\S+|"[^"]*"|\S+/g) || []) {
    const neg = tok.startsWith('-');
    const t = neg ? tok.slice(1) : tok;
    const m = t.match(/^(\w+):(.*)$/);
    if (m) out.conds.push({ k: m[1].toLowerCase(), v: m[2].replace(/^"|"$/g, ''), neg });
    else if (/^(open|done|repeat)$/i.test(t)) out.conds.push({ k: t.toLowerCase(), v: '', neg });
    else out.words.push(t.replace(/^"|"$/g, '').toLowerCase());
  }
  return out;
}
export function matchQuery(q, e, { today, forms = FORMS } = {}) {
  const p = typeof q === 'string' ? parseQuery(q) : q;
  const hay = `${e.title} ${e.notes || ''}`.toLowerCase();
  if (!p.words.every((w) => hay.includes(w))) return false;
  for (const c of p.conds) {
    const vs = c.v.split(',').map((x) => x.trim()).filter(Boolean);
    let ok;
    switch (c.k) {
      case 'type': ok = vs.includes(e.type); break;
      case 'form': ok = vs.includes(formKey(e)); break;
      case 'tag': ok = vs.some((t) => hasTag(e, normTag(t))); break;
      case 'status': ok = vs.includes(e.status); break;
      case 'open': ok = !isDone(e, forms); break;
      case 'done': ok = isDone(e, forms); break;
      case 'repeat': ok = !!(e.rrule || repeatsAfter(e)); break;
      case 'has': ok = vs.every((k) => (k === 'date' ? !!e.date : k === 'notes' ? !!e.notes : e.data?.[k] != null)); break;
      case 'due': {
        const d = e.date?.slice(0, 10);
        const v = c.v.toLowerCase();
        const t = today || new Date().toISOString().slice(0, 10);
        const rel = v.match(/^([<>])(\d+)d$/);
        if (v === 'none') ok = !d;
        else if (!d) ok = false;
        else if (v === 'today') ok = d === t;
        else if (v === 'tomorrow') ok = d === addDay(t, 1);
        else if (v === 'week') ok = d >= weekStartOf(t) && d <= addDay(weekStartOf(t), 6);
        else if (v === 'overdue') ok = d < t && !isDone(e, forms);
        else if (rel) ok = rel[1] === '<' ? d >= t && d <= addDay(t, Number(rel[2])) : d > addDay(t, Number(rel[2]));
        else ok = d === v;
        break;
      }
      default: ok = e.data?.[c.k] != null && String(e.data[c.k]).toLowerCase() === c.v.toLowerCase();
    }
    if (ok === c.neg) return false;
  }
  return true;
}

// ---------- calorie targets ----------
export function calorieTargets(profile = {}, latestLbs = null) {
  const p = profile || {};
  const w = Number(latestLbs) || Number(p.weight);
  const inches = Number(p.ft || 0) * 12 + Number(p.inch || 0);
  const out = { kcal: Number(p.kcal_target) || null, protein: Number(p.protein_target) || null, tdee: null, pace: Number(p.pace || 2) };
  if (w && inches && p.age && p.sex) {
    const kg = w * 0.4536, cm = inches * 2.54;
    const bmr = 10 * kg + 6.25 * cm - 5 * Number(p.age) + (p.sex === 'male' ? 5 : -161);
    const tdee = bmr * 1.45;
    const floor = p.sex === 'male' ? 1500 : 1200;
    const auto = Math.max(floor, Math.round((tdee - out.pace * 500) / 50) * 50);
    out.tdee = Math.round(tdee / 50) * 50;
    out.kcal ||= auto;
    out.floored = !p.kcal_target && auto === floor;
    out.protein ||= Math.round(((Number(p.goal) || w - 30) * 0.8) / 5) * 5;
    out.weeks = Math.ceil(Math.max(0, w - (Number(p.goal) || w - 30)) / out.pace);
  }
  out.kcal ||= 2000;
  out.protein ||= 150;
  // Fat ~27% of calories; carbs fill the rest. Both overridable in the profile.
  out.fat = Number(p.fat_target) || Math.round((out.kcal * 0.27) / 9 / 5) * 5;
  out.carbs = Number(p.carbs_target) || Math.max(50, Math.round((out.kcal - out.protein * 4 - out.fat * 9) / 4 / 5) * 5);
  return out;
}
export function foodTotals(logs, ymd) {
  const day = logs.filter((l) => l.type === 'log' && l.form === 'food' && l.date && l.date.slice(0, 10) === ymd);
  const sum = (k) => Math.round(day.reduce((n, l) => n + (Number(l.data?.[k]) || 0), 0));
  return { kcal: sum('kcal'), protein: sum('protein'), carbs: sum('carbs'), fat: sum('fat'), items: day };
}

// ---------- reminder wording ----------
export function reminderLabel(e, ctx = {}) {
  const d = e.data || {};
  switch (formKey(e)) {
    case 'assignment': return `${ctx.course ? ctx.course + ': ' : ''}${e.title} due`;
    case 'interview': return `${d.type || 'Interview'}: ${e.title}`;
    case 'application': return `Application deadline: ${e.title}`;
    case 'startup': return `Follow up: ${e.title}`;
    case 'person': return e.status === 'scheduled' ? `Coffee chat: ${e.title}` : e.status === 'chatted' ? `Thank-you note: ${e.title}` : `Reach out: ${e.title}`;
    case 'chat': return `Coffee chat: ${e.title}`;
    case 'project': return `${e.title}${d.next ? ': ' + d.next : ''}`;
    case 'pantry': return `Use soon: ${e.title}`;
    case 'friend': return `${d.action || 'Check in with'} ${e.title}`;
    case 'session': return e.title || ctx.parent || 'Work session';
    default: return e.title;
  }
}
export const EVERY_DAYS = { day: 1, '3 days': 3, week: 7, '2 weeks': 14, month: 30 };

// ---------- next up: the one thing per area that most needs attention ----------
// How much a deadline matters, from its title (and size). 1 = normal.
// Exams > projects/MPs/demos/OAs/interviews > homework > readings/videos; long tasks (4h+) get +1.
export function importance(title = '', minutes = 0) {
  const t = String(title);
  let w = 1.5;
  if (/\b(final|exam|midterm|quiz|test)\b/i.test(t)) w = 4;
  else if (/\b(MP|project|demo|OA|HackerRank|interview|assessment)\b/i.test(t)) w = 3;
  else if (/\b(HW|homework|assignment|pset|problem set|GPS|lab)\b/i.test(t)) w = 2;
  else if (/\b(read|reading|video|videos|prelecture|lecture|watch)\b/i.test(t)) w = 1;
  if (Number(minutes) >= 240) w += 1;
  return w;
}
// cands: [{area, when: 'YYYY-MM-DD' | 'YYYY-MM-DDTHH:MM' | null, w, ...}]. Returns {area: best}.
// Score = days until `when`, minus 2 days per importance point above 1: a final 6 days out (w 4)
// ties with a reading due today. Overdue beats everything (most important first), undated comes
// last, and anything past `horizon` days is ignored. Ties go to the higher weight, then the earlier one.
export function rankNext(cands, nowLocal, horizon = 60) {
  const best = {};
  for (const c of cands) {
    let days = null, score;
    if (c.when) {
      const at = c.when.length > 10 ? c.when.slice(0, 16) : c.when + 'T23:59';
      days = minutesBetween(nowLocal, at) / 1440;
      if (days > horizon) continue;
      score = days < 0 ? -1000 - (c.w || 1) : days - 2 * ((c.w || 1) - 1);
    } else score = 1e6 - (c.w || 1);
    const x = { ...c, days, score };
    const b = best[c.area];
    if (!b || x.score < b.score || (x.score === b.score && ((x.w || 1) > (b.w || 1) || ((x.w || 1) === (b.w || 1) && (x.days ?? 1e9) < (b.days ?? 1e9))))) best[c.area] = x;
  }
  return best;
}
