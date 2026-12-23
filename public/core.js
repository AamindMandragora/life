// Life core: pure helpers shared by the Worker (src/) and the app (public/).
// No DOM, no fetch. Times are floating local strings: 'YYYY-MM-DD' (all day) or 'YYYY-MM-DDTHH:MM'.

// ---------- the three primitives ----------
// task:  something that can be done.   needs title, due
// event: something that happens.       needs title, start, end
// info:  something that just exists.   needs title, body
export const KINDS = ['task', 'event', 'info'];
export const REQUIRED = { task: ['title', 'due'], event: ['title', 'start', 'end'], info: ['title', 'body'] };

// Relations: from -> to. Tasks hang on events (before / during / after), need other tasks (requires),
// and anything can be done with or for an info (cook *with* a recipe, homework *for* a class).
export const REL = {
  before: { label: 'Before', from: 'task', to: 'event', reads: 'to finish before', inverse: 'Prep' },
  during: { label: 'During', from: 'task', to: 'event', reads: 'scheduled during', inverse: 'Scheduled here' },
  after: { label: 'After', from: 'task', to: 'event', reads: 'to do after', inverse: 'Follow-ups' },
  requires: { label: 'Requires', from: 'task', to: 'task', reads: 'requires', inverse: 'Blocks' },
  with: { label: 'Uses', from: 'any', to: 'info', reads: 'uses', inverse: 'Used by' },
  for: { label: 'For', from: 'any', to: 'info', reads: 'for', inverse: 'Done for this' },
};
export const REL_TYPES = Object.keys(REL);

// ---------- floating-time helpers ----------
export const pad = (n) => String(n).padStart(2, '0');
export const isTimed = (d) => !!d && d.length > 10;
export const ymdOf = (d) => (d ? d.slice(0, 10) : null);
export function addMin(local, m) {
  const t = new Date((isTimed(local) ? local.slice(0, 16) : local.slice(0, 10) + 'T00:00') + ':00Z');
  t.setUTCMinutes(t.getUTCMinutes() + m);
  return t.toISOString().slice(0, 16);
}
export const addDay = (d, n) => (isTimed(d) ? addMin(d, n * 1440) : addMin(d.slice(0, 10) + 'T00:00', n * 1440).slice(0, 10));
export const dayDiff = (a, b) => Math.round((Date.parse(b.slice(0, 10) + 'T00:00:00Z') - Date.parse(a.slice(0, 10) + 'T00:00:00Z')) / 864e5);
export function minutesBetween(a, b) {
  const f = (x) => (isTimed(x) ? x.slice(0, 16) : x.slice(0, 10) + 'T00:00');
  return Math.round((Date.parse(f(b) + ':00Z') - Date.parse(f(a) + ':00Z')) / 60000);
}
export const DOW = ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA'];
export const dowOf = (ymd) => DOW[new Date(ymd.slice(0, 10) + 'T12:00:00Z').getUTCDay()];
// Weeks start on Sunday (wsd 0) or Monday (wsd 1).
export const weekStartOf = (ymd, wsd = 0) => addDay(ymd.slice(0, 10), -((new Date(ymd.slice(0, 10) + 'T12:00:00Z').getUTCDay() - wsd + 7) % 7));
export function utcToLocal(ms, tz) {
  const p = Object.fromEntries(
    new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' })
      .formatToParts(new Date(ms)).map((x) => [x.type, x.value])
  );
  return `${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}`;
}
export const DATE_RE = /^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2})?$/;
export const OCC_RE = /^\d{4}-\d{2}-\d{2}$/;

// ---------- tags: slash paths. The first segment is a page; deeper segments are sections. ----------
export function normTag(t) {
  return String(t || '').trim().replace(/^#/, '').replace(/\s*\/\s*/g, '/').replace(/^\/+|\/+$/g, '').replace(/\s+/g, ' ');
}
export const tagTop = (t) => t.split('/')[0];
export const tagLeaf = (t) => t.split('/').at(-1);
export const hasTag = (x, path) => (x.tags || []).some((t) => t === path || t.startsWith(path + '/'));
// Archived pages (tag config {archived: true}) keep their items but drop out of the everyday screens.
// The archived tag covering this one: itself or a parent page.
export const archivedBy = (tags, path) => { const p = String(path || '').split('/'); for (let i = 1; i <= p.length; i++) { const t = p.slice(0, i).join('/'); if (tags?.[t]?.archived) return t; } return null; };
// Items not on an archived page. Asking for an archived tag itself (tag, or a comma list) still shows its items.
export function liveItems(items, tags, tag = null) {
  const arch = Object.keys(tags || {}).filter((t) => tags[t]?.archived);
  if (!arch.length) return items;
  const asked = (Array.isArray(tag) ? tag : String(tag || '').split(',')).map(normTag).filter((t) => t && archivedBy(tags, t));
  return items.filter((x) => !arch.some((t) => hasTag(x, t)) || asked.some((t) => hasTag(x, t)));
}

// ---------- recurrence (RFC 5545 subset: FREQ, INTERVAL, BYDAY, BYMONTHDAY, UNTIL, COUNT) ----------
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
  const want = DOW.indexOf(code);
  const days = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const hits = [];
  for (let d = 1; d <= days; d++) if (new Date(Date.UTC(y, m - 1, d)).getUTCDay() === want) hits.push(d);
  const d = n < 0 ? hits[hits.length + n] : hits[n - 1];
  return d ? `${y}-${pad(m)}-${pad(d)}` : null;
};
// Original starts of a rule whose day falls within [fromYmd, toYmd].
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
    // Jump close to the window instead of walking from DTSTART every time.
    let k = 0;
    if (!r.count && fromYmd > d0) k = Math.max(0, Math.floor(dayDiff(d0, fromYmd) / r.interval) - 1) * r.interval;
    for (; guard++ < cap; k += r.interval) if (!emit(addDay(d0, k))) break;
  } else if (r.freq === 'WEEKLY') {
    const days = (r.byday?.length ? r.byday : [dowOf(d0)]).map((c) => c.slice(-2));
    const offs = days.map((c) => (DOW.indexOf(c) + 6) % 7).sort((a, b) => a - b);
    const ws = weekStartOf(d0, 1);
    let w = 0;
    if (!r.count && fromYmd > d0) w = Math.max(0, Math.floor(dayDiff(ws, fromYmd) / 7 / r.interval) - 1) * r.interval;
    outer: for (; guard++ < cap; w += r.interval) {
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
  let s = r.freq === 'DAILY' ? (r.interval > 1 ? `Every ${r.interval} days` : 'Every day')
    : r.freq === 'WEEKLY' ? `${r.interval === 2 ? 'Every other week' : r.interval > 2 ? `Every ${r.interval} weeks` : 'Every week'}${r.byday ? ' on ' + r.byday.map((d) => names[d.slice(-2)]).join(', ') : ''}`
    : r.freq === 'MONTHLY' ? (r.interval > 1 ? `Every ${r.interval} months` : 'Every month') : 'Every year';
  if (r.until) s += ` until ${r.until.slice(0, 10)}`;
  if (r.count) s += `, ${r.count} times`;
  return s;
}

// ---------- items ----------
// The date an item sits on: event start, task due, nothing for info.
export const anchor = (x) => (x.kind === 'event' ? x.start : x.kind === 'task' ? x.due : null);
export const isDone = (x) => !!x.done_at;
// Length of an event in minutes (all-day: whole days, end inclusive).
export function lengthOf(x) {
  if (x.kind !== 'event' || !x.start || !x.end) return 0;
  if (!isTimed(x.start)) return (dayDiff(x.start, x.end) + 1) * 1440;
  return Math.max(0, minutesBetween(x.start, x.end));
}

// Every occurrence that lands in [fromYmd, toYmd]: events by their span, tasks on their due day.
// Returns [{x, key, start, end, done, recurring, ref, allDay}] where ref is 'id' or 'id@YYYY-MM-DD'.
export function occurrences(items, fromYmd, toYmd) {
  const out = [];
  for (const x of items) {
    const a = anchor(x);
    if (!a) continue;
    const len = lengthOf(x);
    if (!x.rrule) {
      const d = a.slice(0, 10);
      const endDay = lastDayOf(x.kind, a, len);
      if (endDay < fromYmd || d > toYmd) continue;
      out.push(occ(x, null, a, len, !!x.done_at, {}));
      continue;
    }
    const map = x.occ || {};
    const seen = new Set();
    for (const st of expandRule(x.rrule, a, addDay(fromYmd, -7), addDay(toYmd, 7))) {
      const key = st.slice(0, 10);
      seen.add(key);
      const ov = map[key] || {};
      if (ov.skip) continue;
      const start = ov.start || st;
      const span = ov.end ? Math.max(0, minutesBetween(start, ov.end)) : len;
      if (lastDayOf(x.kind, start, span) < fromYmd || start.slice(0, 10) > toYmd) continue;
      out.push(occ(x, key, start, span, !!ov.done_at, ov));
    }
    for (const [key, ov] of Object.entries(map)) {
      if (seen.has(key) || ov.skip || !ov.start) continue;
      const day = ov.start.slice(0, 10);
      if (day >= fromYmd && day <= toYmd) out.push(occ(x, key, ov.start, ov.end ? minutesBetween(ov.start, ov.end) : len, !!ov.done_at, ov));
    }
  }
  return out.sort((a, b) => a.start.localeCompare(b.start));
}
function lastDayOf(kind, start, len) {
  if (kind !== 'event' || len <= 0) return start.slice(0, 10);
  if (!isTimed(start)) return addDay(start, Math.max(0, Math.round(len / 1440) - 1));
  return addMin(start, len - 1).slice(0, 10);
}
function occ(x, key, start, len, done, ov) {
  let end = null;
  if (x.kind === 'event') end = isTimed(start) ? ov.end || addMin(start, len) : addDay(start, Math.max(0, Math.round(len / 1440) - 1));
  return { x, key, start, end, done, recurring: !!key, moved: !!ov.start, ref: key ? `${x.id}@${key}` : x.id, allDay: !isTimed(start) };
}
// "id@YYYY-MM-DD" -> {id, occ}
export function splitRef(ref, occ = null) {
  const m = String(ref || '').match(/^(.+)@(\d{4}-\d{2}-\d{2})$/);
  return m ? { id: m[1], occ: m[2] } : { id: ref, occ: occ && OCC_RE.test(occ) ? occ : null };
}

// Relations indexed both ways. in(id, type, occ): links to the whole item, plus those to that one occurrence.
export function relIndex(rels) {
  const from = new Map(), to = new Map();
  for (const r of rels) {
    (from.get(r.from_id) || from.set(r.from_id, []).get(r.from_id)).push(r);
    (to.get(r.to_id) || to.set(r.to_id, []).get(r.to_id)).push(r);
  }
  return {
    out: (id, type) => (from.get(id) || []).filter((r) => !type || r.type === type),
    in: (id, type, occ) => (to.get(id) || []).filter((r) => (!type || r.type === type) && (occ === undefined || !r.to_occ || r.to_occ === occ)),
  };
}

// ---------- filters (shared by views, the API and MCP) ----------
// f: {kind: 'task,event', tag, not_tag, q, from, to, open, done, due: 'overdue', has: 'field', where: {field: value}}
export function matches(x, f = {}, today = null) {
  const list = (v) => (Array.isArray(v) ? v : String(v).split(',')).map((s) => String(s).trim()).filter(Boolean);
  if (f.kind && !list(f.kind).includes(x.kind)) return false;
  if (f.tag) {
    const ts = list(f.tag).map(normTag);
    if (ts.length && !ts.some((t) => (t === '-' ? !(x.tags || []).length : hasTag(x, t)))) return false;
  }
  if (f.not_tag && list(f.not_tag).map(normTag).some((t) => hasTag(x, t))) return false;
  if (f.q) {
    const hay = `${x.title} ${x.body || ''} ${Object.values(x.fields || {}).join(' ')} ${(x.tags || []).join(' ')}`.toLowerCase();
    if (!String(f.q).toLowerCase().split(/\s+/).filter(Boolean).every((w) => hay.includes(w))) return false;
  }
  const truthy = (v) => v === true || v === 1 || v === '1' || v === 'true';
  if (truthy(f.open) && (x.kind === 'info' || (isDone(x) && !x.rrule))) return false;
  if (truthy(f.done) && !isDone(x)) return false;
  const a = anchor(x);
  if (f.from && !x.rrule && (!a || ymdOf(x.kind === 'event' ? x.end || a : a) < f.from)) return false;
  if (f.to && (!a || ymdOf(a) > f.to)) return false;
  if (f.due === 'overdue' && !(x.kind === 'task' && !isDone(x) && !x.rrule && a && today && ymdOf(a) < today)) return false;
  if (f.has) for (const k of list(f.has)) if (x.fields?.[k] == null || x.fields[k] === '') return false;
  if (f.where) for (const [k, v] of Object.entries(f.where)) if (String(x.fields?.[k] ?? '') !== String(v)) return false;
  return true;
}

// Sort key for views.
export function sortValue(x, key) {
  if (key === 'title') return x.title.toLowerCase();
  if (key === 'date') return anchor(x) || '9999';
  if (key === 'kind') return x.kind;
  if (key === 'created') return x.created_at;
  if (key === 'updated') return x.updated_at;
  if (key === 'tags') return (x.tags || []).join(',');
  if (key === 'done') return x.done_at || '';
  const v = x.fields?.[key];
  return v == null || v === '' ? '~~~~' : typeof v === 'number' ? String(v).padStart(12, '0') : String(v).toLowerCase();
}
