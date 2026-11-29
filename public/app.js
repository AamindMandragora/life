import ICAL from '/vendor/ical.min.js';
import { FORMS, DEFAULT_TAGS, LINK_TYPES, LINK_PICK, EVERY_DAYS, splitRef, occStart, prepDue, coveredBy, formKey, isDone, linkIndex, occurrences, expandRule, matchQuery, repeatsAfter, rankNext, importance, nextAfterDone, describeRule, parseRule, ruleString, calorieTargets, foodTotals, hasTag, tagTop, tagLeaf, normTag, isTimed } from '/model.js';
import { parseQuick } from '/quick.js';
import { Life } from '/sdk.js';
import { FOLLOWUP, SHELF, DEFAULT_GYM, DEFAULT_TARGETS, PLAYBOOK, REMIND, PREP_LEAD } from '/data.js';

// ---------- state ----------
const S = { items: [], links: [], tags: {}, forms: FORMS, settings: {}, events: [], eventErrors: [], tab: 'home', sub: null, ics: [], evRange: null, day: null, view: 'list', cat: 'all', calMonth: null, L: linkIndex([]) };
try { S.view = localStorage.getItem('life-view') || 'day'; } catch { S.view = 'day'; }
let TOKEN = null;
try { TOKEN = localStorage.getItem('life-token'); } catch {}
const hashTok = new URLSearchParams(location.hash.split('?')[1] || '').get('token');
if (hashTok) {
  TOKEN = hashTok;
  try { localStorage.setItem('life-token', TOKEN); } catch {}
  history.replaceState(null, '', '#/');
}

const $ = (s, el = document) => el.querySelector(s);
const view = $('#view');
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

// ---------- dates ----------
const pad = (n) => String(n).padStart(2, '0');
const localYmd = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const today = () => localYmd(new Date());
function addDays(ymd, n) {
  const d = new Date(ymd.slice(0, 10) + 'T12:00:00');
  d.setDate(d.getDate() + n);
  return localYmd(d);
}
const daysBetween = (a, b) => Math.round((new Date(b.slice(0, 10) + 'T12:00:00') - new Date(a.slice(0, 10) + 'T12:00:00')) / 864e5);
const DOW = ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA'];
const dowOf = (ymd) => DOW[new Date(ymd + 'T12:00:00').getDay()];
function weekStart(ymd) {
  const d = new Date(ymd + 'T12:00:00');
  d.setDate(d.getDate() - ((d.getDay() + 6) % 7));
  return localYmd(d);
}
function fmtTime(hhmm) {
  let [h, m] = hhmm.split(':').map(Number);
  const ap = h >= 12 ? 'pm' : 'am';
  h = h % 12 || 12;
  return m ? `${h}:${pad(m)}${ap}` : `${h}${ap}`;
}
function fmtDate(d) {
  if (!d) return '';
  const day = d.slice(0, 10);
  const n = daysBetween(today(), day);
  let s;
  if (n === 0) s = 'Today';
  else if (n === 1) s = 'Tomorrow';
  else if (n === -1) s = 'Yesterday';
  else if (n > 1 && n < 7) s = new Date(day + 'T12:00:00').toLocaleDateString(undefined, { weekday: 'short' });
  else s = new Date(day + 'T12:00:00').toLocaleDateString(undefined, { month: 'short', day: 'numeric', weekday: n < -6 || n > 60 ? undefined : 'short' });
  if (d.length > 10) s += ' ' + fmtTime(d.slice(11, 16));
  return s;
}
const localIso = (d) => `${localYmd(d)}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
function addMinutes(local, m) {
  const d = new Date(local.slice(0, 16));
  d.setMinutes(d.getMinutes() + m);
  return localIso(d);
}
const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);

// ---------- data helpers ----------
const fk = formKey;
const F = (e) => S.forms[fk(e)] || S.forms[e.type] || FORMS.thing;
const done = (e) => isDone(e, S.forms);
const byId = (id) => S.items.find((i) => i.id === id);
const of = (...forms) => S.items.filter((i) => forms.includes(fk(i)));
const sortDate = (a, b) => (a.date || '9999').localeCompare(b.date || '9999');
const reindex = () => { S.L = linkIndex(S.links); };
const outLinks = (id, type) => S.L.out(id, type);
const inLinks = (id, type) => S.L.in(id, type);
// Prep tasks of an entry as a whole, or of one occurrence (key) of a recurring event.
const prepTasks = (id, key = null) => S.L.inOcc(id, 'before', key).map((l) => byId(l.from_id)).filter(Boolean);
// Tasks a specific day's task stands in for: "DM Alan Turing" linked part-of "Send one LinkedIn DM" on the 18th.
const coverTasks = (e, key) => coveredBy(S.L, e, key).map((l) => byId(l.from_id)).filter(Boolean);
// The plain task a work session was scheduled for, when the session is that task's time block (same title).
const blockFor = (s) => { const p = fk(s) === 'session' ? parentOf(s, 'session-of') : null; return p && p.type === 'task' && p.title === s.title ? p : null; };
// When a prep task for `target` starting at `start` is due (shared rule with the server).
const prepFor = (target, start) => prepDue(start, target?.data?.prep_lead || 'night', localIso(new Date()));
const sessionsOf = (id) => inLinks(id, 'session-of').map((l) => byId(l.from_id)).filter(Boolean).sort(sortDate);
const parentOf = (e, type = 'part-of', form) => outLinks(e.id, type).map((l) => byId(l.to_id)).find((x) => x && (!form || fk(x) === form)) || null;
const childrenOf = (id, type = 'part-of') => inLinks(id, type).map((l) => byId(l.from_id)).filter(Boolean);
const beforeTarget = (e) => parentOf(e, 'before');
const notesOf = (e) => e.notes || '';
const checkinOf = (f) => inLinks(f.id, 'about').map((l) => byId(l.from_id)).find((x) => x && x.type === 'task' && repeatsAfter(x)) || null;
const EVERY_BY_DAYS = Object.fromEntries(Object.entries(EVERY_DAYS).map(([k, v]) => [v, k]));
const templates = () => of('template').sort((a, b) => a.title.localeCompare(b.title));
const repeatText = (e) => (e.rrule ? describeRule(e.rrule) : repeatsAfter(e) ? `Again ${repeatsAfter(e) === 1 ? 'a day' : repeatsAfter(e) + ' days'} after done` : '');
const minText = (m) => (m >= 60 ? `${Math.floor(m / 60)}h${m % 60 ? ' ' + (m % 60) + 'm' : ''}` : `${m}m`);
function sessTotals(id) {
  const ss = sessionsOf(id);
  const planned = ss.reduce((n, s) => n + (Number(s.minutes) || 0), 0);
  const actual = ss.reduce((n, s) => n + (Number(s.data.actual) || 0), 0);
  return ss.length ? { n: ss.length, planned, actual, done: ss.filter(done).length } : null;
}

// Areas = top-level tags with tile: true.
const tagCfg = (t) => ({ ...(DEFAULT_TAGS[t] || {}), ...(S.tags[t] || {}) });
function areaList() {
  const keys = new Set([...Object.keys(DEFAULT_TAGS), ...Object.keys(S.tags)].filter((t) => !t.includes('/')));
  return [...keys].map((k) => ({ key: k, ...tagCfg(k) })).filter((a) => a.tile).sort((a, b) => (a.order ?? 50) - (b.order ?? 50) || a.key.localeCompare(b.key));
}
const areaLabel = (t) => tagCfg(t).label || cap(tagLeaf(t));
const isView = (t) => !!tagCfg(t).query;
const viewItems = (path) => S.items.filter((x) => matchQuery(tagCfg(path).query, x, { today: today(), forms: S.forms }));
const BUILTIN = new Set(['gym', 'food', 'jobs', 'school', 'projects', 'social', 'goals', 'places', 'calendar']);
function areaOf(e, depth = 0) {
  if (!e) return 'other';
  for (const t of e.tags || []) { const top = tagTop(t); if (tagCfg(top).tile || top === 'places') return top; }
  if (depth < 3) {
    const via = parentOf(e, 'session-of') || beforeTarget(e) || parentOf(e, 'part-of');
    if (via) return areaOf(via, depth + 1);
  }
  return e.type === 'event' ? 'events' : 'other';
}
const colorOf = (area) => (area === 'events' ? 'var(--cal)' : area === 'other' ? 'var(--ink-2)' : tagCfg(area).color || 'var(--ink-2)');

// ---------- api ----------
async function api(path, opts = {}) {
  const r = await fetch('/api/' + path, {
    ...opts,
    headers: { ...(TOKEN ? { authorization: 'Bearer ' + TOKEN } : {}), 'x-life': '1', 'content-type': 'application/json', ...(opts.headers || {}) },
    body: opts.body && typeof opts.body !== 'string' ? JSON.stringify(opts.body) : opts.body,
  });
  if (r.status === 401) { showLogin(); throw new Error('unauthorized'); }
  if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || r.statusText);
  return r.headers.get('content-type')?.includes('json') ? r.json() : r.text();
}
async function create(e) {
  const made = await api('entries', { method: 'POST', body: e });
  const { links = [], ...entry } = made;
  S.items.push(entry);
  S.links.push(...links);
  reindex();
  return entry;
}
const absorb = (xs) => { for (const r of xs || []) { const i = S.items.findIndex((x) => x.id === r.id); if (i >= 0) S.items[i] = r; } };
async function patch(id, p) {
  const { related, ...n } = await api('entries/' + id, { method: 'PATCH', body: p });
  S.items[S.items.findIndex((i) => i.id === id)] = n;
  absorb(related); // prep tasks that followed a move
  if (p.links?.length) { S.links = await api('links'); reindex(); }
  return n;
}
async function remove(id, cascade = '') {
  const r = await api('entries/' + id + (cascade ? '?cascade=' + cascade : ''), { method: 'DELETE' });
  const gone = new Set(r.deleted || [id]);
  S.items = S.items.filter((i) => !gone.has(i.id));
  S.links = S.links.filter((l) => !gone.has(l.from_id) && !gone.has(l.to_id));
  reindex();
}
async function link(from, to, type, offset_min = null, to_occ = null) {
  const { related, ...l } = await api('links', { method: 'POST', body: { from, to, type, offset_min, to_occ } });
  absorb(related);
  if (S.links.some((x) => x.id === l.id)) return l;
  S.links.push(l);
  reindex();
  return l;
}
async function unlink(id) {
  await api('links/' + id, { method: 'DELETE' });
  S.links = S.links.filter((l) => l.id !== id);
  reindex();
}
async function saveSetting(key, value) {
  await api('settings/' + key, { method: 'PUT', body: value });
  S.settings[key] = value;
}
async function saveTag(path, cfg) {
  await api('tags/' + path.split('/').map(encodeURIComponent).join('/'), { method: 'PUT', body: cfg });
  S.tags[path] = cfg;
}
async function setOcc(e, key, val) {
  return patch(e.id, { occ: { [key]: val } });
}

function toast(msg, action) {
  const t = $('#toast');
  t.innerHTML = esc(msg) + (action ? ` <button type="button" class="toast-a">${esc(action.label)}</button>` : '');
  if (action) t.querySelector('button').onclick = () => { t.hidden = true; action.fn(); };
  t.hidden = false;
  clearTimeout(toast.t);
  toast.t = setTimeout(() => (t.hidden = true), action ? 4500 : 2200);
}

// ---------- gym (plan thing + recurring gym events) ----------
const planEntry = () => { const ps = of('plan'), gp = ps.filter((p) => hasTag(p, 'gym')); return gp.find((p) => p.data?.active) || gp[0] || ps[0]; };
const gym = () => ({ ...DEFAULT_GYM, ...(planEntry()?.data || {}) });
const sesName = (k) => gym().names?.[k] || k;
const sesAbout = (k) => gym().about?.[k] || '';
const gymOcc = (ymd) => occurrences(of('gym'), ymd, ymd, S.forms)[0] || null;
function gymOn(ymd) {
  const o = gymOcc(ymd);
  return o ? { title: 'Lift', time: o.start.slice(11, 16), place: o.location, moved: o.moved, o } : null;
}
// The gym event (recurring or one-off) that would hold a session on this day.
function gymEventFor(ymd) {
  const c = dowOf(ymd);
  return of('gym').find((g) => g.rrule && (parseRule(g.rrule)?.byday || []).includes(c)) || of('gym').find((g) => g.rrule) || null;
}

// ---------- status changes with follow-up dates ----------
async function setStatus(it, status) {
  const p = { status, data: {} };
  const fu = FOLLOWUP[fk(it)]?.[status];
  if (fu != null) p.date = addDays(today(), fu);
  if (fk(it) === 'application' && status === 'applied' && !it.data.applied) p.data.applied = today();
  if (fk(it) === 'shop' && status === 'bought') {
    await remove(it.id);
    if (it.data.where !== 'gear') {
      await create({ type: 'thing', form: 'pantry', title: it.title, status: 'in', date: it.data.shelf ? addDays(today(), Number(it.data.shelf)) : null, notes: it.notes, data: { qty: it.data.qty, where: it.data.where, added: today() } });
      toast(`${it.title} moved to On hand`);
    } else toast(`Got ${it.title}`);
    return;
  }
  await patch(it.id, p);
  if (fu != null) toast(`Follow-up set for ${fmtDate(p.date)}`);
}
async function toggleDone(it) {
  if (repeatsAfter(it) && !done(it)) {
    const prev = { date: it.date, data: { last: it.data.last ?? null, log: it.data.log || [] } };
    const n = await patch(it.id, { date: nextAfterDone(it, today()), data: { last: today(), log: [...(it.data.log || []), { d: today() }].slice(-120) } });
    const fr = parentOf(it, 'about', 'friend');
    if (fr) await patch(fr.id, { data: { last: today(), log: [...(fr.data.log || []), { d: today(), t: 'checkin' }].slice(-120) } });
    toast(`Next: ${fmtDate(n.date)}`, { label: 'Undo', fn: async () => { await patch(it.id, prev); render(); } });
    return;
  }
  const f = F(it);
  const now = !done(it);
  const st = now ? f.done?.[0] || 'done' : f.statuses[0];
  await setStatus(it, st);
  // A time block and its task finish together.
  const blk = blockFor(it);
  if (blk && done(blk) !== now && !repeatsAfter(blk)) await setStatus(blk, now ? F(blk).done?.[0] || 'done' : F(blk).statuses[0]);
  for (const sx of it.type === 'task' ? sessionsOf(it.id).filter((x) => blockFor(x)?.id === it.id && done(x) !== now) : []) await setStatus(sx, now ? 'done' : 'upcoming');
  // Reaching out to someone you haven't messaged yet moves them along.
  const who = now && it.type === 'task' && /^(dm|message|msg|email|e-mail|text|ping|reach out)\b/i.test(it.title) ? parentOf(it, 'about', 'person') : null;
  if (who && who.status === 'to-reach') { await setStatus(who, 'messaged'); toast(`${who.title}: messaged`); }
}

// ---------- external calendars ----------
async function fetchCals() {
  const cals = S.settings.calendars || [];
  S.ics = [];
  S.eventErrors = [];
  S.evRange = null;
  await Promise.all(cals.map(async (c, i) => {
    try {
      const comp = new ICAL.Component(ICAL.parse(await api('ics?i=' + i)));
      for (const tz of comp.getAllSubcomponents('vtimezone')) ICAL.TimezoneService.register(tz);
      S.ics.push({ c, comp });
    } catch (e) { S.eventErrors.push(`${c.name}: ${e.message}`); }
  }));
}
function ensureEvents(fromYmd, toYmd) {
  if (S.evRange && S.evRange[0] <= fromYmd && S.evRange[1] >= toYmd) return;
  const from = ICAL.Time.fromJSDate(new Date(fromYmd + 'T00:00:00'), true);
  const to = ICAL.Time.fromJSDate(new Date(toYmd + 'T23:59:59'), true);
  const out = [];
  for (const { c, comp } of S.ics) {
    try { out.push(...expand(comp, from, to).filter((e) => !hiddenEv(e.title, e.start)).map((e) => ({ ...e, cal: c.name, color: c.color }))); }
    catch (e) { S.eventErrors.push(`${c.name}: ${e.message}`); }
  }
  for (const [k, v] of Object.entries(S.settings)) {
    if (!k.startsWith('pushcal:') || !v?.events) continue;
    const name = k.slice(8);
    const color = (S.settings.calendars || []).find((c) => c.name === name)?.color || '#0f9d8a';
    for (const e of v.events) if (e.start.slice(0, 10) <= toYmd && (e.end || e.start).slice(0, 10) >= fromYmd && !hiddenEv(e.title, e.start)) out.push({ ...e, cal: name, color });
  }
  S.events = out.sort((x, y) => x.start.localeCompare(y.start));
  S.evRange = [fromYmd, toYmd];
}
function expand(comp, from, to) {
  const res = [];
  const vevents = comp.getAllSubcomponents('vevent');
  const exc = {};
  for (const v of vevents) {
    const e = new ICAL.Event(v);
    if (e.isRecurrenceException()) (exc[e.uid] ||= []).push(e);
  }
  const occ = (e, s, en) => ({
    title: e.summary || '(busy)', location: e.location, allDay: s.isDate,
    start: s.isDate ? s.toString() : localIso(s.toJSDate()),
    end: en ? (en.isDate ? en.toString() : localIso(en.toJSDate())) : null,
  });
  for (const v of vevents) {
    const e = new ICAL.Event(v);
    if (e.isRecurrenceException() || v.getFirstPropertyValue('status') === 'CANCELLED') continue;
    for (const x of exc[e.uid] || []) e.relateException(x);
    if (e.isRecurring()) {
      const it = e.iterator();
      let t, n = 0;
      while ((t = it.next()) && n++ < 5000) {
        if (t.compare(to) > 0) break;
        const d = e.getOccurrenceDetails(t);
        if (d.endDate.compare(from) < 0) continue;
        if (d.item.component.getFirstPropertyValue('status') === 'CANCELLED') continue;
        res.push(occ(d.item, d.startDate, d.endDate));
      }
    } else if (e.startDate && (e.endDate || e.startDate).compare(from) >= 0 && e.startDate.compare(to) <= 0) {
      res.push(occ(e, e.startDate, e.endDate));
    }
  }
  return res;
}
function eventsOn(ymd) {
  return S.events.filter((e) => (e.allDay ? e.start <= ymd && (e.end ? e.end > ymd : e.start === ymd) : e.start.slice(0, 10) === ymd));
}
// A hidden pattern can be scoped to dates: "Title @2026-11-23" or "Title @2026-11-23..2026-11-29".
const hiddenEv = (title, start = '') => (S.settings.hidden_events || []).some((h) => {
  if (!h) return false;
  const m = h.match(/^(.*?)\s*@(\d{4}-\d{2}-\d{2})(?:\.\.(\d{4}-\d{2}-\d{2}))?$/);
  if (m) { const d = start.slice(0, 10); if (d < m[2] || d > (m[3] || m[2])) return false; }
  return title.toLowerCase().includes((m ? m[1] : h).toLowerCase());
});

// ---------- icons ----------
const ICON = {
  gym: '<path d="M6 7v10M18 7v10M3 9.5v5M21 9.5v5M6 12h12"/>',
  food: '<path d="M4 3v7a3 3 0 0 0 3 3v8M10 3v7a3 3 0 0 1-3 3M7 3v6M17 21V3c-2 0-4 2-4 6v5h4"/>',
  jobs: '<rect x="3" y="7" width="18" height="13" rx="2"/><path d="M9 7V5a2 2 0 0 1 2-2h2a2 2 0 0 1 2 2v2M3 13h18"/>',
  school: '<path d="M2 4h6a4 4 0 0 1 4 4v13a3 3 0 0 0-3-3H2zM22 4h-6a4 4 0 0 0-4 4v13a3 3 0 0 1 3-3h7z"/>',
  calendar: '<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M16 3v4M8 3v4M3 10h18"/>',
  play: '<path d="M8 5v14l11-7z" fill="currentColor" stroke="none"/>',
  doc: '<path d="M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9zM14 3v6h6M8 13h8M8 17h5"/>',
  task: '<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="3.5" fill="currentColor" stroke="none"/>',
  star: '<path d="M12 3.5l2.6 5.3 5.8.8-4.2 4.1 1 5.8L12 16.8l-5.2 2.7 1-5.8-4.2-4.1 5.8-.8z"/>',
  send: '<path d="M21 3L10 14M21 3l-7 18-4-7-7-4z"/>',
  person: '<circle cx="12" cy="8" r="4"/><path d="M4 21a8 8 0 0 1 16 0"/>',
  rocket: '<path d="M14 4c3-1.5 6-1 6-1s.5 3-1 6l-7 7-5-5zM9 15l-4 4M5 13l-2 1 3 3 1-2M11 19l-1 2-3-3 2-1"/><circle cx="15" cy="9" r="1.5"/>',
  cart: '<circle cx="9" cy="20" r="1.4"/><circle cx="18" cy="20" r="1.4"/><path d="M2 3h3l2.6 12.2h11L21 7H6.1"/>',
  box: '<path d="M21 8l-9-5-9 5v8l9 5 9-5z"/><path d="M3 8l9 5 9-5M12 13v8"/>',
  code: '<path d="M8 6l-6 6 6 6M16 6l6 6-6 6"/>',
  cap: '<path d="M2 9l10-5 10 5-10 5z"/><path d="M6 11v5c3 2.2 9 2.2 12 0v-5M22 9v6"/>',
  bag: '<path d="M5 8h14l-1 13H6z"/><path d="M9 8V6a3 3 0 0 1 6 0v2"/>',
  clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
  target: '<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="5"/><circle cx="12" cy="12" r="1.5"/>',
  places: '<path d="M12 21s-7-6.2-7-12a7 7 0 0 1 14 0c0 5.8-7 12-7 12z"/><circle cx="12" cy="9" r="2.5"/>',
  goals: '<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="5"/><circle cx="12" cy="12" r="1.5"/>',
  people: '<circle cx="9" cy="8" r="3.5"/><path d="M2.5 20a6.5 6.5 0 0 1 13 0"/><circle cx="17" cy="9" r="2.6"/><path d="M15.5 14.2A5 5 0 0 1 21.5 19"/>',
  social: '<circle cx="9" cy="8" r="3.5"/><path d="M2.5 20a6.5 6.5 0 0 1 13 0"/><circle cx="17" cy="9" r="2.6"/><path d="M15.5 14.2A5 5 0 0 1 21.5 19"/>',
  flame: '<path d="M12 21c-4 0-7-2.8-7-6.6 0-3.4 2.6-5.6 4-8.4.6 1.8 1.6 3 3 3.6C12 6.4 13.4 4.4 15 3c.4 3 4 5.6 4 10.8C19 18.2 16 21 12 21z"/>',
  repeat: '<path d="M17 2l3 3-3 3M4 11V9a4 4 0 0 1 4-4h12M7 22l-3-3 3-3M20 13v2a4 4 0 0 1-4 4H4"/>',
  tag: '<path d="M3 12V4h8l10 10-8 8z"/><circle cx="7.5" cy="8.5" r="1.5"/>',
  link: '<path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1"/>',
  thing: '<rect x="4" y="4" width="16" height="16" rx="4"/>',
  scale: '<path d="M5 21h14M12 3v18M5 7h14M5 7l-3 7a3 3 0 0 0 6 0zM19 7l-3 7a3 3 0 0 0 6 0z"/>',
};
const DOT = '';
const icon = (k, size = 22) => `<svg viewBox="0 0 24 24" width="${size}" height="${size}" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICON[k] || ICON.tag}</svg>`;
const checkBtn = (on, act = 'toggle', cls = 'check') => `<button class="${cls} ${on ? 'on' : ''}" data-act="${act}" aria-label="${on ? 'Mark not done' : 'Mark done'}" aria-pressed="${on}"></button>`;

function dateChip(it) {
  if (!it.date) return '';
  if (it.rrule) {
    const o = occurrences([it], today(), addDays(today(), 90), S.forms).find((x) => !x.done);
    return o ? `<span class="chip ${o.start.slice(0, 10) === today() ? 'soon' : ''}">${esc(fmtDate(o.start))}</span>` : '';
  }
  const n = daysBetween(today(), it.date);
  const open = !done(it);
  const cls = open && n < 0 ? 'late' : open && n <= 1 ? 'soon' : '';
  return `<span class="chip ${cls}">${esc(fmtDate(it.date))}</span>`;
}

// ---------- places (things with form: place) ----------
const places = () => of('place');
const placeOf = (name) => name && places().find((p) => p.title.toLowerCase() === String(name).toLowerCase().trim());
const P = (p) => ({ name: p.title, ...p.data });
function openAt(loc, local) {
  const p = placeOf(loc)?.data;
  const h = p?.hours?.[DOW[new Date(local.slice(0, 10) + 'T12:00:00').getDay()]];
  if (!p?.hours || h === undefined || h === null) return null;
  if (h === false) return false;
  const t = Number(local.slice(11, 13)) + Number(local.slice(14, 16)) / 60;
  return t >= h[0] && t < h[1];
}
const hoursText = (h) => (h === undefined || h === null ? 'hours unknown' : h ? `${fmtTime(pad(Math.floor(h[0])) + ':' + pad(Math.round((h[0] % 1) * 60)))}–${fmtTime(pad(Math.floor(h[1]) % 24) + ':' + pad(Math.round((h[1] % 1) * 60)))}` : 'closed');
function mapsUrl(p, dir = true) {
  const q = encodeURIComponent(p.address || p.name);
  const here = POS && Date.now() - POS.at < 15 * 60000 ? { address: `${POS.lat},${POS.lon}` } : null;
  const home = here || placeOf('Home')?.data;
  const mode = p.mode === 'bus' ? 'r' : p.mode === 'drive' ? 'd' : 'w';
  return /iPhone|iPad|Macintosh/.test(navigator.userAgent)
    ? `https://maps.apple.com/?${dir ? `${home?.address ? `saddr=${encodeURIComponent(home.address)}&` : ''}daddr=${q}&dirflg=${mode}` : `q=${q}`}`
    : `https://www.google.com/maps/${dir ? `dir/?api=1&${home?.address ? `origin=${encodeURIComponent(home.address)}&` : ''}destination=${q}&travelmode=${p.mode === 'bus' ? 'transit' : p.mode === 'drive' ? 'driving' : 'walking'}` : `search/?api=1&query=${q}`}`;
}
// Leave-by from the MTD planner (/api/transit/plan): bus or walk from Home, cached per event start.
// Until the planner answers (or for places without coordinates) the place's typed travel minutes are used.
const TRIPS = (() => { try { return JSON.parse(localStorage.getItem('life-trips') || '{}'); } catch { return {}; } })();
const tripBusy = new Set();
let tripRender = null;
// Where a trip starts: your current position for anything in the next 4 hours (if location is on),
// else the place of the event just before it that day, else Home.
// The last fix is cached on this device so opening the app never has to ask for location.
let POS = (() => { try { const c = JSON.parse(localStorage.getItem('life-pos') || 'null'); return c?.lat ? { ...c, src: 'this device' } : null; } catch { return null; } })();
const keepPos = (p) => { POS = { lat: p.coords.latitude, lon: p.coords.longitude, at: Date.now(), src: 'this device' }; try { localStorage.setItem('life-pos', JSON.stringify({ lat: POS.lat, lon: POS.lon, at: POS.at })); } catch {} sharePos(); return POS; };
// Location is only requested after you ask for it (Refresh, Buses near you); once allowed it's used quietly.
let geoState = 'prompt';
async function geoAllowed() {
  try { const st = await navigator.permissions?.query({ name: 'geolocation' }); if (st) { geoState = st.state; st.onchange = () => { geoState = st.state; if (geoState === 'granted') watchPosition(); }; } } catch {}
  return geoState === 'granted';
}
// Your position is shared through your account, so the laptop (where browser location usually fails) uses the phone's.
let posShared = 0;
function sharePos() {
  if (!POS || POS.src !== 'this device' || Date.now() - posShared < 120000) return;
  posShared = Date.now();
  saveSetting('here', { lat: POS.lat, lon: POS.lon, at: POS.at }).catch(() => {});
}
// Best known position: this device, else the one another device shared in the last 30 min, else where you said you are.
function herePos() {
  if (POS && POS.src === 'this device' && Date.now() - POS.at < 15 * 60000) return POS;
  const h = S.settings?.here;
  if (h?.lat && Date.now() - h.at < (h.place ? 3 * 3600e3 : 30 * 60000)) return { lat: h.lat, lon: h.lon, at: h.at, src: h.place ? `you said ${h.place}` : 'your phone' };
  return null;
}
async function watchPosition() {
  if (!navigator.geolocation || watchPosition.on || !(await geoAllowed())) return;
  watchPosition.on = true;
  navigator.geolocation.watchPosition((p) => {
    const moved = !POS || Math.hypot(POS.lat - p.coords.latitude, POS.lon - p.coords.longitude) > 0.0015;
    keepPos(p);
    if (moved) { clearTimeout(tripRender); tripRender = setTimeout(() => render(), 500); }
  }, () => {}, { enableHighAccuracy: false, maximumAge: 120000, timeout: 20000 });
}
function originFor(start, dest) {
  const now = localIso(new Date());
  const hp = herePos();
  if (hp && start <= addMinutes(now, 240)) return { lat: hp.lat, lon: hp.lon, name: 'here' };
  const prev = dayEntries(start.slice(0, 10)).timed.filter((e) => e.end <= start && e.end >= addMinutes(start, -180) && e.loc && placeFor(e.loc)?.data?.lat).sort((a, b) => b.end.localeCompare(a.end))[0];
  const pp = prev && placeFor(prev.loc);
  if (pp && pp.data.lat !== dest.lat) return { lat: pp.data.lat, lon: pp.data.lon, name: pp.title };
  const home = placeOf('Home')?.data;
  return home?.lat ? { lat: home.lat, lon: home.lon, name: 'Home' } : null;
}
// Live travel time to every place, from where you are (Home if location is off). Refreshed when Places opens.
const PT = { at: 0, by: {}, origin: null };
function freshPos(ask = false) {
  return new Promise(async (res) => {
    if (!navigator.geolocation) return res(herePos());
    if (!ask && !(await geoAllowed())) { if (!herePos()) PT.err = 'Location not used yet'; return res(herePos()); }
    navigator.geolocation.getCurrentPosition((p) => { res(keepPos(p)); watchPosition(); }, (err) => { PT.err = err.code === 1 ? 'Location is blocked for this site' : 'This device can\'t find its location'; res(herePos()); }, { maximumAge: 30000, timeout: 8000 });
  });
}
async function refreshPlaceTimes(ask = false) {
  if (PT.busy) return;
  PT.busy = true;
  try {
    const pos = await freshPos(ask);
    const home = placeOf('Home')?.data;
    const o = pos ? { lat: pos.lat, lon: pos.lon, name: 'here', src: pos.src } : home?.lat ? { lat: home.lat, lon: home.lon, name: 'Home' } : null;
    if (!o) return;
    const now = localIso(new Date());
    const ps = places().filter((p) => p.data.lat && p.title !== 'Home');
    const by = {};
    await Promise.all(ps.map(async (p) => {
      const m = Math.hypot((p.data.lat - o.lat) * 111000, (p.data.lon - o.lon) * 85000);
      if (m < 120) { by[p.id] = { mode: 'here' }; return; }
      const walk = Math.ceil((m * 1.25) / 75);
      by[p.id] = walk <= 12 ? { mode: 'walk', minutes: walk, walk } : await api(`transit/go?from=${o.lat},${o.lon}&to=${p.data.lat},${p.data.lon}&depart=${now}`).catch(() => ({ mode: 'walk', minutes: walk, walk }));
    }));
    Object.assign(PT, { at: Date.now(), by, origin: o.name, src: o.src || null });
    render();
  } finally { PT.busy = false; }
}
const placeTime = (pe) => {
  const t = PT.by[pe.id];
  if (!t) return null;
  if (t.mode === 'here') return 'you are here';
  return t.mode === 'bus' ? `${t.minutes} min · ${t.route} at ${fmtTime(t.depart.slice(11, 16))} (walk ${t.walk})` : `${t.minutes} min walk`;
};
// Places that belong to an area: where its events happen; stores for food.
function placesFor(area) {
  const used = new Set();
  for (const x of S.items) if (x.data?.location && (hasTag(x, area) || areaOf(x) === area)) { const p = placeFor(x.data.location); if (p) used.add(p.id); }
  if (area === 'food') for (const p of places()) if (p.data.store) used.add(p.id);
  return places().filter((p) => used.has(p.id) && p.title !== 'Home');
}
function tripFor(start, loc) {
  const p = placeFor(loc)?.data;
  if (!p?.lat || placeFor(loc)?.title === 'Home') return null;
  const now = localIso(new Date());
  if (start < now || start > addMinutes(now, 36 * 60)) return null;
  const o = originFor(start, p);
  if (!o) return null;
  if (Math.hypot(o.lat - p.lat, o.lon - p.lon) < 0.0008) return null; // already there
  const key = `${o.lat.toFixed(3)},${o.lon.toFixed(3)}>${p.lat},${p.lon}|${start}`;
  const hit = TRIPS[key];
  const soon = start <= addMinutes(now, 75);
  const fresh = hit && !hit.partial && (!soon || Date.now() - hit.at < 120000);
  if (!fresh && !tripBusy.has(key)) {
    tripBusy.add(key);
    api(`transit/plan?from=${o.lat},${o.lon}&to=${p.lat},${p.lon}&arrive=${start}&now=${now}`)
      .then((r) => {
        TRIPS[key] = { ...r, origin: o.name, at: Date.now() };
        for (const k in TRIPS) if (k.split('|')[1] < now) delete TRIPS[k];
        try { localStorage.setItem('life-trips', JSON.stringify(TRIPS)); } catch {}
        clearTimeout(tripRender); tripRender = setTimeout(() => render(), 300);
      })
      .catch(() => {})
      .finally(() => setTimeout(() => tripBusy.delete(key), hit?.partial ? 20000 : 0));
  }
  return hit || null;
}
function leaveBy(start, loc) {
  const t = tripFor(start, loc);
  if (t?.leave) return t.leave;
  const p = placeFor(loc)?.data;
  return p?.travel ? addMinutes(start, -Number(p.travel)) : null;
}
// "leave 9:38 (13 Silver 9:43, Springfield & Busey)" or "leave 9:24 (walk 36 min)".
function leaveText(start, loc) {
  const lb = leaveBy(start, loc);
  if (!lb) return '';
  const t = tripFor(start, loc);
  const from = t?.origin && t.origin !== 'Home' ? ` from ${t.origin}` : '';
  const how = t?.mode === 'bus' ? ` (${t.route} ${fmtTime(t.depart.slice(11, 16))}${t.live ? ' live' : ''}, ${t.from}${from})` : t?.mode === 'walk' ? ` (walk ${t.walk} min${from})` : '';
  return `leave ${fmtTime(lb.slice(11, 16))}${how}`;
}

// A short name for a location: the place's name, never the street address. "Campus Instructional Facility (CIF), 1405 W ..." -> "CIF".
// Abbreviations come from the user's own vocabulary: place names and the short codes already typed into locations ("0027 CIF").
let abbrCache = null;
function knownAbbrs() {
  if (abbrCache && abbrCache.n === S.items.length && abbrCache.m === S.events.length) return abbrCache.set;
  const set = new Set();
  const add = (s) => { for (const m of String(s || '').matchAll(/\b[A-Z]{2,6}\b/g)) set.add(m[0]); };
  for (const p of places()) add(p.title);
  for (const i of S.items) if (i.type === 'event' && i.data?.location && i.data.location.length <= 24) add(i.data.location);
  for (const e of S.events) for (const m of String(e.location || '').matchAll(/\(([A-Z]{2,6})\)/g)) set.add(m[1]);
  abbrCache = { n: S.items.length, m: S.events.length, set };
  return set;
}
// The place a free-text location refers to: exact title, a title word ("1306 Everitt" -> Everitt), an alias, or its street address.
function placeFor(loc) {
  const s = String(loc || '').trim();
  if (!s) return null;
  const exact = placeOf(s);
  if (exact) return exact;
  const low = s.toLowerCase(), words = ` ${low.replace(/[^a-z0-9]+/g, ' ')} `;
  return places().find((x) => {
    const names = [x.title, ...(x.data?.aliases || [])].map((n) => n.trim().toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim());
    const a = String(x.data?.address || '').split(',')[0].trim().toLowerCase();
    return names.some((t) => t.length >= 3 && words.includes(` ${t} `)) || (a.length > 5 && low.includes(a));
  }) || null;
}
function shortPlace(loc) {
  const s = String(loc || '').trim();
  if (!s) return '';
  const exact = placeOf(s);
  if (exact) return exact.title;
  const first = s.split(',')[0].trim();
  const room = (first.replace(/\(.*?\)/g, '').match(/\b\d{3,4}[A-Za-z]?\b/) || [])[0] || '';
  const withRoom = (n) => (room && !n.includes(room) ? `${n} ${room}` : n);
  const p = placeFor(s);
  if (p) return withRoom(p.title);
  const paren = first.match(/\(([A-Z]{2,6})\)/);
  if (paren) return withRoom(paren[1]);
  const words = first.replace(/\(.*?\)/g, '').split(/[^A-Za-z]+/).filter((w) => /^[A-Z]/.test(w));
  const ini = words.map((w) => w[0]).join('');
  if (words.length >= 2 && knownAbbrs().has(ini)) return withRoom(ini);
  return first;
}


// ---------- rows ----------
function subline(it) {
  const d = it.data || {};
  const k = fk(it);
  const bits = [];
  if (k === 'application') bits.push(d.role);
  if (k === 'interview') bits.push(d.type);
  if (k === 'person') bits.push([d.role, d.company].filter(Boolean).join(' @ '));
  if (k === 'startup') bits.push(d.contact);
  if (k === 'project') bits.push(d.next);
  if (k === 'pantry') bits.push(d.qty, d.where);
  if (k === 'shop') bits.push(d.qty, d.priority && d.priority !== 'now' && d.priority);
  if (k === 'food') bits.push(d.kcal != null && `${d.kcal} kcal`, ...['protein', 'carbs', 'fat'].map((m) => d[m] != null && `${d[m]}g ${m}`));
  const course = parentOf(it, 'part-of');
  if (course && k !== 'class' && !(S.tab === 'e' && course.id === S.entryId) && !(S.tab === 't' && tagLeaf(S.tagPath || '') === course.title)) bits.push(course.title);
  if (d.location && !['pantry', 'shop'].includes(k)) bits.push(d.location);
  if (k === 'friend') bits.push(d.last ? `talked ${daysBetween(d.last, today()) === 0 ? 'today' : daysBetween(d.last, today()) + 'd ago'}` : 'not logged yet');
  if (it.rrule || repeatsAfter(it)) bits.push(repeatText(it));
  return bits.filter(Boolean).map(esc).join(' · ');
}
// Tags as small colored chips: the leaf name ("CS 374"), colored by its area. Skips what the row already says.
function tagChips(it) {
  const shown = new Set([parentOf(it, 'part-of')?.title, S.tab].filter(Boolean).map((x) => x.toLowerCase()));
  const ts = (it.tags || []).filter((t) => !(it.tags || []).some((u) => u !== t && u.startsWith(t + '/')));
  return ts.filter((t) => !shown.has(tagLeaf(t).toLowerCase()) && !shown.has(t.toLowerCase())).map((t) => `<a class="tagc" href="#/${areaHref(t)}" style="--c:${colorOf(tagTop(t))}">${esc(t.includes('/') ? tagLeaf(t) : areaLabel(t))}</a>`).join('');
}
// Tag picker for the edit sheet: chips you tap. Picking an area offers its sub-tags.
function tagPicker(tags) {
  return `<div class="tagpick" id="tagpick"><input type="hidden" name="_tags" value="${esc(tags.join(', '))}">${tagPickInner(tags)}</div>`;
}
function tagPickInner(tags) {
  const known = [...new Set([...Object.keys(S.tags), ...S.items.flatMap((x) => x.tags || [])])];
  const tops = HOME_AREAS.filter((a) => a !== 'goals');
  const subs = known.filter((t) => t.includes('/') && tags.some((x) => x === tagTop(t) || x.startsWith(tagTop(t) + '/'))).sort();
  const on = (t) => tags.includes(t);
  const chip = (t, label) => `<button type="button" class="tp ${on(t) ? 'on' : ''}" data-act="tpToggle" data-t="${esc(t)}" style="--c:${colorOf(tagTop(t))}">${esc(label)}${on(t) ? ' ×' : ''}</button>`;
  const extra = tags.filter((t) => !tops.includes(t) && !subs.includes(t));
  return `<div class="tp-row">${tops.map((t) => chip(t, areaLabel(t))).join('')}</div>
    ${subs.length || extra.length ? `<div class="tp-row sub">${[...subs, ...extra].map((t) => chip(t, t.includes('/') ? tagLeaf(t) : t)).join('')}</div>` : ''}
    <input class="tp-in" placeholder="New tag, e.g. school/CS 374" list="taglist" autocomplete="off"><datalist id="taglist">${known.sort().map((t) => `<option value="${esc(t)}">`).join('')}</datalist>`;
}
function tpSet(tags) {
  const box = $('#tagpick');
  if (!box) return;
  const uniq = [...new Set(tags.map((t) => normTag(t)).filter(Boolean))];
  box.querySelector('[name=_tags]').value = uniq.join(', ');
  box.querySelectorAll(':scope > :not([name=_tags])').forEach((n) => n.remove());
  box.insertAdjacentHTML('beforeend', tagPickInner(uniq));
}
const tpGet = () => ($('#tagpick [name=_tags]')?.value || '').split(',').map((x) => x.trim()).filter(Boolean);
const noteLine = (it) => (notesOf(it) ? `<div class="note">${esc(String(notesOf(it)).split('\n')[0].slice(0, 110))}</div>` : '');
// Open tasks related to a thing (a person's "DM ..." tasks), soonest first.
const relatedTasks = (id) => inLinks(id, 'about').map((l) => byId(l.from_id)).filter((x) => x && x.type === 'task' && !done(x)).sort(sortDate);
function row(it, { showKind = false, extra = '' } = {}) {
  const f = F(it);
  const isD = done(it);
  const check = f.check ? checkBtn(isD) : '';
  const pill = f.statuses && !f.check
    ? `<select class="pill st-${esc(it.status)}" data-act="status" aria-label="Status">${f.statuses.map((s) => `<option ${s === it.status ? 'selected' : ''}>${s}</option>`).join('')}</select>`
    : '';
  const ss = sessionsOf(it.id);
  const lt = prepTasks(it.id);
  const tl = outLinks(it.id, 'before')[0], tgt = tl && byId(tl.to_id);
  const kids = it.type === 'thing' ? childrenOf(it.id).filter((x) => x.type === 'task') : [];
  const rel = it.type === 'thing' ? relatedTasks(it.id) : [];
  const prog = [
    ss.length && `<span class="chip">${ss.filter(done).length}/${ss.length} sessions</span>`,
    lt.length && `<span class="chip">${lt.filter(done).length}/${lt.length} before</span>`,
    tgt && `<span class="chip">for ${esc(tgt.title)}${tl.to_occ ? ' ' + esc(fmtDate(tl.to_occ)) : ''}</span>`,
    kids.length && `<span class="chip">${kids.filter((x) => !done(x)).length} open</span>`,
    rel[0] && `<span class="chip ${rel[0].date && rel[0].date.slice(0, 10) <= today() ? 'soon' : ''}">${esc(rel[0].title.endsWith(' ' + it.title) ? rel[0].title.slice(0, -it.title.length - 1) : rel[0].title)}${rel[0].date ? ' ' + esc(fmtDate(rel[0].date)) : ''}</span>`,
    extra,
  ].filter(Boolean).join(' ');
  const sub = [showKind ? `<span class="kind">${esc(f.label)}</span>` : '', dateChip(it), subline(it), prog, tagChips(it)].filter(Boolean).join(' ');
  const fbtn = fk(it) === 'friend' ? `<button class="btn sm ghost" data-act="checkin" data-type="text">Checked in</button>` : '';
  const page = it.type === 'thing' && ['project', 'course', 'person', 'startup', 'thing'].includes(fk(it));
  const drag = it.date && !it.rrule && it.type !== 'log' ? `data-drag="item:${it.id}"` : '';
  return `<div class="row ${isD ? 'done' : ''}" data-id="${it.id}" ${drag}>${check}<div class="main" data-act="${page ? 'open' : 'edit'}"><div class="t">${esc(it.title)}</div>${sub ? `<div class="s">${sub}</div>` : ''}${noteLine(it)}</div>${pill}${fbtn}</div>`;
}
function occListRow(o) {
  const e = o.e;
  return `<div class="row ${o.done ? 'done' : ''}" data-id="${e.id}" data-occ="${o.key}" data-drag="occ:${e.id}:${o.key}">${checkBtn(o.done, 'occToggle')}<div class="main" data-act="edit"><div class="t">${esc(e.title)}</div><div class="s"><span class="kind">${esc(F(e).label)}</span> ${esc(repeatText(e))}</div>${noteLine(e)}</div></div>`;
}
const section = (title, body, extra = '') => (body ? `<section><h2>${title}${extra}</h2>${body}</section>` : '');
const list = (items, o) => (items.length ? `<div class="list">${items.map((i) => row(i, o)).join('')}</div>` : '');
const empty = (msg) => `<p class="muted empty">${msg}</p>`;
function subtabs(tabs) {
  if (TREE[S.tab]) return '';
  return `<div class="seg">${tabs.map(([k, l]) => `<a href="#/${S.tab}/${k}" class="${S.sub === k ? 'on' : ''}">${l}</a>`).join('')}</div>`;
}

// ---------- the day ----------
const DATED_THINGS = new Set(['person', 'startup', 'project', 'pantry']);
function itemsOn(ymd) {
  return S.items.filter((i) => i.date && !i.rrule && i.date.slice(0, 10) === ymd && i.type !== 'event' && i.type !== 'log' && fk(i) !== 'shop' && fk(i) !== 'friend'
    && (i.type === 'task' || DATED_THINGS.has(fk(i))) && (fk(i) !== 'pantry' || i.status === 'in'));
}
const occOn = (ymd) => occurrences(S.items, ymd, ymd, S.forms);
function sessionFor(ymd) {
  const order = gym().order;
  const lg = of('lift').find((l) => l.date === ymd && order.includes(l.data.session));
  if (lg) return lg.data.session;
  const t = today();
  if (ymd < t) return null;
  const loggedToday = of('lift').some((l) => l.date === t && order.includes(l.data.session));
  let n = 0;
  for (let d = loggedToday ? addDays(t, 1) : t; d < ymd; d = addDays(d, 1)) if (gymOn(d)) n++;
  return order[(order.indexOf(nextSession()) + n + (loggedToday ? 1 : 0)) % order.length];
}
const durOf = (it) => (it.minutes != null ? Number(it.minutes) : F(it).defaultMinutes ?? ({ person: 30 }[fk(it)] ?? 0));
const occTitle = (o) => {
  const k = fk(o.e);
  if (k === 'session') return o.e.title || parentOf(o.e, 'session-of')?.title || 'Work session';
  if (k === 'gym') {
    if (o.e.title && o.e.title !== 'Gym') return o.e.title;
    const lifts = of('lift').filter((l) => l.date === o.start.slice(0, 10));
    const ses = sessionFor(o.start.slice(0, 10));
    return lifts.length ? lifts.map((l) => l.title).join(', ') : `Gym${ses ? ' · ' + sesName(ses) : ''}`;
  }
  return o.e.title;
};

function dayEntries(ymd) {
  const timed = [], anytime = [], allday = [];
  const occs = occOn(ymd);
  const extLinked = new Set();
  for (const o of occs) {
    if (o.e.data?.external) extLinked.add(o.e.title.toLowerCase() + '|' + ymd);
  }
  // Life events that mirror an imported calendar hide their twin, even when this occurrence was skipped.
  for (const x of S.items) if (x.data?.ext_title && x.rrule && expandRule(x.rrule, x.date, ymd, ymd).length) extLinked.add(x.data.ext_title.toLowerCase() + '|' + ymd);
  for (const e of eventsOn(ymd)) {
    if (extLinked.has(e.title.toLowerCase() + '|' + ymd)) continue;
    if (e.allDay) { allday.push(e); continue; }
    const st = e.start.slice(0, 16);
    timed.push({ type: 'ext', e, start: st, end: e.end && e.end.length > 10 ? e.end.slice(0, 16) : addMinutes(st, 60), title: e.title, area: 'events', color: e.color, loc: e.location });
  }
  for (const o of occs) {
    const isGym = fk(o.e) === 'gym';
    const dn = isGym ? of('lift').some((l) => l.date === ymd) : o.recurring ? o.done : done(o.e);
    if (o.e.type === 'task' && o.recurring && coverTasks(o.e, o.key).length) continue; // that day's own task stands in for it
    if (!o.timed || o.e.type === 'task') { anytime.push({ it: o.e, area: areaOf(o.e), o }); continue; }
    timed.push({ type: 'occ', o, it: o.e, start: o.start, end: o.end, title: occTitle(o), area: areaOf(o.e), done: dn, loc: o.location, gym: isGym });
  }
  for (const f of of('friend')) {
    if (!f.date) continue;
    const every = EVERY_DAYS[f.data.every] || 7;
    const t = today();
    const logged = (f.data.log || []).some((l) => l.d === ymd);
    const due = f.date.slice(0, 10);
    const onCadence = ymd >= due && daysBetween(due, ymd) % every === 0;
    const overdueToday = ymd === t && due < t;
    if (!(logged || onCadence || overdueToday)) continue;
    const title = `${f.data.action || 'Check in with'} ${f.title}`;
    anytime.push({ it: f, area: areaOf(f) }); // check-ins are tasks: not on the timeline
    void title;
  }
  // Tasks and dated things never sit on the timeline: only events do. A task gets a time block by being scheduled.
  for (const it of itemsOn(ymd)) anytime.push({ it, area: areaOf(it) });
  return { timed, anytime, allday };
}

const clock = (l) => { const h = Number(l.slice(11, 13)), m = l.slice(14, 16); return `${h % 12 || 12}${m !== '00' ? ':' + m : ''}`; };
const ampm = (l) => (Number(l.slice(11, 13)) >= 12 ? 'pm' : 'am');
const entryAttrs = (e) => (e.type === 'ext' ? `data-ev="${S.events.indexOf(e.e)}" data-act="extEvent"` : `data-id="${e.it.id}"${e.o?.recurring ? ` data-occ="${e.o.key}"` : ''} data-act="edit"`);

function streamRow0(e, dur = '') {
  const lb = e.loc && !e.done ? leaveBy(e.start, e.loc) : null;
  const closed = e.loc && openAt(e.loc, e.start) === false;
  const when = e.deadline ? `due ${fmtTime(e.start.slice(11, 16))}` : `${fmtTime(e.start.slice(11, 16))}–${fmtTime(e.end.slice(11, 16))}`;
  const meta = [when, e.loc && `<span title="${esc(e.loc)}">${esc(shortPlace(e.loc))}</span>`, closed ? '<span class="chip late">closed then</span>' : lb && esc(leaveText(e.start, e.loc))].filter(Boolean).join(' · ');
  const color = e.type === 'ext' && e.color ? esc(e.color) : colorOf(e.area);
  if (e.type === 'ext') return `<div class="row ev" data-ev="${S.events.indexOf(e.e)}"><span class="dot" style="background:${color}"></span><div class="main" data-act="extEvent"><div class="t">${esc(e.title)}</div><div class="s">${meta}${e.e.cal ? ' · ' + esc(e.e.cal) : ''}</div></div></div>`;
  if (e.gym) { const rec = e.o?.recurring; return `<div class="row ev ${e.done ? 'done' : ''}" data-id="${e.it.id}"${rec ? ` data-occ="${e.o.key}"` : ''} data-drag="${rec ? `occ:${e.it.id}:${e.o.key}` : `item:${e.it.id}`}"><span class="dot" style="background:${color}"></span><div class="main" data-act="edit"><div class="t">${esc(e.title)}</div><div class="s">${meta}</div>${dur}</div><button class="btn sm ghost" data-act="go" data-href="#/gym">Workout</button></div>`; }
  const it = e.it, f = F(it);
  if (fk(it) === 'friend') return `<div class="row" data-id="${it.id}" data-drag="item:${it.id}"><span class="dot" style="background:${color}"></span><div class="main" data-act="edit"><div class="t">${esc(e.title)}</div><div class="s">${meta}</div></div><button class="btn sm ghost" data-act="checkin" data-type="call">Done</button></div>`;
  const occ = e.o?.recurring ? ` data-occ="${e.o.key}"` : '';
  const drag = e.o?.recurring ? `occ:${it.id}:${e.o.key}` : `item:${it.id}`;
  const canCheck = f.check || e.o?.recurring;
  const chk = canCheck ? checkBtn(e.done, e.o?.recurring ? 'occToggle' : 'toggle') : `<span class="dot" style="background:${color}"></span>`;
  const extra = '';
  const kind = fk(it) === 'session' ? 'Session' : f.label;
  const note = e.o?.notes ? `<div class="note">${esc(e.o.notes.split('\n')[0])}</div>` : noteLine(it);
  let timer = '';
  if (fk(it) === 'session') {
    const run = it.data.started ? Math.max(0, Math.round((new Date() - new Date(it.data.started)) / 60000)) : null;
    const act = it.data.actual != null ? ` · <span class="chip">${minText(Number(it.data.actual))} of ${minText(it.minutes || 60)}</span>` : '';
    if (run != null) timer = `<span class="chip live">${minText(run + (Number(it.data.actual) || 0))}</span><button class="btn sm" data-act="sessTimer">Stop</button>`;
    else if (!e.done) timer = `<button class="btn sm ghost" data-act="sessTimer">Start</button>`;
    return `<div class="row ${e.done ? 'done' : ''}" data-id="${it.id}"${occ} data-drag="${drag}">${chk}<div class="main" data-act="edit"><div class="t">${esc(e.title)}</div><div class="s"><span class="kind" style="--kc:${color}">${esc(kind)}</span> ${meta}${act}</div>${dur}${note}</div>${timer}</div>`;
  }
  return `<div class="row ${e.done ? 'done' : ''}" data-id="${it.id}"${occ} data-drag="${drag}">${chk}<div class="main" data-act="edit"><div class="t">${esc(e.title)}</div><div class="s"><span class="kind" style="--kc:${color}">${esc(kind)}</span> ${meta}${extra}</div>${dur}${note}</div></div>`;
}
// Tasks hanging on an event card: before tasks above it, during inside, after below.
function hangsOf(it, o) {
  const none = { before: [], during: [], after: [] };
  if (!it || it.type !== 'event') return none;
  const key = o?.recurring ? o.key : null;
  const get = (type) => S.L.inOcc(it.id, type, key).map((l) => byId(l.from_id)).filter((t) => t && t.type === 'task').sort(sortDate);
  const h = { before: get('before'), during: get('during'), after: get('after') };
  const p = fk(it) === 'session' ? parentOf(it, 'session-of') : null;
  if (p && p.type === 'task' && !blockFor(it)) h.during.unshift(p);
  return h;
}
const hangChip = (t) => `<button type="button" class="hang ${done(t) ? 'done' : ''}" data-act="hang" data-tid="${t.id}" title="${esc(t.title)}">${esc(t.title)}</button>`;
function streamRow(e) {
  if (e.type === 'ext') return streamRow0(e);
  const h = hangsOf(e.it, e.o);
  const strip = (xs, cls) => (xs.length ? `<div class="hangs ${cls}">${xs.slice(0, 4).map(hangChip).join('')}${xs.length > 4 ? `<button type="button" class="hang more" data-act="edit">+${xs.length - 4}</button>` : ''}</div>` : '');
  const dur = h.during.length ? `<div class="hangs hd">${h.during.map(hangChip).join('')}</div>` : '';
  const html = streamRow0(e, dur);
  if (!h.before.length && !h.after.length) return html;
  return `<div class="evw" data-id="${e.it.id}"${e.o?.recurring ? ` data-occ="${e.o.key}"` : ''}>${strip(h.before, 'hb')}${html}${strip(h.after, 'ha')}</div>`;
}
function stream(timed, ymd = null) {
  if (!timed.length && !ymd) return '';
  const sorted = [...timed].sort((a, b) => a.start.localeCompare(b.start) || a.end.localeCompare(b.end));
  const now = localIso(new Date());
  const day = ymd || sorted[0].start.slice(0, 10);
  const showNow = day === today();
  const endOf = (e) => (e.deadline || e.end < e.start ? e.start : e.end);
  // Group things that overlap (or start at the same minute) into one cluster.
  const groups = [];
  for (const e of sorted) {
    const g = groups.at(-1);
    if (g && (e.start < g.end || e.start === g.start)) { g.items.push(e); if (endOf(e) > g.end) g.end = endOf(e); }
    else groups.push({ start: e.start, end: endOf(e), items: [e] });
  }
  let placed = !showNow;
  const nowRow = () => { placed = true; return `<div class="tl-now"><span>${fmtTime(now.slice(11, 16))}</span></div>`; };
  const inside = (e) => showNow && !e.deadline && e.start <= now && now < e.end;
  const badge = () => `<span class="now-badge">${fmtTime(now.slice(11, 16))}</span>`;
  const single = (e) => {
    if (!inside(e)) return streamRow(e);
    placed = true;
    const span = new Date(e.end) - new Date(e.start);
    const pct = Math.max(4, Math.min(96, ((new Date(now) - new Date(e.start)) / span) * 100));
    return `<div class="now-in" style="--p:${pct.toFixed(1)}%">${streamRow(e)}<i class="now-tick"></i>${badge()}</div>`;
  };
  const mins = (l) => new Date(l).getTime() / 60000;
  const cluster = (g) => {
    const t0 = mins(g.start), span = Math.max(1, mins(g.end) - t0);
    const pct = (l) => Math.max(0, Math.min(100, ((mins(l) - t0) / span) * 100));
    const nowIn = showNow && g.start <= now && now < g.end;
    if (nowIn) placed = true;
    const same = g.items.every((e) => e.start === g.start);
    const head = `<div class="cl-h"><b>${fmtTime(g.start.slice(11, 16))}–${fmtTime(g.end.slice(11, 16))}</b><span>${g.items.length} ${same ? 'at once' : 'overlapping'}</span>${nowIn ? badge() : ''}</div>`;
    const rows = g.items.map((e) => {
      const l = pct(e.start), w = Math.max(e.deadline ? 0 : 2, pct(endOf(e)) - l);
      const color = e.type === 'ext' && e.color ? esc(e.color) : colorOf(e.area);
      return `<div class="cl-i ${inside(e) ? 'live' : ''} ${e.done ? 'done' : ''}">${streamRow(e)}<div class="trk" aria-hidden="true"><span class="${e.deadline ? 'pt' : ''}" style="left:${l.toFixed(1)}%;width:${w.toFixed(1)}%;--bc:${color}"></span>${nowIn ? `<i style="left:${pct(now).toFixed(1)}%"></i>` : ''}</div></div>`;
    }).join('');
    return `<div class="cluster ${nowIn ? 'live' : ''}">${head}${rows}</div>`;
  };
  // Free time: a dotted block in every gap of 30+ min (travel counts as busy). + fills it.
  const gaps = day >= today() ? gapsOn(day, showNow ? Math.ceil((minOf(now) + 1) / 5) * 5 : DAY_FROM).filter(([a, b]) => b - a >= 30).map(([a, b]) => ({ start: atMin(day, a), end: atMin(day, b), gap: true })) : [];
  const rows = [...groups, ...gaps].sort((x, y) => x.start.localeCompare(y.start) || (x.gap ? 1 : -1));
  const dur = (a, b) => { const m = Math.round((new Date(b) - new Date(a)) / 60000); return m >= 60 ? `${Math.floor(m / 60)}h${m % 60 ? ' ' + (m % 60) + 'm' : ''}` : `${m}m`; };
  const freeRow = (g) => `<div class="tl-row gaprow"><div class="tl-t">${clock(g.start)}<small>${ampm(g.start)}</small></div><div class="tl-c"><button class="free-b" data-act="fillGap" data-a="${g.start}" data-b="${g.end}"><span>${dur(g.start, g.end)} free<small>until ${fmtTime(g.end.slice(11, 16))}</small></span><i>+</i></button></div></div>`;
  return `<div class="tl">${rows.map((g) => g.gap ? `${!placed && g.start >= now ? nowRow() : ''}${freeRow(g)}` : `${!placed && g.start > now ? nowRow() : ''}<div class="tl-row"><div class="tl-t">${clock(g.start)}<small>${ampm(g.start)}</small></div><div class="tl-c">${g.items.length > 1 ? cluster(g) : single(g.items[0])}</div></div>`).join('')}${!placed && showNow ? nowRow() : ''}</div>`;
}

// One week navigator for every area. It moves S.day, which every dated view reads.
const selWeek = () => weekStart(S.day || today());
const isThisWeek = () => selWeek() === weekStart(today());
const wkWord = () => (isThisWeek() ? 'this week' : 'that week');
function weekLabel(ws) {
  const t = weekStart(today());
  if (ws === t) return 'This week';
  if (ws === addDays(t, -7)) return 'Last week';
  if (ws === addDays(t, 7)) return 'Next week';
  const a = new Date(ws + 'T12:00:00'), b = new Date(addDays(ws, 6) + 'T12:00:00');
  const f = (d, m) => d.toLocaleDateString(undefined, m ? { month: 'short', day: 'numeric' } : { day: 'numeric' });
  return `${f(a, true)} – ${f(b, a.getMonth() !== b.getMonth())}`;
}
function weekNav() {
  const ws = selWeek();
  return `<div class="wnav"><button class="wk-nav" data-act="wkShift" data-n="-7" aria-label="Previous week">‹</button><button class="wn-l ${isThisWeek() ? 'cur' : ''}" data-act="pickDay" data-d="${today()}">${esc(weekLabel(ws))}</button><button class="wk-nav" data-act="wkShift" data-n="7" aria-label="Next week">›</button></div>`;
}
// Everything dated in the selected week that matches pred: events, tasks due or done, logs.
function weekDigest(pred, title = null) {
  const ws = selWeek(), we = addDays(ws, 6);
  const mine = S.items.filter(pred);
  const occs = occurrences(mine, ws, we, S.forms);
  const days = Array.from({ length: 7 }, (_, i) => addDays(ws, i)).map((d) => {
    const os = occs.filter((o) => o.start.slice(0, 10) === d);
    const its = mine.filter((x) => x.type !== 'event' && !x.rrule && ((x.date && x.date.slice(0, 10) === d && (x.type !== 'thing' || DATED_THINGS.has(fk(x)))) || (x.data?.done_on === d && !(x.date && x.date.slice(0, 10) === d))));
    if (!os.length && !its.length) return '';
    const orow = (o) => (o.recurring ? occListRow(o) : row(o.e, { showKind: true })).replace('class="row', `class="row${o.timed ? '' : ''}`);
    return `<div class="wd-g"><h3>${esc(new Date(d + 'T12:00:00').toLocaleDateString(undefined, { weekday: 'long', month: 'short', day: 'numeric' }))}</h3><div class="list">${os.map(orow).join('')}${its.map((x) => row(x, { showKind: true })).join('')}</div></div>`;
  }).join('');
  return section(title || weekLabel(ws), days || empty('Nothing that week.'));
}

function weekBar() {
  const ws = weekStart(S.day), t = today();
  return `<div class="wk"><button class="wk-nav" data-act="wknav" data-n="-7" aria-label="Previous week">‹</button>${Array.from({ length: 7 }, (_, i) => {
    const d = addDays(ws, i);
    const n = itemsOn(d).filter((x) => !done(x)).length + eventsOn(d).length + occOn(d).filter((o) => !o.done && !done(o.e)).length;
    return `<button class="wd ${d === S.day ? 'on' : ''} ${d === t ? 'is-today' : ''}" data-act="pickDay" data-d="${d}"><small>${new Date(d + 'T12:00:00').toLocaleDateString(undefined, { weekday: 'short' })}</small><b>${Number(d.slice(8))}</b><i class="${n ? 'has' : ''}"></i></button>`;
  }).join('')}<button class="wk-nav" data-act="wknav" data-n="7" aria-label="Next week">›</button></div>`;
}
// Coming up after the day on screen, with prep still open: one card per event or occurrence (that day's cards carry their own tabs).
function prepCard(fromDay) {
  const lim = addDays(fromDay, 3);
  const cards = [];
  for (const o of occurrences(S.items.filter((i) => i.type === 'event'), addDays(fromDay, 1), lim, S.forms)) {
    if (o.done || (!o.recurring && done(o.e))) continue;
    const ts = prepTasks(o.e.id, o.recurring ? o.key : null);
    if (ts.some((x) => !done(x))) cards.push({ e: o.e, key: o.recurring ? o.key : null, start: o.start, ts });
  }
  for (const i of S.items) if (i.type === 'thing' && i.date && !done(i) && i.date.slice(0, 10) > fromDay && i.date.slice(0, 10) <= lim && prepTasks(i.id).some((x) => !done(x))) cards.push({ e: i, key: null, start: i.date, ts: prepTasks(i.id) });
  return cards.sort((a, b) => a.start.localeCompare(b.start)).map((c) => `<div class="prep">
      <div class="prep-h" data-id="${c.e.id}" ${c.key ? `data-occ="${c.key}"` : ''} data-act="edit"><span>${icon('bag', 17)}<b>${esc(c.e.title)}</b></span><span class="chip soon">${esc(fmtDate(c.start))}</span></div>
      ${c.ts.map((x) => `<label class="pitem ${done(x) ? 'done' : ''}" data-id="${x.id}"><input type="checkbox" data-act="taskCheck" ${done(x) ? 'checked' : ''}><span>${esc(x.title)}</span></label>`).join('')}
    </div>`).join('');
}

function viewHome() {
  const d = S.day;
  ensureEvents(addDays(weekStart(d), -1), addDays(weekStart(d), 15));
  const errs = S.eventErrors.map((e) => `<p class="warn small">${esc(e)}</p>`).join('');
  const { timed, allday } = dayEntries(d);
  const t = today();
  const dd = new Date(d + 'T12:00:00');
  const pills = allday.length ? `<div class="pills">${allday.map((e) => `<button class="pill-ev" data-ev="${S.events.indexOf(e)}" data-act="extEvent" style="--bc:${esc(e.color || 'var(--cal)')}">${esc(e.title)}</button>`).join('')}</div>` : '';
  const sp = specialOn(d);
  const spb = sp.length ? `<div class="sp-banner"${spAttr(d)}>${sp.map((x) => `<span>${spIcon(x)} ${esc(x.title)}${x.label ? ` <b>${esc(x.label)}</b>` : ''}${x.time ? ` <small>${esc(fmtTime(x.time))}</small>` : ''}</span>`).join('')}</div>` : '';
  const head = `<div class="ncal-h dayh"><h2 class="ncal-t">${esc(dd.toLocaleDateString(undefined, { weekday: 'long' }))} <span>${esc(dd.toLocaleDateString(undefined, { month: 'long', day: 'numeric', year: dd.getFullYear() !== new Date().getFullYear() ? 'numeric' : undefined }))}</span></h2><div class="ncal-nav"><button class="btn sm ghost" data-act="dayShift" data-n="-1" aria-label="Previous day">‹</button><button class="btn sm ghost ${d === t ? 'on' : ''}" data-act="pickDay" data-d="${t}">Today</button><button class="btn sm ghost" data-act="dayShift" data-n="1" aria-label="Next day">›</button></div></div>`;
  return `<div class="dayv">${head}${spb}${pills}${stream(timed, d) || `<p class="empty center">Nothing ${d === t ? 'today' : 'on this day'}</p>`}${errs}</div>`;
}
const anRows = (xs) => (xs.length ? `<div class="list">${xs.sort((a, b) => (a.o?.start || a.it.date || '').localeCompare(b.o?.start || b.it.date || '')).map((x) => (x.o?.recurring ? occListRow(x.o) : row(x.it, { showKind: true }))).join('')}</div>` : '');

// ---------- tasks: every open task by due date ----------
function nextOcc(e) {
  const t = today();
  const os = occurrences([e], addDays(t, -14), addDays(t, 60), S.forms).filter((o) => !o.done && !(e.type === 'task' && coverTasks(e, o.key).length));
  return os.find((o) => o.start.slice(0, 10) >= t) || os[os.length - 1] || null;
}
function viewTasks() {
  const t = today();
  const cat = S.cat || 'all';
  const keep = (x) => cat === 'all' || areaOf(x) === cat;
  const rows = [];
  for (const i of S.items) {
    if (i.type !== 'task' || fk(i) === 'shop' || !keep(i)) continue;
    if (i.rrule) { const o = nextOcc(i); if (o) rows.push({ d: o.start, html: occListRow(o) }); continue; }
    if (done(i)) continue;
    rows.push({ d: i.date || '', html: row(i, { showKind: true }) });
  }
  const wkEnd = addDays(weekStart(t), 6);
  const groups = [['<span class="late-t">Overdue</span>', (d) => d && d.slice(0, 10) < t], ['Today', (d) => d && d.slice(0, 10) === t], ['Tomorrow', (d) => d && d.slice(0, 10) === addDays(t, 1)],
    ['This week', (d) => d && d.slice(0, 10) <= wkEnd], ['Later', (d) => !!d], ['No date', () => true]];
  const used = new Set();
  const out = groups.map(([h, test]) => {
    const g = rows.filter((r) => !used.has(r) && test(r.d)).sort((a, b) => a.d.localeCompare(b.d));
    g.forEach((r) => used.add(r));
    return g.length ? section(h, `<div class="list">${g.map((r) => r.html).join('')}</div>`) : '';
  }).join('');
  const cats = `<div class="cats">${[['all', 'All'], ...areaList().filter((a) => !['goals'].includes(a.key) && !a.query).map((a) => [a.key, a.label])].map(([k, l]) => `<button class="${cat === k ? 'on' : ''}" data-act="setCat" data-c="${k}">${k !== 'all' ? `<i style="background:${colorOf(k)}"></i>` : ''}${esc(l)}</button>`).join('')}</div>`;
  return cats + (out ? `<div class="tk-cols">${out}</div>` : empty('Nothing to do.'));
}
const areaHref = (k) => (BUILTIN.has(k) ? k : 't/' + k.split('/').map(encodeURIComponent).join('/'));

const ring = (frac, label, color) => `<div class="ring" ${color ? `style="--rc:${color}"` : ''}><svg viewBox="0 0 36 36"><circle cx="18" cy="18" r="15" class="rt"/>${frac > 0 ? `<circle cx="18" cy="18" r="15" class="rv" stroke-dasharray="${(Math.min(1, frac) * 94.2).toFixed(1)} 94.2" transform="rotate(-90 18 18)"/>` : ''}</svg><b>${label}</b></div>`;
function overview(d, onlyTiles = false) {
  const t = today();
  const lifts = of('lift');
  const logged = lifts.some((l) => l.date === d);
  const ws = weekStart(d);
  const weekLifts = new Set(lifts.filter((l) => l.date >= ws && l.date <= addDays(ws, 6)).map((l) => l.date)).size;
  const planned = Array.from({ length: 7 }, (_, i) => addDays(ws, i)).filter((x) => gymOn(x)).length || 4;
  const ses = sessionFor(d);
  const g = gymOn(d);
  const ready = of('meal').filter((m) => !mealStatus(m).missing.length).length;
  const soon = of('pantry').filter((i) => i.status === 'in' && i.date && daysBetween(d, i.date) <= 3).sort(sortDate);
  const st = ['applied', 'oa', 'interview', 'offer'];
  const counts = st.map((s) => of('application').filter((a) => a.status === s).length);
  const maxc = Math.max(1, ...counts);
  const jobsUp = of('interview').filter((e) => !done(e) && e.date >= d).sort(sortDate);
  const due = of('assignment').filter((a) => !done(a) && a.date && a.date.slice(0, 10) >= d && a.date.slice(0, 10) <= addDays(d, 7)).sort(sortDate);
  const { timed, anytime } = dayEntries(d);
  const count = timed.length + anytime.length;
  const hero = d === t ? nextUp() : '';
  const heroAlt = !hero ? `<div class="nextup" style="--c:var(--ink)"><span class="nu-k">${esc(fmtDate(d))}</span><span class="nu-t">${count ? `${count} thing${count > 1 ? 's' : ''}` : 'Nothing planned'}</span><span class="nu-s">${timed.length ? esc(timed.sort((a, b) => a.start.localeCompare(b.start))[0].title) + ' first' : ''}</span></div>` : '';
  const goals = of('goal').filter((x) => !done(x)).slice(0, 4);
  const goalStrip = goals.length ? `<a class="gstrip" href="#/goals">${goals.map((x) => { const p = goalProgress(x); return `<span class="gs"><span class="gs-t">${esc(x.title)}</span><span class="gbar"><span style="width:${p.pct}%"></span></span></span>`; }).join('')}</a>` : `<a class="gstrip empty-g" href="#/goals">Set goals ›</a>`;
  const cal = calToday(d);
  const projs = of('project').filter((p) => !done(p));
  const projTasks = projs.flatMap((p) => childrenOf(p.id).filter((x) => x.type === 'task' && !done(x)));
  const tiles = {
    gym: `<a class="bx" href="#/gym"><span class="bk"><i style="background:var(--gym)"></i>Gym</span>${ring(weekLifts / planned, logged ? 'Done' : g && ses ? esc(gym().short?.[ses] || sesName(ses)) : 'Rest')}<span class="bs">${weekLifts}/${planned} this week</span></a>`,
    food: `<a class="bx" href="#/food"><span class="bk"><i style="background:var(--food)"></i>Food</span>${ring(cal.kcal / cal.target, `${Math.abs(cal.target - cal.kcal)}`, cal.kcal > cal.target ? 'var(--late)' : 'var(--food)')}<span class="bs">${cal.kcal ? `kcal ${cal.kcal > cal.target ? 'over' : 'left'} · ${cal.protein}/${cal.ptarget}g protein` : `kcal to eat · ${ready} recipes ready`}</span><span class="bchips2">${soon.slice(0, 2).map((i) => `<span>${esc(i.title)} · ${Math.max(0, daysBetween(d, i.date))}d</span>`).join('')}</span></a>`,
    jobs: `<a class="bx" href="#/jobs"><span class="bk"><i style="background:var(--jobs)"></i>Jobs</span><span class="bars">${counts.map((c, i) => `<span style="height:${Math.max(6, (c / maxc) * 100)}%;opacity:${1 - i * 0.18}"></span>`).join('')}</span><span class="bs">${counts[0]} applied · ${counts[1]} OA · ${counts[2]} interview</span>${jobsUp[0] ? `<span class="bs strong">${esc(jobsUp[0].data.type || 'Interview')}: ${esc(jobsUp[0].title)} ${esc(fmtDate(jobsUp[0].date))}</span>` : `<span class="bs">${of('person').filter((p) => !done(p)).length} people to reach</span>`}</a>`,
    school: `<a class="bx" href="#/school"><span class="bk"><i style="background:var(--school)"></i>School</span><span class="bv">${due.length} due</span><span class="bs">${due.slice(0, 2).map((a) => `${esc(a.title)} ${esc(fmtDate(a.date).split(' ')[0])}`).join(' · ') || 'next 7 days'}</span></a>`,
    projects: `<a class="bx" href="#/projects"><span class="bk"><i style="background:var(--projects)"></i>Projects</span><span class="bv">${projs.filter((p) => p.status === 'active').length} active</span><span class="bs">${projTasks.length} open task${projTasks.length === 1 ? '' : 's'}${projs[0]?.data.next ? ' · next: ' + esc(projs.find((p) => p.status === 'active')?.data.next || '') : ''}</span></a>`,
    social: `<a class="bx" href="#/social"><span class="bk"><i style="background:var(--social)"></i>Social</span><span class="bv">${hangoutsSince(ws, addDays(ws, 6))}/${({ ...DEFAULT_TARGETS, ...(S.settings.targets || {}) }).hangouts}</span><span class="bs">hangouts this week${of('friend').filter((f) => nextCheckin(f) && nextCheckin(f).slice(0, 10) <= d).length ? ` · ${of('friend').filter((f) => nextCheckin(f) && nextCheckin(f).slice(0, 10) <= d).length} to check in` : ''}</span></a>`,
  };
  const custom = areaList().filter((a) => !tiles[a.key] && !['goals', 'places'].includes(a.key)).map((a) => {
    if (a.query) { const m = viewItems(a.key).filter((x) => !done(x)); return `<a class="bx" href="#/${areaHref(a.key)}"><span class="bk"><i style="background:${colorOf(a.key)}"></i>${esc(a.label)}</span><span class="bv">${m.length}</span><span class="bs">${esc(m.slice(0, 2).map((x) => x.title).join(' · ') || 'nothing matches')}</span></a>`; }
    const open = S.items.filter((x) => hasTag(x, a.key) && x.type === 'task' && !done(x)).length;
    const up = occurrences(S.items.filter((x) => hasTag(x, a.key)), d, addDays(d, 7), S.forms).length;
    return `<a class="bx" href="#/${areaHref(a.key)}"><span class="bk"><i style="background:${colorOf(a.key)}"></i>${esc(a.label)}</span><span class="bv">${open} open</span><span class="bs">${up} event${up === 1 ? '' : 's'} this week</span></a>`;
  });
  const order = areaList().map((a) => tiles[a.key]).filter(Boolean);
  if (onlyTiles) return tiles;
  return `${hero || heroAlt}
    ${goalStrip}
    <div class="bento">${[...order, ...custom].join('')}</div>
    ${prepCard(d)}`;
}

function relTime(local) {
  const mins = Math.round((new Date(local) - new Date()) / 60000);
  if (mins < 1) return 'now';
  if (mins < 60) return `in ${mins} min`;
  if (mins < 60 * 24) return `in ${Math.floor(mins / 60)}h${mins % 60 ? ' ' + (mins % 60) + 'm' : ''}`;
  return fmtDate(local);
}
function nextUp() {
  const now = localIso(new Date());
  const t = today();
  const cands = [];
  for (const d of [t, addDays(t, 1)]) for (const e of dayEntries(d).timed) if (e.start > now && !e.done) cands.push(e);
  cands.sort((a, b) => a.start.localeCompare(b.start));
  const first = cands[0];
  if (!first) return '';
  let end = first.end > first.start ? first.end : addMinutes(first.start, 30);
  const group = [];
  for (const c of cands) if (c.start < end || c.start === first.start) { group.push(c); const ce = c.end > c.start ? c.end : addMinutes(c.start, 30); if (ce > end) end = ce; }
  const col = (e) => (e.type === 'ext' && e.color ? e.color : colorOf(e.area));
  const lb = (e) => { const t = e.loc ? leaveText(e.start, e.loc) : ''; return t ? ` · ${esc(t)}` : ''; };
  if (group.length === 1) {
    return `<div class="nextup" ${entryAttrs(first)} style="--c:${col(first)}"><span class="nu-k">Next up · ${esc(relTime(first.start))}</span><span class="nu-t">${esc(first.title)}</span><span class="nu-s">${esc(fmtDate(first.start))}${first.loc ? ' · ' + esc(first.loc) : ''}${lb(first)}</span></div>`;
  }
  const same = group.every((g) => g.start === first.start);
  return `<div class="nextup multi"><span class="nu-k">Next up · ${esc(relTime(first.start))} · ${group.length} ${same ? 'at once' : 'overlapping'}</span>
    ${group.map((g) => `<div class="nu-item" ${entryAttrs(g)}><i style="background:${col(g)}"></i><span class="nu-it">${esc(g.title)}</span><span class="nu-is">${esc(fmtTime(g.start.slice(11, 16)))}${g.end > g.start ? '–' + esc(fmtTime(g.end.slice(11, 16))) : ''}${g.loc ? ' · ' + esc(g.loc) : ''}${lb(g)}</span></div>`).join('')}</div>`;
}

// Special days (anniversaries, birthdays, holidays) come from settings.special_days:
// [{title, date: 'YYYY-MM-DD' (year 0000 = no count), time?, repeat: 'yearly'|'monthly', kind, color?}]
const isLeap = (y) => (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;
const SP_RANK = { anniversary: 0, birthday: 1, holiday: 2 };
const spCache = new Map();
function specialOn(d) {
  const list = S.settings.special_days || [];
  const ck = d + ':' + list.length + ':' + (S.spVer || 0);
  if (spCache.has(ck)) return spCache.get(ck);
  const [y, m, dd] = d.split('-').map(Number);
  const last = new Date(y, m, 0).getDate();
  const out = [];
  for (const s of list) {
    if (!s || !/^\d{4}-\d{2}-\d{2}$/.test(s.date || '')) continue;
    const [sy, sm, sd] = s.date.split('-').map(Number);
    if (sy && d < s.date) continue;
    let hit = false, label = '';
    if (s.repeat === 'monthly') {
      hit = dd === Math.min(sd, last);
      const n = (y - sy) * 12 + (m - sm);
      if (hit && sy && n) label = n % 12 === 0 ? `${n / 12} year${n > 12 ? 's' : ''}` : `${n} month${n > 1 ? 's' : ''}`;
    } else {
      hit = m === sm && (dd === sd || (sm === 2 && sd === 29 && !isLeap(y) && dd === 28));
      if (hit && sy && y > sy) label = s.kind === 'birthday' ? `turns ${y - sy}` : `${y - sy} year${y - sy > 1 ? 's' : ''}`;
    }
    if (hit) out.push({ ...s, kind: s.kind || 'holiday', label });
  }
  out.sort((a, b) => (SP_RANK[a.kind] ?? 3) - (SP_RANK[b.kind] ?? 3));
  spCache.set(ck, out);
  return out;
}
const spIcon = (x) => ({ anniversary: '♥', birthday: '🎂' }[x.kind] || '✦');
const spAttr = (d, css = '') => { const x = specialOn(d)[0], c = x && /^#[0-9a-f]{3,8}$/i.test(x.color || '') ? `--sp:${x.color};` : '', st = c + css; return (x ? ` data-sp="${esc(x.kind)}"` : '') + (st ? ` style="${st}"` : ''); };
const spShort = (x) => (x.kind === 'anniversary' && x.label ? x.label : x.title);
function isoWeek(ymd) {
  const d = new Date(ymd + 'T12:00:00');
  d.setDate(d.getDate() + 3 - ((d.getDay() + 6) % 7));
  const w1 = new Date(d.getFullYear(), 0, 4, 12);
  return 1 + Math.round(((d - w1) / 864e5 - 3 + ((w1.getDay() + 6) % 7)) / 7);
}

// ---------- next up: one line per area with the thing that most needs attention ----------
const NU_AREAS = ['school', 'jobs', 'social', 'food', 'gym', 'projects'];
const NU_DAYS = 60;
// Outside-calendar events for the next-up window, kept apart from S.events (whose indexes the month chips use).
function nuExt(from, to) {
  const ck = from + ':' + S.ics.length;
  if (S.nuExtK === ck) return S.nuExtV;
  const a = ICAL.Time.fromJSDate(new Date(from + 'T00:00:00'), true), b = ICAL.Time.fromJSDate(new Date(to + 'T23:59:59'), true);
  const out = [];
  for (const { c, comp } of S.ics) { try { out.push(...expand(comp, a, b).filter((e) => !hiddenEv(e.title, e.start)).map((e) => ({ ...e, cal: c.name }))); } catch {} }
  S.nuExtK = ck; S.nuExtV = out;
  return out;
}
// The earliest open thing that has to happen first: prep tasks linked "before" it (this occurrence
// or the whole series), the task a work session is for and that task's prep, and open subtasks.
function nuPrereq(it, key) {
  if (!it) return null;
  const xs = [...prepTasks(it.id, key), ...(key ? prepTasks(it.id) : [])];
  const par = fk(it) === 'session' ? parentOf(it, 'session-of') : null;
  if (par) xs.push(...prepTasks(par.id));
  if (it.type === 'task') xs.push(...childrenOf(it.id).filter((x) => x.type === 'task'));
  const open = xs.filter((x) => x && x.id !== it.id && !done(x));
  open.sort((a, b) => (a.date || '9999').localeCompare(b.date || '9999'));
  return open[0] || null;
}
function nextUpList() {
  const t = today(), now = localIso(new Date()), to = addDays(t, NU_DAYS);
  const partner = String(S.settings.partner || '').trim().toLowerCase();
  const isDate = (title) => /\bdate\b/i.test(title); // a date, not every plan that mentions her
  const C = [];
  const add = (c) => C.push(c);
  const occs = occurrences(S.items, t, to, S.forms).filter((o) => !o.done && o.end >= now);
  // Tasks with a due date (and the first upcoming work session, when that comes sooner).
  for (const it of S.items) {
    if (it.type !== 'task' || it.rrule || done(it) || fk(it) === 'shop') continue;
    const a = areaOf(it);
    if (!NU_AREAS.includes(a)) continue;
    const ses = sessionsOf(it.id).find((x) => !done(x) && x.date && x.date >= now.slice(0, 10));
    if (!it.date && !ses && !(a === 'projects' && /\bPR\b/.test(it.title))) continue;
    let w = a === 'school' ? importance(it.title, it.minutes) : a === 'jobs' ? (fk(it) === 'application' ? 3 : /^(DM|follow up)\b/i.test(it.title) ? 0.5 : importance(it.title)) : 1.5;
    if (a === 'jobs' && /\b(OA|HackerRank|interview|assessment)\b/i.test(it.title)) w = 3;
    if (repeatsAfter(it)) w = 0.5; // routine chores ("Apply to jobs" every 2 days) never outrank a real deadline
    // Only the big things worth a heads-up: no readings, DMs, follow-ups or routine chores; social is dates and special days only.
    if (a === 'social' || ((a === 'school' || a === 'jobs') && w < 2)) continue;
    const when = ses && (!it.date || ses.date < it.date) ? ses.date : it.date || null;
    add({ area: a, it, when, w, verb: when && when === it.date ? (fk(it) === 'pantry' ? 'use by' : 'due') : when ? '' : '', sub: !when ? (it.status === 'doing' ? 'waiting on review' : '') : ses && when === ses.date && it.date ? `due ${fmtDate(it.date)}` : '' });
  }
  // Events: exams, interviews and chats, dates, gym sessions, cook and shop sessions.
  for (const o of occs) {
    const it = o.e, a = areaOf(it), f = fk(it), title = occTitle(o);
    if (f === 'class') continue;
    if (isDate(title) && !/\bupdate/i.test(title)) { add({ area: 'social', it, key: o.recurring ? o.key : null, when: o.start, w: 3, title }); continue; }
    if (a === 'school' && f !== 'session' && importance(title) >= 3) add({ area: 'school', it, key: o.recurring ? o.key : null, when: o.start, w: importance(title), title });
    else if (a === 'jobs' && (f === 'interview' || f === 'chat')) add({ area: 'jobs', it, key: o.recurring ? o.key : null, when: o.start, w: f === 'interview' ? 3 : 2, title });
    else if (f === 'gym' && !/\bwalk\b/i.test(title)) add({ area: 'gym', it, key: o.recurring ? o.key : null, when: o.start, w: 1, title, sub: it.data?.location || '' });
    else if (a === 'food' && !o.recurring && !/\b(eat|breakfast|lunch|dinner|snack)\b/i.test(title)) add({ area: 'food', it, when: o.start, w: 2, title, cook: /\b(cook|bake|meal prep|make)\b/i.test(title) });
    else if (a === 'projects' && f !== 'session') add({ area: 'projects', it, key: o.recurring ? o.key : null, when: o.start, w: 1.5, title });
  }
  // Outside calendars: dates and exams.
  for (const e of nuExt(t, to)) {
    if (e.start < now.slice(0, 10)) continue;
    if (isDate(e.title)) add({ area: 'social', ext: e, when: e.allDay ? e.start.slice(0, 10) : e.start, w: 3, title: e.title });
    else if (/\b(final|exam|midterm)\b/i.test(e.title)) add({ area: 'school', ext: e, when: e.allDay ? e.start.slice(0, 10) : e.start, w: 4, title: e.title });
  }
  // Special days: anniversaries, birthdays, holidays.
  for (let i = 0; i <= NU_DAYS; i++) {
    const d = addDays(t, i);
    for (const x of specialOn(d)) {
      if (x.kind === 'holiday' && !/valentine/i.test(x.title)) continue;
      const w = x.kind === 'anniversary' ? 2 : x.kind === 'birthday' ? (partner && x.title.toLowerCase().includes(partner) ? 2 : 1.5) : 1;
      add({ area: 'social', sp: x, d, when: x.time ? `${d}T${x.time}` : d, w, title: x.title + (x.label ? ` · ${x.label}` : ''), icon: spIcon(x) });
    }
  }
  // Food on hand that runs out soonest.
  for (const it of of('pantry')) if (!done(it) && it.date) add({ area: 'food', it, when: it.date, w: 1.5, verb: 'use by' });
  // Projects with a milestone date or a written next step.
  for (const it of of('project')) if (!done(it) && (it.date || it.data?.next)) add({ area: 'projects', it, when: it.date || null, w: 1.5, sub: it.date ? (it.data?.next || '') : it.data.next });
  const best = rankNext(C, now, NU_DAYS);
  const shopSoon = of('shop').filter((x) => !done(x) && x.data?.priority === 'soon');
  return NU_AREAS.filter((a) => best[a]).map((a) => {
    const c = best[a];
    const pre = c.it && nuPrereq(c.it, c.key);
    if (pre) return { ...c, pre };
    if (c.cook && shopSoon.length) return { ...c, buy: shopSoon.length };
    return c;
  });
}
function nuWhen(c) {
  if (!c.when) return c.sub || '';
  if (c.days < 0) { const n = Math.max(1, Math.round(-c.days)); return `${c.verb ? c.verb + ' ' : ''}${fmtDate(c.when)} · ${n} day${n > 1 ? 's' : ''} late`; }
  const n = Math.round(c.days);
  return `${c.verb ? c.verb + ' ' : ''}${fmtDate(c.when)}${n >= 2 ? ` · ${n} days` : ''}`;
}
function nextUpStrip(where) {
  const list = nextUpList();
  if (!list.length) return '';
  if (S.nuClosed == null) { try { S.nuClosed = localStorage.getItem('life.nuClosed') === '1'; } catch { S.nuClosed = false; } }
  const closed = false; // always shown
  const line = (c) => {
    const main = c.title || c.it?.title || '';
    let attrs, title = main, when = nuWhen(c), sub = c.when && c.sub ? c.sub : '', pre = '';
    if (c.pre) { title = c.pre.title; when = c.pre.date ? fmtDate(c.pre.date) : 'first'; pre = `for ${main}`; attrs = `data-id="${c.pre.id}" data-act="edit"`; }
    else if (c.buy) { title = `Buy ${c.buy} item${c.buy > 1 ? 's' : ''}`; when = 'first'; pre = `for ${main}`; attrs = `data-act="go" data-href="#/food"`; }
    else if (c.it) attrs = `data-id="${c.it.id}"${c.key ? ` data-occ="${c.key}"` : ''} data-act="edit"`;
    else attrs = `data-act="pickDay" data-d="${(c.d || c.when || today()).slice(0, 10)}" data-home="1"`;
    const late = c.days != null && c.days < 0 && !c.pre && !c.buy;
    return `<button type="button" class="nx ${late ? 'late' : ''}" style="--c:${colorOf(c.area)}" ${attrs}><span class="nx-a"><i class="nc-dot"></i>${esc(areaLabel(c.area))}</span><span class="nx-t">${c.icon && !c.pre ? `${c.icon} ` : ''}${esc(title)}</span><span class="nx-w">${esc(when)}</span>${pre || sub ? `<span class="nx-p">${esc(pre || sub)}</span>` : ''}</button>`;
  };
  return `<section class="nx-s ${where} ${closed ? 'closed' : ''}"><h3 class="nx-h">Next up</h3>${closed ? '' : `<div class="nx-l">${list.map(line).join('')}</div>`}</section>`;
}

// Notion-style month: every item listed in its day, colored by area. Drag a chip to another day.
function viewCalendar() {
  const t = today();
  S.calMonth ||= S.day.slice(0, 7);
  const [y, m] = S.calMonth.split('-').map(Number);
  const gridStart = weekStart(`${S.calMonth}-01`);
  const weeks = addDays(gridStart, 35).slice(0, 7) > S.calMonth ? 5 : 6;
  const days = Array.from({ length: weeks * 7 }, (_, i) => addDays(gridStart, i));
  ensureEvents(days[0], days.at(-1));
  const label = new Date(y, m - 1, 1).toLocaleDateString(undefined, { month: 'long' });
  const chip = (x) => {
    const col = x.color || colorOf(x.area);
    const tm = x.time ? `<span class="nc-tm">${esc(fmtTime(x.time).replace(':00', ''))}</span>` : '';
    return `<div class="nc ${x.done ? 'done' : ''} ${x.task ? 'task' : ''}" style="--c:${col}" ${x.attrs} ${x.drag ? `data-drag="${x.drag}"` : ''}>${x.task ? '<i class="nc-ck"></i>' : '<i class="nc-dot"></i>'}${tm}<span class="nc-t">${esc(x.title)}</span></div>`;
  };
  const cells = days.map((d) => {
    const { timed, anytime, allday } = dayEntries(d);
    const xs = [
      ...allday.map((e) => ({ title: e.title, area: 'events', color: e.color, attrs: `data-ev="${S.events.indexOf(e)}" data-act="extEvent"` })),
      ...timed.filter((e) => !e.gym || true).sort((a, b) => a.start.localeCompare(b.start)).map((e) => ({ title: e.title, area: e.area, color: e.type === 'ext' ? e.color : null, time: e.start.slice(11, 16), done: e.done, attrs: entryAttrs(e), drag: e.it && !e.it.rrule ? `item:${e.it.id}` : e.o?.recurring ? `occ:${e.it.id}:${e.o.key}` : null })),
      ...anytime.filter((x) => x.it.type === 'task' || x.it.date).map((x) => ({ title: x.it.title, area: x.area, task: x.it.type === 'task', done: x.o?.recurring ? x.o.done : done(x.it), attrs: `data-id="${x.it.id}"${x.o?.recurring ? ` data-occ="${x.o.key}"` : ''} data-act="edit"`, drag: !x.it.rrule ? `item:${x.it.id}` : null })),
    ];
    const max = 99; // the cell scrolls
    const cls = [d.slice(0, 7) !== S.calMonth && 'other', d === t && 'today', ['SA', 'SU'].includes(dowOf(d)) && 'wkend'].filter(Boolean).join(' ');
    const sp = specialOn(d);
    const wkb = dowOf(d) === 'MO' ? `<button class="ncw" data-act="goWeek" data-d="${d}" aria-label="Week of ${esc(fmtDate(d))}"><span>W${isoWeek(d)}</span></button>` : '';
    return `${wkb}<div class="ncd ${cls}" data-d="${d}"${spAttr(d)}><div class="ncd-h"><button class="ncd-n" data-act="pickDay" data-d="${d}" data-home="1">${Number(d.slice(8))}</button>${sp.length ? `<span class="sp-l" title="${esc(sp.map((x) => x.title + (x.label ? ' · ' + x.label : '')).join(', '))}">${spIcon(sp[0])}<span>${esc(spShort(sp[0]))}</span></span>` : ''}<button class="ncd-add" data-act="calAdd" data-d="${d}" aria-label="Add on ${esc(fmtDate(d))}">+</button></div>
      <div class="ncd-l">${xs.slice(0, max).map(chip).join('')}${xs.length > max ? `<button class="nc-more" data-act="pickDay" data-d="${d}" data-home="1">+${xs.length - max} more</button>` : ''}</div></div>`;
  }).join('');
  return `<div class="ncal">
    <div class="ncal-h"><h2 class="ncal-t">${esc(label)} <span>${y}</span></h2><div class="ncal-nav"><button class="btn sm ghost" data-act="calnav" data-n="-1" aria-label="Previous month">‹</button><button class="btn sm ghost" data-act="calToday">Today</button><button class="btn sm ghost" data-act="calnav" data-n="1" aria-label="Next month">›</button></div></div>
    ${nextUpStrip('month')}
    <div class="ncal-w"><span class="ncw-h"></span>${['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map((x) => `<span>${x}</span>`).join('')}</div>
    <div class="ncal-g">${cells}</div>
  </div>`;
}

// ---------- week: the day timeline, seven days side by side ----------
const WK_H = 64; // px per hour
// Side-by-side lanes for events that overlap, like any calendar's week view.
function wkLanes(timed, ymd) {
  const xs = timed.map((e) => {
    const a = minOf(e.start), b = e.end.slice(0, 10) > ymd ? 24 * 60 : e.end < e.start ? a : minOf(e.end);
    return { e, a, b: Math.max(b, a + 15) };
  }).sort((x, y) => x.a - y.a || y.b - x.b);
  const out = [];
  let group = [], gEnd = -1;
  const flush = () => {
    const lanes = [];
    for (const x of group) { let c = lanes.findIndex((end) => end <= x.a); if (c < 0) { c = lanes.length; lanes.push(0); } lanes[c] = x.b; x.c = c; }
    for (const x of group) x.n = lanes.length;
    out.push(...group); group = [];
  };
  for (const x of xs) { if (group.length && x.a >= gEnd) flush(); group.push(x); gEnd = Math.max(gEnd, x.b); }
  if (group.length) flush();
  return out;
}
function viewWeek() {
  const ws = weekStart(S.day || today()), t = today(), now = localIso(new Date());
  const days = Array.from({ length: 7 }, (_, i) => addDays(ws, i));
  ensureEvents(addDays(ws, -1), addDays(ws, 8));
  const per = days.map((d) => ({ d, ...dayEntries(d) }));
  // Same chip as the month grid.
  const chip = (x) => {
    const col = x.color || colorOf(x.area);
    const tm = x.time ? `<span class="nc-tm">${esc(fmtTime(x.time).replace(':00', ''))}</span>` : '';
    return `<div class="nc ${x.done ? 'done' : ''} ${x.task ? 'task' : ''}" style="--c:${col}" ${x.attrs} ${x.drag ? `data-drag="${x.drag}"` : ''} title="${esc(x.title)}">${x.task ? '<i class="nc-ck"></i>' : '<i class="nc-dot"></i>'}${tm}<span class="nc-t">${esc(x.title)}</span></div>`;
  };
  const timedChip = (e) => chip({ title: e.title, area: e.area, color: e.type === 'ext' ? e.color : null, time: e.start.slice(11, 16), done: e.done, attrs: entryAttrs(e), drag: e.it && !e.it.rrule ? `item:${e.it.id}` : e.o?.recurring ? `occ:${e.it.id}:${e.o.key}` : null });
  const anyChips = (p) => [
    ...p.allday.map((e) => chip({ title: e.title, area: 'events', color: e.color, attrs: `data-ev="${S.events.indexOf(e)}" data-act="extEvent"` })),
    ...p.anytime.filter((x) => x.it.type === 'task' || x.it.date).map((x) => chip({ title: x.it.title, area: x.area, task: x.it.type === 'task', done: x.o?.recurring ? x.o.done : done(x.it), attrs: `data-id="${x.it.id}"${x.o?.recurring ? ` data-occ="${x.o.key}"` : ''} data-act="edit"`, drag: !x.it.rrule ? `item:${x.it.id}` : null })),
  ];
  // Below the day headers: a Google Calendar style time grid, every hour the same height, blocks sized to their length.
  const lanes = per.map((p) => wkLanes(p.timed, p.d));
  const all = lanes.flat();
  const from = 0, to = 24; // the whole day, every hour, even the empty ones
  S.wkFrom = from;
  const H = (to - from) * WK_H;
  const y = (m) => ((m - from * 60) / 60) * WK_H;
  const wkend = (d) => ['SA', 'SU'].includes(dowOf(d));
  const block = (x) => {
    const e = x.e;
    const col = e.type === 'ext' && e.color ? esc(e.color) : colorOf(e.area);
    const top = y(x.a), h = Math.max(18, y(x.b) - top - 2);
    const drag = e.type === 'ext' ? '' : ` data-drag="${e.o?.recurring ? `occ:${e.it.id}:${e.o.key}` : `item:${e.it.id}`}"`;
    const s0 = fmtTime(e.start.slice(11, 16)), s1 = fmtTime(e.end.slice(11, 16));
    const live = e.start.slice(0, 10) === t && e.start <= now && now < e.end;
    const short = h < 40;
    return `<div class="nc wkb ${e.done ? 'done' : ''} ${short ? 'short' : ''} ${live ? 'live' : ''}" style="--c:${col};top:${top.toFixed(1)}px;height:${h.toFixed(1)}px;left:calc(${x.c} * 100% / ${x.n} + 2px);width:calc(100% / ${x.n} - 5px)" ${entryAttrs(e)}${drag} title="${esc(e.title)} · ${esc(s0)}–${esc(s1)}">${short ? `<i class="nc-dot"></i><span class="nc-tm">${esc(s0.replace(':00', ''))}</span><span class="nc-t">${esc(e.title)}</span>` : `<span class="wkb-t" style="-webkit-line-clamp:${Math.max(1, Math.floor((h - 26) / 16))}"><i class="nc-dot"></i>${esc(e.title)}</span><span class="nc-tm">${esc(s0)} – ${esc(s1)}${e.loc ? ' · ' + esc(shortPlace(e.loc)) : ''}</span>`}</div>`;
  };
  const hours = Array.from({ length: to - from }, (_, i) => from + i);
  const hl = (h) => `${h % 12 || 12}${h < 12 ? 'am' : 'pm'}`;
  const gutter = `<div class="wkt-g" style="height:${H}px">${hours.slice(1).map((h) => `<span style="top:${y(h * 60)}px">${hl(h)}</span>`).join('')}</div>`;
  const cols = per.map((p, i) => `<div class="wk-col wkt-c ${p.d === t ? 'today' : ''} ${wkend(p.d) ? 'wkend' : ''}" data-d="${p.d}" data-act="wkAdd"${spAttr(p.d, `height:${H}px`)}>${lanes[i].map(block).join('')}${p.d === t && minOf(now) >= from * 60 && minOf(now) < to * 60 ? `<i class="wk-now" style="top:${y(minOf(now)).toFixed(1)}px"></i>` : ''}</div>`).join('');
  const head = `<span class="ncw-h"></span>${per.map((p) => {
    const dd = new Date(p.d + 'T12:00:00'), sp = specialOn(p.d);
    return `<div class="ncd wkm-dh ${p.d === t ? 'today' : ''} ${wkend(p.d) ? 'wkend' : ''}" data-d="${p.d}"${spAttr(p.d)}><div class="ncd-h"><span class="wkm-dn"><button class="ncd-n" data-act="pickDay" data-d="${p.d}" data-home="1">${dd.getDate()}</button><small>${esc(dd.toLocaleDateString(undefined, { weekday: 'short' }))}</small></span>${sp.length ? `<span class="sp-l" title="${esc(sp.map((x) => x.title + (x.label ? ' · ' + x.label : '')).join(', '))}">${spIcon(sp[0])}<span>${esc(spShort(sp[0]))}</span></span>` : ''}<button class="ncd-add" data-act="calAdd" data-d="${p.d}" aria-label="Add on ${esc(fmtDate(p.d))}">+</button></div><div class="ncd-l">${anyChips(p).join('')}</div></div>`;
  }).join('')}`;
  const a = new Date(ws + 'T12:00:00'), b = new Date(days[6] + 'T12:00:00');
  const f = (d, m) => d.toLocaleDateString(undefined, m ? { month: 'short', day: 'numeric' } : { day: 'numeric' });
  return `<div class="ncal wkv wkm">
    <div class="ncal-h"><h2 class="ncal-t">${esc(f(a, true))} – ${esc(f(b, a.getMonth() !== b.getMonth()))} <span>${b.getFullYear()}</span></h2><div class="ncal-nav"><button class="btn sm ghost" data-act="wkShift" data-n="-7" aria-label="Previous week">‹</button><button class="btn sm ghost" data-act="wkToday">Today</button><button class="btn sm ghost" data-act="wkShift" data-n="7" aria-label="Next week">›</button></div></div>
    <div class="ncal-g wkm-g wkm-head">${head}</div>
    <div class="wkt-s" data-ws="${ws}" data-start="${Math.min(8, ...all.map((x) => Math.floor(x.a / 60)))}"><div class="ncal-g wkm-g">${gutter}${cols}</div></div>
  </div>`;
}
// Keep the week's scroll position across re-renders; on a new week, scroll to now (or 8am) and to the selected day.
function wkScroll(prev) {
  const sc = $('.wkt-s') || $('.wk-s');
  if (!sc) return;
  // The time grid scrolls on its own, under the day headers, and fills the rest of the screen.
  if (sc.classList.contains('wkt-s')) sc.style.maxHeight = Math.max(240, innerHeight - sc.getBoundingClientRect().top - 104) + 'px';
  if (prev && prev.ws === sc.dataset.ws) { sc.scrollTop = prev.top; sc.scrollLeft = prev.left || 0; return; }
  const start = Number(sc.dataset.start ?? 8);
  sc.scrollTop = Math.max(0, (start - (S.wkFrom || 0)) * WK_H - 6);
}
// Minute of the day under a point in a week column, snapped to 15.
function wkMinAt(col, clientY) {
  const r = col.getBoundingClientRect();
  const m = (S.wkFrom || 0) * 60 + ((clientY - r.top) / WK_H) * 60;
  return Math.max(0, Math.min(24 * 60 - 15, Math.round(m / 15) * 15));
}

function openExtEvent(e) {
  if (!e) return;
  sheetForm.innerHTML = `
    <div class="sheet-h"><b>${esc(e.title)}</b><button value="cancel" class="x" aria-label="Close">×</button></div>
    <p class="small muted">${esc(fmtDate(e.start))}${e.location ? ' · ' + esc(e.location) : ''}${e.cal ? ' · ' + esc(e.cal) : ''}</p>
    <button type="button" class="btn wide" data-act="extPrep">Before-you-go list</button>
    <button type="button" class="btn ghost wide" data-act="extSkip">Skip this one (not happening)</button>
    <label>Hide events containing<input id="hide-pat" value="${esc(e.title)}"></label>
    <button type="button" class="btn ghost wide" data-act="extHide">Hide</button>`;
  S.extEv = e;
  showSheet();
}

// ---------- dock (quick add) ----------
const QCHIPS = [['', 'Auto'], ['task', 'Task'], ['event', 'Event'], ['assignment', 'Due'], ['interview', 'Interview'], ['shop', 'Grocery'], ['food', 'Ate'], ['person', 'Person']];
function renderDockChips() {
  const c = $('#qchips');
  if (c) { c.innerHTML = QCHIPS.map(([k, l]) => `<button type="button" class="qchip ${(S.qKind || '') === k ? 'on' : ''}" data-act="qkind" data-k="${k}">${l}</button>`).join(''); fade(c); }
}
function quickCtx() {
  const tags = [...new Set([...Object.keys(S.tags), ...S.items.flatMap((i) => i.tags || [])])];
  return { now: localIso(new Date()), courses: of('course'), projects: of('project'), people: of('person'), tags, form: S.qKind || undefined };
}
// The tag of the page you're on gets added to quick-adds made there.
const pageTag = () => (S.tab === 't' ? (isView(S.tagPath) ? null : S.tagPath) : BUILTIN.has(S.tab) && !['calendar', 'places'].includes(S.tab) ? S.tab : null);
function parseDock(raw) {
  // On Food > Today the dock logs food ("oatmeal 300" = 300 kcal) unless it's clearly a grocery or another form was picked.
  const eating = S.tab === 'food' && (!S.sub || S.sub === 'today') && !S.qKind && !/^\s*(buy|get|grab|pick up)\b/i.test(raw);
  if (eating && !/kcal|cals?\b|calories/i.test(raw)) raw = raw.replace(/(^|\s)(\d{2,4})(?=\s|$)/, '$1$2 kcal');
  const p = parseQuick(raw, eating ? { ...quickCtx(), form: 'food' } : quickCtx());
  if (p.form === 'food' && p.data.kcal == null) {
    const m = of('meal').find((x) => x.title.toLowerCase().includes(p.title.toLowerCase()) || p.title.toLowerCase().includes(x.title.toLowerCase().split(' (')[0]));
    if (m) { p.title = m.title; p.data.kcal = Number(m.data.kcal) || null; p.data.protein = Number(m.data.protein) || null; if (m.data.carbs != null) p.data.carbs = Number(m.data.carbs); if (m.data.fat != null) p.data.fat = Number(m.data.fat); p.parent = { id: m.id, type: 'about' }; }
  }
  const pt = pageTag();
  if (pt && !p.tags.some((t) => hasTag({ tags: [t] }, pt)) && p.type !== 'log') p.tags.push(pt);
  return p;
}
function renderQuickPreview() {
  const inp = $('#qin'), box = $('#qprev');
  if (!inp || !box) return;
  if (!inp.value.trim()) { box.innerHTML = ''; return; }
  const tp = tplFor(inp.value);
  if (tp) { box.innerHTML = `<span class="chip strong">Template</span> <span class="qtitle">${esc(tp.t.title)}</span> ${[...(tp.t.data.before || []).map((x) => 'before: ' + x), ...(tp.t.data.after || []).map((x) => 'after: ' + x)].slice(0, 3).map((x) => `<span class="chip">${esc(x)}</span>`).join(' ')}`; return; }
  const p = parseDock(inp.value);
  const f = S.forms[p.form || p.type];
  const parent = p.parent && byId(p.parent.id);
  box.innerHTML = [
    `<span class="chip strong">${esc(f?.label || p.type)}</span>`,
    `<span class="qtitle">${esc(p.title)}</span>`,
    parent && `<span class="chip">${esc(p.parent.type === 'about' ? '' : 'in ')}${esc(parent.title)}</span>`,
    p.data.type && `<span class="chip">${esc(p.data.type)}</span>`,
    p.data.kcal != null && `<span class="chip">${esc(p.data.kcal)} kcal</span>`,
    ...['protein', 'carbs', 'fat'].map((k) => p.data[k] != null && `<span class="chip">${esc(p.data[k])}g ${k}</span>`),
    p.date && `<span class="chip soon">${esc(p.type === 'log' ? 'now' : fmtDate(p.date))}</span>`,
    p.rrule && `<span class="chip">${esc(describeRule(p.rrule))}</span>`,
    ...p.tags.filter((t) => !(f?.tags || []).includes(t)).map((t) => `<span class="chip">#${esc(t)}</span>`),
    p.prep.length && `<span class="chip">before: ${esc(p.prep.join(', '))}</span>`,
  ].filter(Boolean).join(' ');
}
// "/interview Modular fri 2pm" applies the Interview template to the rest of the line.
const tplFor = (raw) => { const m = raw.match(/^\/(\S+)\s*(.*)$/); if (!m) return null; const t = templates().find((x) => x.title.toLowerCase().replace(/\s+/g, '').startsWith(m[1].toLowerCase())); return t ? { t, rest: m[2] } : null; };
async function applyTemplate(t, saved) {
  const d = saved.date ? saved.date.slice(0, 10) : null;
  for (const [kind, titles] of [['during', t.data.during], ['after', t.data.after]]) for (const title of titles || []) await create({ type: 'task', title, tags: saved.tags, date: d, links: [{ type: kind, to: saved.id }] });
}
async function quickAdd(raw) {
  const tp = tplFor(raw);
  if (tp) {
    const q = parseQuick(tp.rest || tp.t.data.title || tp.t.title, { ...quickCtx(), form: tp.t.data.form || 'task' });
    const tags = [...new Set([...(tp.t.data.tags || []), ...q.tags])];
    const made = await create({ type: q.type, form: q.form, title: tp.rest ? q.title : tp.t.data.title || tp.t.title, date: q.date || S.day, minutes: q.minutes ?? tp.t.data.minutes ?? null, tags, notes: tp.t.data.notes || null, data: { ...q.data, ...(tp.t.data.before?.length ? { prep_lead: 'night' } : {}) }, links: q.parent ? [{ type: q.parent.type, to: q.parent.id }] : [] });
    for (const title of tp.t.data.before || []) await create({ type: 'task', title, tags: made.tags, date: prepFor(made, made.date), links: [{ type: 'before', to: made.id, occ: made.rrule ? made.date?.slice(0, 10) : null }] });
    await applyTemplate(tp.t, made);
    return made;
  }
  const p = parseDock(raw);
  if (!p.date && p.type !== 'thing' && !['shop', 'application', 'assignment'].includes(p.form)) p.date = S.day;
  if (p.type === 'log' && S.day !== today() && p.date) p.date = S.day + p.date.slice(10);
  if (p.prep.length) p.data.prep_lead = 'night';
  const made = await create({ type: p.type, form: p.form, title: p.title, status: p.status, date: p.date, minutes: p.minutes, rrule: p.rrule, tags: p.tags, data: p.data, links: p.parent ? [{ type: p.parent.type, to: p.parent.id }] : [] });
  // "- bring X": prep tasks before it (its first occurrence if it repeats).
  for (const t of p.prep) await create({ type: 'task', title: t, tags: made.tags, date: prepFor(made, made.date), links: [{ type: 'before', to: made.id, occ: made.rrule ? made.date?.slice(0, 10) : null }] });
  return made;
}

// ---------- gym ----------
function nextSession() {
  const order = gym().order;
  const lifts = of('lift').filter((l) => order.includes(l.data.session)).sort(sortDate);
  const last = lifts.at(-1);
  if (!last) return gym().first || order[0];
  if (last.date === today()) return last.data.session;
  return order[(order.indexOf(last.data.session) + 1) % order.length];
}
function lastFor(name) {
  const l = of('lift').filter((x) => x.data.sets?.[name] && x.date < today()).sort(sortDate).at(-1);
  return l ? `${l.data.sets[name]} (${fmtDate(l.date)})` : null;
}
const weighs = () => of('weigh').filter((w) => w.data.lbs).sort(sortDate);
const latestWeight = () => Number(weighs().at(-1)?.data.lbs) || null;
const targets = () => calorieTargets(S.settings.profile, latestWeight());

function weightChart() {
  const ws = weighs();
  if (ws.length < 2) return '';
  const goal = Number(S.settings.profile?.goal) || null;
  const vals = ws.map((w) => Number(w.data.lbs));
  const lo = Math.min(...vals, goal ?? Infinity) - 2, hi = Math.max(...vals) + 2;
  const t0 = new Date(ws[0].date + 'T12:00:00').getTime(), t1 = new Date(ws.at(-1).date + 'T12:00:00').getTime();
  const W = 320, H = 140, L = 34, R = 8, T = 10, B = 22;
  const x = (d) => L + ((new Date(d.slice(0, 10) + 'T12:00:00').getTime() - t0) / Math.max(1, t1 - t0)) * (W - L - R);
  const y = (v) => T + (1 - (v - lo) / (hi - lo)) * (H - T - B);
  const pts = ws.map((w) => `${x(w.date).toFixed(1)},${y(Number(w.data.lbs)).toFixed(1)}`).join(' ');
  const ticks = [lo + 2, (lo + hi) / 2, hi - 2].map((v) => Math.round(v));
  const grid = ticks.map((v) => `<line x1="${L}" x2="${W - R}" y1="${y(v)}" y2="${y(v)}" class="grid"/><text x="${L - 6}" y="${y(v) + 3}" class="axis" text-anchor="end">${v}</text>`).join('');
  const goalLine = goal ? `<line x1="${L}" x2="${W - R}" y1="${y(goal)}" y2="${y(goal)}" class="goal"/><text x="${W - R}" y="${y(goal) - 4}" class="axis" text-anchor="end">goal ${goal}</text>` : '';
  const dots = ws.map((w) => `<circle cx="${x(w.date)}" cy="${y(Number(w.data.lbs))}" r="4" class="pt"/><circle cx="${x(w.date)}" cy="${y(Number(w.data.lbs))}" r="14" class="hit" data-tip="${esc(fmtDate(w.date))}: ${esc(w.data.lbs)} lb"/>`).join('');
  return `<svg viewBox="0 0 ${W} ${H}" class="chart" role="img" aria-label="Weight over time">${grid}${goalLine}
    <text x="${L}" y="${H - 6}" class="axis">${esc(fmtDate(ws[0].date))}</text><text x="${W - R}" y="${H - 6}" class="axis" text-anchor="end">${esc(fmtDate(ws.at(-1).date))}</text>
    <polyline points="${pts}" class="line"/>${dots}</svg>`;
}

function viewGym() {
  const g = gym();
  const t = S.day || today();
  const logToday = of('lift').filter((l) => l.date === t);
  S.sub ||= 'today';
  const tabs = subtabs([['today', t === today() ? 'Today' : fmtDate(t)], ['body', 'Weight'], ['plan', 'Plan'], ['log', 'History']]);

  if (S.sub === 'today') {
    const gd = gymOn(t);
    const loggedLift = logToday.find((l) => g.order.includes(l.data.session));
    const forced = S.forceSession || (loggedLift && !gd ? loggedLift.data.session : null);
    const sess = forced || sessionFor(t) || nextSession();
    let card;
    if (gd || [...g.order, ...(g.extra || [])].includes(forced)) {
      const exs = g.sessions[sess] || [];
      const doneLift = logToday.find((l) => l.data.session === sess);
      card = `<section><h2>${esc(sesName(sess))} <span class="muted">· ${esc(sesAbout(sess))}</span>${doneLift ? ' <span class="ok">logged</span>' : ''}</h2>
        <form data-act="logLift" data-session="${sess}" class="lift">
        ${exs.map((e) => {
          const last = lastFor(e.name);
          const exn = (S.settings.exnotes || {})[e.name];
          return `<div class="ex">
            <div class="ex-h"><button type="button" class="ex-name" data-act="exercise" data-name="${esc(e.name)}">${esc(e.name)}</button><span class="muted small">${esc(e.sets)}</span></div>
            <div class="ex-tools"><button type="button" class="vchip" data-act="exercise" data-name="${esc(e.name)}">${icon('play', 12)} How-to video</button>${exn ? `<span class="note">${esc(exn.split('\n')[0].slice(0, 70))}</span>` : `<button type="button" class="linkish small" data-act="exercise" data-name="${esc(e.name)}">+ note</button>`}</div>
            <input name="${esc(e.name)}" placeholder="${esc(last ? 'last: ' + last : 'baseline: ' + (e.log || 'weight × reps, e.g. 50×10'))}" value="${esc(doneLift?.data.sets?.[e.name] || '')}" autocomplete="off">
          </div>`;
        }).join('')}
        <input name="_notes" placeholder="Notes (how it felt, what to change)" value="${esc(doneLift?.notes || '')}">
        <button class="btn wide">${doneLift ? 'Update log' : 'Log workout'}</button></form></section>`;
    } else {
      card = `<section class="callout"><b>Rest day</b><p>Recovery is when you actually get stronger. Walk around campus, hit your steps, prep food for the week if you haven't.</p>${(g.extra || []).map((k) => `<button class="btn sm" data-act="force" data-s="${k}">${esc(sesName(k))} · ${esc(sesAbout(k))}</button>`).join(' ')}</section>`;
    }
    const firstTime = !of('lift').some((l) => l.data.session === sess);
    const intro = firstTime && g.intro ? `<section class="callout"><b>First ${esc(sesName(sess).toLowerCase())} day: baseline.</b>
      <p>For each exercise, start at the lightest setting and do 10 reps. If you could easily have done 5+ more, go up one step and try again. Log the weight where 10–12 reps feels like a 7 out of 10. Tap any exercise for a video, and write down seat/pin settings in its notes.</p>
      <a class="vchip" href="https://youtu.be/${g.intro.video}" target="_blank" rel="noopener">${icon('play', 12)} ${esc(g.intro.title)}</a></section>` : '';
    const ws = weekStart(t);
    const strip = Array.from({ length: 7 }, (_, i) => {
      const d = addDays(ws, i);
      const did = of('lift').some((l) => l.date === d);
      return `<div class="day ${d === t ? 'now' : ''} ${did ? 'did' : ''}" data-act="pickDay" data-d="${d}"><div class="small muted">${new Date(d + 'T12:00:00').toLocaleDateString(undefined, { weekday: 'narrow' })}</div><div>${did ? '<i class="ddot"></i>' : gymOn(d) ? '<i class="pdot"></i>' : '·'}</div></div>`;
    }).join('');
    const skipped = !gd && (() => { const ev = gymEventFor(t); return ev?.data?.occ?.[t]?.skip ? ev : null; })();
    const gymPlaces = places().filter((p) => p.title !== 'Home' && !p.data.store);
    const gymCtl = `<div class="gymctl">${skipped ? `<span>Skipped ${esc(fmtDate(t))}</span><button class="btn sm ghost" data-act="gymReset">Undo</button>` : `<input id="gm-time" type="time" value="${esc(gd?.time || '17:00')}" aria-label="Time"><select id="gm-place" aria-label="Place">${gymPlaces.map((p) => `<option ${p.title === (gd?.place || gymEventFor(t)?.data.location) ? 'selected' : ''}>${esc(p.title)}</option>`).join('')}</select><button class="btn sm" data-act="gymMove">${gd ? 'Move' : 'Add'}</button>${gd ? `<button class="btn sm ghost" data-act="gymSkip">Skip</button>` : ''}${gd?.moved || (gd && !gd.o.recurring) ? `<button class="btn sm ghost" data-act="gymReset">Reset</button>` : ''}`}</div>`;
    return `${tabs}<div class="week">${strip}</div>${gymCtl}${intro}${card}
      <p class="small muted center">Switch: ${[...g.order, ...(g.extra || [])].map((k) => `<a href="#" data-act="force" data-s="${k}">${esc(sesName(k))}</a>`).join(' · ')}</p>`;
  }

  if (S.sub === 'body') {
    const ws = weighs();
    const first = Number(ws[0]?.data.lbs), last = latestWeight();
    let rate = '';
    if (ws.length >= 2) { const days = daysBetween(ws[0].date, ws.at(-1).date) || 1; rate = `${(((first - last) / days) * 7).toFixed(1)}/wk`; }
    return `${tabs}
      <section><h2>Weigh-in</h2>
        <form data-act="weigh" class="inline"><input name="lbs" type="number" step="0.1" inputmode="decimal" placeholder="lb" required><button class="btn">Log</button></form>
        ${ws.length ? `<div class="stats"><div><b>${last}</b><span>now</span></div><div><b>${(first - last).toFixed(1)}</b><span>lost</span></div><div><b>${rate || '–'}</b><span>pace</span></div></div>` : ''}
        ${weightChart()}
        ${ws.length ? `<details class="more"><summary>All weigh-ins</summary><div class="list">${ws.slice().reverse().map((w) => `<div class="row" data-id="${w.id}"><div class="main" data-act="edit"><div class="t">${esc(w.data.lbs)} lb</div><div class="s">${esc(fmtDate(w.date))}</div>${noteLine(w)}</div></div>`).join('')}</div></details>` : ''}
      </section>
      ${profileForm()}`;
  }

  if (S.sub === 'plan') {
    const evs = of('gym').filter((e) => e.rrule);
    return `${tabs}
      ${g.intro ? `<section><h2>Start here</h2><a class="vchip big" href="https://youtu.be/${g.intro.video}" target="_blank" rel="noopener">${icon('play', 14)} ${esc(g.intro.title)}</a></section>` : ''}
      <section><h2>Schedule</h2><div class="list">${evs.map((e) => `<div class="row" data-id="${e.id}"><span class="dot" style="background:var(--gym)"></span><div class="main" data-act="edit"><div class="t">${esc(describeRule(e.rrule))}</div><div class="s">${esc(fmtTime(e.date.slice(11, 16)))} · ${esc(e.minutes || 55)} min${e.data.location ? ' · ' + esc(e.data.location) : ''}</div></div></div>`).join('')}</div>
        <button class="btn ghost wide" data-act="newGym">+ Add gym time</button></section>
      <section><h2>How this works</h2><ul class="rules">${(g.rules || []).map((r) => `<li>${esc(r)}</li>`).join('')}</ul></section>
      ${[...g.order, ...(g.extra || [])].map((s) => `<section><h2>${esc(sesName(s))} <span class="muted">· ${esc(sesAbout(s))}</span></h2><div class="list">${g.sessions[s].map((e) => `<div class="row"><div class="main" data-act="exercise" data-name="${esc(e.name)}"><div class="t">${esc(e.name)} <span class="muted">${esc(e.sets)}</span></div><div class="s">${esc(e.cue)}</div></div><span class="vchip">${icon('play', 12)}</span></div>`).join('')}</div></section>`).join('')}
      ${g.cardio ? `<section><h2>Cardio</h2><p>${esc(g.cardio)}</p></section>` : ''}
      ${planEntry() ? `<p class="small center"><a href="#" data-act="editId" data-eid="${planEntry().id}">Plan notes</a></p>` : ''}`;
  }

  const ws = selWeek(), we = addDays(ws, 6);
  const logs = of('lift').filter((l) => l.date >= ws && l.date <= we).sort(sortDate).reverse();
  return `${tabs}${section(weekLabel(ws), logs.length ? `<div class="list">${logs.map((l) => `<div class="row" data-id="${l.id}"><div class="main" data-act="editLift"><div class="t">${l.data.session === 'cardio' ? 'Cardio' : esc(sesName(l.data.session))} <span class="muted">${esc(fmtDate(l.date))}</span></div><div class="s">${Object.entries(l.data.sets || {}).filter(([, v]) => v).map(([k, v]) => `${esc(k)}: ${esc(v)}`).join(' · ')}${l.notes ? ' · ' + esc(l.notes) : ''}</div></div><button class="x" data-act="del" aria-label="Delete">×</button></div>`).join('')}</div>` : empty(isThisWeek() ? 'No workouts logged yet this week.' : 'No workouts that week.'))}`;
}
function profileForm() {
  const p = S.settings.profile || {};
  const tg = targets();
  return `<section><h2>Daily targets</h2>
    <div class="stats"><div><b>${tg.kcal}</b><span>kcal / day</span></div><div><b>${tg.protein} g</b><span>protein</span></div><div><b>${tg.carbs}/${tg.fat}</b><span>carbs / fat g</span></div></div>
    ${tg.tdee ? `<p class="small muted">${tg.pace} lb/week · maintenance ~${tg.tdee} kcal${tg.weeks ? ` · goal in ~${tg.weeks} weeks` : ''}${tg.floored ? ' · capped at the minimum' : ''}</p>` : ''}
    <form data-act="profile" class="grid2">
      <label>Height (ft)<input name="ft" type="number" value="${esc(p.ft || '')}"></label>
      <label>(in)<input name="inch" type="number" value="${esc(p.inch || '')}"></label>
      <label>Age<input name="age" type="number" value="${esc(p.age || '')}"></label>
      <label>Sex (for the BMR formula)<select name="sex"><option value=""></option><option ${p.sex === 'male' ? 'selected' : ''}>male</option><option ${p.sex === 'female' ? 'selected' : ''}>female</option></select></label>
      <label>Start weight<input name="weight" type="number" value="${esc(p.weight || '')}"></label>
      <label>Goal weight<input name="goal" type="number" value="${esc(p.goal || '')}"></label>
      <label>Pace<select name="pace">${[1, 1.5, 2, 2.5, 3].map((v) => `<option value="${v}" ${Number(p.pace || 2) === v ? 'selected' : ''}>${v} lb / week</option>`).join('')}</select></label>
      <label>kcal target <span class="muted">(blank = auto)</span><input name="kcal_target" type="number" inputmode="numeric" value="${esc(p.kcal_target || '')}"></label>
      <label>Protein target (g)<input name="protein_target" type="number" inputmode="numeric" value="${esc(p.protein_target || '')}"></label>
      <label>Carbs target (g)<input name="carbs_target" type="number" inputmode="numeric" value="${esc(p.carbs_target || '')}"></label>
      <label>Fat target (g)<input name="fat_target" type="number" inputmode="numeric" value="${esc(p.fat_target || '')}"></label>
      <button class="btn wide">Save</button>
    </form></section>`;
}

// ---------- food ----------
const norm = (s) => s.toLowerCase().replace(/\(.*?\)/g, '').replace(/[^a-z ]/g, ' ').replace(/\s+/g, ' ').trim();
function have(ing) {
  const n = norm(ing.replace(/\?$/, ''));
  return of('pantry').some((p) => { if (p.status !== 'in') return false; const q = norm(p.title); return q.includes(n) || n.includes(q); });
}
function mealStatus(m) {
  const ings = m.data.ingredients || [];
  const missing = ings.filter((i) => !i.trim().endsWith('?')).filter((i) => !have(i));
  return { ings, missing };
}
function calToday(d) {
  const tg = targets();
  const t = foodTotals(S.items, d);
  return { ...t, target: tg.kcal, ptarget: tg.protein, ctarget: tg.carbs, ftarget: tg.fat, tdee: tg.tdee };
}
function recentFoods() {
  const seen = new Map();
  for (const l of of('food').sort(sortDate).reverse()) if (!seen.has(l.title.toLowerCase()) && seen.size < 8) seen.set(l.title.toLowerCase(), l);
  return [...seen.values()];
}
function viewCalories() {
  const d = S.day;
  const c = calToday(d);
  const left = c.target - c.kcal;
  const macro = (k, label, v, tgt, col) => `<div class="mrow" style="--mc:${col}"><span class="mc-l">${label}</span><span class="gbar"><span style="width:${Math.min(100, Math.round((v / tgt) * 100))}%"></span></span><span class="mc-v">${v}<small>/${tgt}g</small></span></div>`;
  const week = Array.from({ length: 7 }, (_, i) => addDays(weekStart(d), i)).map((x) => ({ d: x, k: foodTotals(S.items, x).kcal }));
  const maxk = Math.max(c.target * 1.25, ...week.map((w) => w.k));
  const full = week.filter((w) => w.k > 0 && w.d < d);
  const avg = full.length ? Math.round(full.reduce((n, w) => n + w.k, 0) / full.length) : null;
  const pace = avg && c.tdee && full.length >= 2 ? ((c.tdee - avg) * 7) / 3500 : null;
  const bars = `<div class="kbars" role="img" aria-label="Calories, last 7 days">${week.map((w) => `<button class="kb ${w.d === d ? 'on' : ''} ${w.k > c.target ? 'over' : ''}" data-act="pickDay" data-d="${w.d}"><span class="kb-c"><span style="height:${Math.round((w.k / maxk) * 100)}%"></span><i style="bottom:${Math.round((c.target / maxk) * 100)}%"></i></span><small>${new Date(w.d + 'T12:00:00').toLocaleDateString(undefined, { weekday: 'narrow' })}</small></button>`).join('')}</div>`;
  const quick = S.quickFoods || [];
  return `<div class="kcal-hero">
      ${ring(c.kcal / c.target, `${Math.abs(left)}`, left < 0 ? 'var(--late)' : 'var(--food)')}
      <div class="kh-txt"><span class="kh-k ${left < 0 ? 'over' : ''}">${left < 0 ? 'kcal over' : 'kcal left'} <small>${c.kcal} of ${c.target}</small></span>
        <div class="kh-m">${macro('protein', 'Protein', c.protein, c.ptarget, 'var(--food)')}${macro('carbs', 'Carbs', c.carbs, c.ctarget, 'var(--cal)')}${macro('fat', 'Fat', c.fat, c.ftarget, 'var(--gym)')}</div>
      </div>
    </div>
    <form data-act="logFood" class="foodf" autocomplete="off"><input name="t" placeholder="chicken bowl 600 45p 50c 15f" enterkeyhint="done" aria-label="Log food"><button class="btn">Log</button></form>
    <div class="qfood">${quick.map((q, i) => `<button type="button" class="qchip" data-act="qfood" data-i="${i}">${esc(q.t.replace(/\s*\(.*?\)\s*/g, ' ').trim())}<small>${esc(q.k ?? '?')}</small></button>`).join('')}</div>
    ${c.items.length ? `<div class="list">${c.items.sort(sortDate).reverse().map((l) => `<div class="row" data-id="${l.id}"><div class="main" data-act="edit"><div class="t">${esc(l.title)}</div><div class="s">${esc(fmtTime(l.date.slice(11, 16) || '12:00'))}${l.data.kcal != null ? ' · ' + esc(l.data.kcal) + ' kcal' : ''}${macroText(l.data)}${l.data.servings ? ' · ' + esc(l.data.servings) + ' servings' : ''}</div>${noteLine(l)}</div><button class="x" data-act="del" aria-label="Delete">×</button></div>`).join('')}</div>` : empty(d === today() ? 'Nothing logged yet today.' : 'Nothing logged.')}
    <section><h2>Last 7 days</h2>${bars}
      <p class="small muted">${avg ? `Average ${avg} kcal` : 'Log a few days to see your average'}${pace != null ? ` · on pace for ${pace >= 0 ? '−' : '+'}${Math.abs(pace).toFixed(1)} lb/week` : ''}${c.tdee ? ` · maintenance ~${c.tdee}` : ''}</p></section>
    <p class="small center"><a href="#/gym/body">Targets and weight</a></p>`;
}
function viewFood() {
  S.sub ||= 'today';
  const tabs = subtabs([['today', S.day === today() ? 'Today' : fmtDate(S.day)], ['cook', 'Can make'], ['have', 'On hand'], ['buy', 'Shopping'], ['meals', 'Recipes']]);
  const t = today();
  if (S.sub === 'today') {
    const c = calToday(S.day);
    S.quickFoods = [...recentFoods().map((l) => ({ t: l.title, k: l.data.kcal, p: l.data.protein, c: l.data.carbs, f: l.data.fat, meal: outLinks(l.id, 'about')[0]?.to_id })), ...of('meal').filter((m) => m.data.kcal && !recentFoods().some((r) => r.title === m.title)).sort((a, b) => (b.data.cooked || 0) - (a.data.cooked || 0)).slice(0, 8).map((m) => ({ t: m.title, k: m.data.kcal, p: m.data.protein, meal: m.id }))];
    return `${tabs}${viewCalories(c)}`;
  }
  if (S.sub === 'cook') {
    const cz = S.cuisine || 'all';
    const meals = of('meal').filter((m) => cz === 'all' || m.data.cuisine === cz).map((m) => ({ m, ...mealStatus(m) })).sort((a, b) => a.missing.length - b.missing.length);
    const czChips = `<div class="cats">${['all', 'indian', 'mexican', 'italian', 'american', 'asian'].filter((c) => c === 'all' || of('meal').some((m) => m.data.cuisine === c)).map((c) => `<button class="${cz === c ? 'on' : ''}" data-act="setCuisine" data-c="${c}">${c === 'all' ? 'All' : cap(c)}</button>`).join('')}</div>`;
    const picks = weeklyPicks();
    const learn = picks.length ? `<section><h2>Learn this week</h2><div class="learn">${picks.map((m) => `<div class="lcard" data-id="${m.id}" data-act="recipe"><b>${esc(m.title)}</b><span>${[m.minutes && m.minutes + ' min', m.data.protein && m.data.protein + 'g protein'].filter(Boolean).join(' · ')}</span>${m.data.cooked ? '<span class="lok">learned</span>' : ''}</div>`).join('')}</div></section>` : '';
    return `${tabs}${learn}${czChips}${meals.length ? `<div class="list">${meals.map(({ m, ings, missing }) => `
      <div class="row meal" data-id="${m.id}"><div class="main" data-act="recipe">
        <div class="t">${esc(m.title)} ${missing.length ? `<span class="chip">${missing.length} missing</span>` : '<span class="chip ok">ready</span>'}</div>
        <div class="s">${ings.map((i) => `<span class="${have(i) ? 'have' : i.endsWith('?') ? 'opt' : 'miss'}">${esc(i.replace(/\?$/, ''))}</span>`).join(', ')}</div>
        <div class="s">${[m.minutes && m.minutes + ' min', m.data.kcal && m.data.kcal + ' kcal', m.data.protein && m.data.protein + 'g protein'].filter(Boolean).join(' · ')}</div>
      </div>${missing.length ? `<button class="btn sm" data-act="buyMissing">+ cart</button>` : ''}</div>`).join('')}</div>` : empty('No recipes yet.')}`;
  }
  if (S.sub === 'have') {
    const p = of('pantry').sort(sortDate);
    const inn = p.filter((i) => i.status === 'in');
    const rows = inn.map((i) => {
      const n = i.date ? daysBetween(t, i.date) : null;
      const left = n == null ? '' : n < 0 ? `<span class="chip late">expired</span>` : n <= 2 ? `<span class="chip soon">${n === 0 ? 'today' : n + 'd left'}</span>` : `<span class="chip">${n > 60 ? 'months' : n + 'd left'}</span>`;
      return `<div class="row" data-id="${i.id}"><div class="main" data-act="edit"><div class="t">${esc(i.title)} ${left}</div><div class="s">${subline(i)}</div>${noteLine(i)}</div><button class="btn sm ghost" data-act="usedUp">used up</button></div>`;
    }).join('');
    const out = p.filter((i) => i.status === 'out');
    return `${tabs}${inn.length ? `<div class="list">${rows}</div>` : empty('Nothing tracked yet.')}
      ${out.length ? section('Used up', `<div class="list">${out.map((i) => `<div class="row done" data-id="${i.id}"><div class="main"><div class="t">${esc(i.title)}</div></div><button class="btn sm" data-act="rebuy">rebuy</button><button class="x" data-act="del" aria-label="Delete">×</button></div>`).join('')}</div>`) : ''}`;
  }
  if (S.sub === 'buy') {
    const all = of('shop').filter((i) => i.status !== 'bought');
    const need = all.filter((i) => (i.data.priority || 'now') !== 'later');
    const later = all.filter((i) => i.data.priority === 'later');
    const stores = [...new Set([...places().filter((p) => p.data.store).map((p) => p.title), ...need.map((i) => i.data.store || '')])];
    const byStore = stores.map((st) => [st, need.filter((i) => (i.data.store || '') === st).sort((x, y) => ['now', 'soon', 'later'].indexOf(x.data.priority || 'now') - ['now', 'soon', 'later'].indexOf(y.data.priority || 'now'))]).filter(([, its]) => its.length);
    return `${tabs}${byStore.length ? byStore.map(([st, its]) => section(st ? esc(st) + (placeOf(st)?.data.travel ? ` <span class="muted">· ${placeOf(st).data.travel} min</span>` : '') : 'Any store', list(its))).join('') : (later.length ? '' : empty('List is empty.'))}${later.length ? `<details class="later" ${byStore.length ? '' : 'open'}><summary>Later · ${later.length}</summary>${list(later)}</details>` : ''}`;
  }
  const ms = of('meal').sort((a, b) => a.title.localeCompare(b.title));
  return `${tabs}${ms.length ? `<div class="list">${ms.map((m) => `<div class="row meal" data-id="${m.id}"><div class="main" data-act="recipe"><div class="t">${esc(m.title)}</div><div class="s">${[m.minutes && m.minutes + ' min', m.data.kcal && m.data.kcal + ' kcal', m.data.protein && m.data.protein + 'g protein', m.data.cuisine && esc(m.data.cuisine), m.data.cooked && `cooked ${m.data.cooked}×`].filter(Boolean).join(' · ')}</div>${noteLine(m)}</div></div>`).join('')}</div>` : empty('No recipes.')}`;
}
function weeklyPicks() {
  const ws = weekStart(today());
  const stored = S.settings.weekly_meals;
  if (stored?.week === ws) return stored.ids.map(byId).filter(Boolean);
  const untried = of('meal').filter((m) => !m.data.cooked && m.data.learn !== false);
  const favs = ['indian', 'mexican', 'italian'];
  const wk = Math.floor(new Date(ws + 'T12:00:00').getTime() / (7 * 864e5));
  const order = [favs[wk % 3], favs[(wk + 1) % 3], favs[(wk + 2) % 3]];
  const ids = [];
  for (const c of order) { const m = untried.find((x) => x.data.cuisine === c && !ids.includes(x.id)); if (m && ids.length < 2) ids.push(m.id); }
  for (const m of untried) if (ids.length < 2 && !ids.includes(m.id)) ids.push(m.id);
  if (ids.length) saveSetting('weekly_meals', { week: ws, ids }).catch(() => {});
  return ids.map(byId);
}
const macroText = (d) => ['protein', 'carbs', 'fat'].filter((k) => d[k] != null).map((k) => ` · ${k[0].toUpperCase()} ${d[k]}g`).join('');
async function logFood({ title, kcal, protein, carbs, fat, meal, servings = 1 }) {
  const m = meal && byId(meal);
  const date = S.day === today() ? localIso(new Date()) : `${S.day}T12:00`;
  return create({ type: 'log', form: 'food', title: title || m?.title, date, tags: ['food'], data: { kcal: kcal != null ? Math.round(kcal * servings) : m ? Math.round((Number(m.data.kcal) || 0) * servings) : null, protein: protein != null ? Math.round(protein * servings) : m ? Math.round((Number(m.data.protein) || 0) * servings) : null, carbs: carbs != null ? Math.round(carbs * servings) : m?.data.carbs != null ? Math.round(Number(m.data.carbs) * servings) : null, fat: fat != null ? Math.round(fat * servings) : m?.data.fat != null ? Math.round(Number(m.data.fat) * servings) : null, servings: servings !== 1 ? servings : null }, links: m ? [{ type: 'about', to: m.id }] : [] });
}

// ---------- jobs ----------
function weekCount(form, field) {
  const ws = selWeek(), we = addDays(ws, 6);
  return of(form).filter((i) => i.data[field] && i.data[field] >= ws && i.data[field] <= we).length;
}
function viewJobs() {
  S.sub ||= 'pipeline';
  const tabs = subtabs([['pipeline', 'Pipeline'], ['events', 'OAs'], ['startups', 'Startups'], ['people', 'People'], ['playbook', 'Playbook']]);
  const tg = { ...DEFAULT_TARGETS, ...(S.settings.targets || {}) };
  const pace = `<div class="stats"><div><b>${weekCount('application', 'applied')}/${tg.apps}</b><span>applied ${wkWord()}</span></div><div><b>${weekCount('person', 'messaged_on')}/${tg.people}</b><span>people reached</span></div><div><b>${weekCount('startup', 'sent_on')}/${tg.startups}</b><span>startup emails</span></div></div>`;
  if (S.sub === 'pipeline') {
    const apps = of('application');
    const f = S.filter || 'active';
    const statuses = S.forms.application.statuses;
    const counts = Object.fromEntries(statuses.map((s) => [s, apps.filter((a) => a.status === s).length]));
    const shown = apps.filter((a) => (f === 'active' ? !done(a) : a.status === f)).sort((a, b) => statuses.indexOf(b.status) - statuses.indexOf(a.status) || sortDate(a, b));
    const chips = [['active', 'active', apps.filter((a) => !done(a)).length], ...statuses.map((s) => [s, s, counts[s]])].filter(([, , c]) => c).map(([k, l, c]) => `<a href="#" data-act="filter" data-f="${k}" class="fchip ${f === k ? 'on' : ''}">${l} ${c}</a>`).join('');
    const tasks = S.items.filter((x) => x.type === 'task' && !x.form && hasTag(x, 'jobs') && !done(x) && !beforeTarget(x)).sort(sortDate);
    return `${tabs}${pace}${isThisWeek() ? '' : weekDigest((x) => hasTag(x, 'jobs'))}<div class="fchips">${chips}</div>${list(shown) || empty('No applications yet. Type "apply to Stripe" below.')}${section('Tasks', list(tasks.slice(0, 8)))}`;
  }
  if (S.sub === 'events') {
    if (!isThisWeek()) return `${tabs}${weekDigest((x) => ['interview', 'chat'].includes(fk(x)))}`;
    const ev = [...of('interview'), ...of('chat')].sort(sortDate);
    return `${tabs}${section('Upcoming', list(ev.filter((e) => !done(e)), { showKind: true }) || empty('None scheduled.'))}${section('Done', list(ev.filter(done).reverse()))}`;
  }
  if (S.sub === 'startups') {
    const st = of('startup').sort(sortDate);
    return `${tabs}${pace}${list(st.filter((s) => !done(s))) || empty('None yet.')}${section('Closed', list(st.filter(done)))}`;
  }
  if (S.sub === 'people') {
    const nextOf = (p) => relatedTasks(p.id)[0]?.date || p.date || '9999';
    const ps = of('person').sort((a, b) => nextOf(a).localeCompare(nextOf(b)));
    return `${tabs}${pace}${list(ps.filter((s) => !done(s))) || empty('None yet.')}${section('Talked to', list(ps.filter(done)))}`;
  }
  return `${tabs}
    <section><h2>Coffee chats, step by step</h2><ol class="steps">${PLAYBOOK.steps.map(([h, b]) => `<li><b>${esc(h)}.</b> ${esc(b)}</li>`).join('')}</ol></section>
    <section><h2>Templates</h2>${PLAYBOOK.templates.map(([h, b], i) => `<div class="tpl"><div class="tpl-h"><b>${esc(h)}</b><button class="btn sm ghost" data-act="copy" data-i="${i}">copy</button></div><pre>${esc(b)}</pre></div>`).join('')}</section>
    <section><h2>Weekly targets</h2><form data-act="targets" class="grid2">
      <label>Applications<input type="number" name="apps" value="${tg.apps}"></label>
      <label>People reached<input type="number" name="people" value="${tg.people}"></label>
      <label>Startup emails<input type="number" name="startups" value="${tg.startups}"></label>
      <button class="btn wide">Save</button></form></section>`;
}

// ---------- school ----------
const meetingsOf = (course) => childrenOf(course.id).filter((x) => fk(x) === 'class');
function viewSchool() {
  S.sub ||= 'due';
  const tabs = subtabs([['due', 'Due'], ['classes', 'Classes'], ['week', 'Week']]);
  if (S.sub === 'due') {
    if (!isThisWeek()) return `${tabs}${weekDigest((x) => x.type === 'task' && hasTag(x, 'school'))}`;
    const a = S.items.filter((x) => x.type === 'task' && hasTag(x, 'school')).sort(sortDate);
    return `${tabs}${list(a.filter((x) => !done(x) && !beforeTarget(x)), { showKind: false }) || empty('Nothing due.')}${section('Done', list(a.filter(done).reverse().slice(0, 20)))}`;
  }
  if (S.sub === 'classes') {
    const cs = of('course');
    return `${tabs}<div class="list">${cs.map((c) => {
      const open = childrenOf(c.id).filter((a) => a.type === 'task' && !done(a)).sort(sortDate);
      const meets = meetingsOf(c).map((m) => `${describeRule(m.rrule).replace(/^Weekly on /, '').replace(/ until .*/, '')} ${fmtTime(m.date.slice(11, 16))}`).join(' · ');
      return `<div class="row" data-id="${c.id}"><span class="dot" style="background:var(--school)"></span><div class="main" data-act="open"><div class="t">${esc(c.title)}</div><div class="s">${[meets, open.length ? `${open.length} open · next ${esc(open[0].title)}` : 'nothing open'].filter(Boolean).map((x) => x).join(' · ')}</div></div></div>`;
    }).join('')}</div><button class="btn ghost wide" data-act="pick" data-k="course">+ Add course</button>`;
  }
  const ws = weekStart(S.day);
  const occs = occurrences(S.items.filter((x) => hasTag(x, 'school')), ws, addDays(ws, 6), S.forms);
  const days = Array.from({ length: 7 }, (_, i) => addDays(ws, i));
  return `${tabs}${days.map((d) => { const os = occs.filter((o) => o.start.slice(0, 10) === d); const due = S.items.filter((x) => x.type === 'task' && hasTag(x, 'school') && x.date?.slice(0, 10) === d && !done(x)); return os.length || due.length ? section(esc(fmtDate(d)), `<div class="list">${os.map((o) => `<div class="row ${o.done ? 'done' : ''}" data-id="${o.e.id}" data-occ="${o.recurring ? o.key : ''}"><span class="dot" style="background:var(--school)"></span><div class="main" data-act="edit"><div class="t">${esc(o.e.title)}</div><div class="s">${esc(fmtTime(o.start.slice(11, 16)))}–${esc(fmtTime(o.end.slice(11, 16)))}${o.location ? ' · ' + esc(o.location) : ''}</div></div></div>`).join('')}${due.map((x) => row(x)).join('')}</div>`) : ''; }).join('') || empty('Nothing this week.')}`;
}

// ---------- projects ----------
function viewProjects() {
  const tabsP = subtabs([]);
  const ps = of('project').sort((a, b) => (a.status === 'active' ? 0 : 1) - (b.status === 'active' ? 0 : 1) || sortDate(a, b));
  const card = (p) => {
    const kids = childrenOf(p.id).filter((x) => x.type === 'task');
    const open = kids.filter((x) => !done(x)).sort(sortDate);
    const ses = sessionsOf(p.id).filter((s) => !done(s) && s.date >= today());
    return `<div class="row ${done(p) ? 'done' : ''}" data-id="${p.id}"><span class="dot" style="background:var(--projects)"></span><div class="main" data-act="open"><div class="t">${esc(p.title)}</div><div class="s">${[p.data.next && esc(p.data.next), open.length && `${open.length} open`, ses[0] && `next session ${esc(fmtDate(ses[0].date))}`].filter(Boolean).join(' · ') || esc(p.data.type || '')}</div></div><select class="pill st-${esc(p.status)}" data-act="status" aria-label="Status">${S.forms.project.statuses.map((s) => `<option ${s === p.status ? 'selected' : ''}>${s}</option>`).join('')}</select></div>`;
  };
  const loose = S.items.filter((x) => x.type === 'task' && hasTag(x, 'projects') && !parentOf(x) && !done(x));
  const inProj = (x) => hasTag(x, 'projects') || ps.some((p) => parentOf(x)?.id === p.id || parentOf(x, 'session-of')?.id === p.id || parentOf(parentOf(x, 'session-of') || {}, 'part-of')?.id === p.id);
  if (!isThisWeek()) return tabsP + weekDigest(inProj);
  return `${tabsP}${weekDigest(inProj)}<div class="list">${ps.filter((p) => !done(p)).map(card).join('')}</div>
    ${section('Tasks', list(loose))}
    ${section('Paused / merged', ps.filter(done).length ? `<div class="list">${ps.filter(done).map(card).join('')}</div>` : '')}
    <button class="btn ghost wide" data-act="pick" data-k="project">+ New project</button>`;
}

// ---------- social ----------
const hangoutsSince = (from, to = '9999') => of('friend').reduce((n, f) => n + (f.data.log || []).filter((l) => l.t === 'hangout' && l.d >= from && l.d <= to).length, 0);
// A friend's check-in is a repeating task (again N days after done) linked about the friend.
const nextCheckin = (f) => checkinOf(f)?.date || f.date || null;
function viewSocial() {
  const t = today();
  const ws = selWeek(), we = addDays(ws, 6);
  const goal = { ...DEFAULT_TARGETS, ...(S.settings.targets || {}) }.hangouts;
  const fs = of('friend').sort((a, b) => (nextCheckin(a) || '9999').localeCompare(nextCheckin(b) || '9999'));
  const due = fs.filter((f) => nextCheckin(f) && nextCheckin(f).slice(0, 10) <= t);
  const rest = fs.filter((f) => !due.includes(f));
  const log = fs.flatMap((f) => (f.data.log || []).map((l) => ({ ...l, who: f.title }))).filter((l) => l.d >= ws && l.d <= we).sort((a, b) => b.d.localeCompare(a.d));
  const frow = (f) => {
    const c = checkinOf(f);
    const nx = nextCheckin(f);
    const sub = [c && `every ${repeatsAfter(c) === 1 ? 'day' : repeatsAfter(c) + ' days'}`, f.data.last ? `talked ${daysBetween(f.data.last, t) === 0 ? 'today' : daysBetween(f.data.last, t) + 'd ago'}` : null].filter(Boolean).map(esc).join(' · ');
    const chip = nx ? `<span class="chip ${nx.slice(0, 10) < t ? 'late' : nx.slice(0, 10) === t ? 'soon' : ''}">${esc(fmtDate(nx))}</span>` : '';
    return `<div class="row" data-id="${f.id}"><div class="main" data-act="edit"><div class="t">${esc(f.title)}</div><div class="s">${chip} ${sub}</div>${noteLine(f)}</div><div class="fbtns"><button class="btn sm ghost" data-act="checkin" data-type="text">Texted</button><button class="btn sm" data-act="checkin" data-type="hangout">Hung out</button></div></div>`;
  };
  const evs = occurrences(S.items.filter((x) => hasTag(x, 'social')), isThisWeek() ? t : ws, isThisWeek() ? addDays(t, 14) : we, S.forms);
  return `${subtabs([])}<div class="stats"><div><b>${hangoutsSince(ws, we)}/${goal}</b><span>hangouts ${wkWord()}</span></div><div><b>${due.length}</b><span>to check in</span></div><div><b>${fs.length}</b><span>friends</span></div></div>
    ${section('Check in', due.length ? `<div class="list">${due.map(frow).join('')}</div>` : '')}
    ${section(isThisWeek() ? 'Coming up' : 'Events', evs.length ? `<div class="list">${evs.map((o) => `<div class="row" data-id="${o.e.id}"><span class="dot" style="background:var(--social)"></span><div class="main" data-act="edit"><div class="t">${esc(o.e.title)}</div><div class="s">${esc(fmtDate(o.start))}${o.location ? ' · ' + esc(o.location) : ''}</div></div></div>`).join('')}</div>` : '')}
    ${section('Friends', rest.length ? `<div class="list">${rest.map(frow).join('')}</div>` : (fs.length ? '' : empty('Add the people you want to keep up with.')))}
    ${section(isThisWeek() ? 'This week' : 'That week', log.length ? `<div class="list">${log.map((l) => `<div class="row"><div class="main"><div class="t">${l.t === 'hangout' ? 'Hung out with' : 'Talked to'} ${esc(l.who)}</div><div class="s">${esc(fmtDate(l.d))}</div></div></div>`).join('')}</div>` : '')}
    <section><h2>Weekly goal</h2><form data-act="targets" class="inline"><input type="number" name="hangouts" value="${goal}" inputmode="numeric" aria-label="Hangouts per week"><button class="btn">Save</button></form></section>`;
}

// ---------- goals ----------
function goalProgress(g) {
  const tgt = Number(g.data.target) || 0;
  const ws = selWeek(), we = addDays(ws, 6);
  let cur = Number(g.data.progress) || 0, unit = '';
  switch (g.data.metric) {
    case 'weight lost (lb)': {
      const start = Number(S.settings.profile?.weight) || Number(weighs()[0]?.data.lbs) || 0;
      const now = latestWeight() || start;
      cur = start ? Math.max(0, Math.round((start - now) * 10) / 10) : 0; unit = ' lb'; break;
    }
    case 'gym days / week': cur = new Set(of('lift').filter((l) => l.date >= ws && l.date <= we).map((l) => l.date)).size; unit = ' ' + wkWord(); break;
    case 'hangouts / week': cur = hangoutsSince(ws, we); unit = ' ' + wkWord(); break;
    case 'applications': cur = of('application').filter((a) => a.status && a.status !== 'wishlist').length; break;
    case 'new recipes / week': cur = of('meal').filter((m) => m.data.last_cooked >= ws && m.data.last_cooked <= we && m.data.cooked === 1).length; unit = ' ' + wkWord(); break;
    case 'calories on target / week': { const tg = targets().kcal; cur = Array.from({ length: 7 }, (_, i) => addDays(ws, i)).filter((d) => { const k = foodTotals(S.items, d).kcal; return k > 0 && k <= tg + 100; }).length; unit = ' days ' + wkWord(); break; }
  }
  const pct = tgt ? Math.min(100, Math.round((cur / tgt) * 100)) : g.status === 'done' ? 100 : 0;
  return { cur, tgt, pct, unit };
}
function goalCard(g) {
  const p = goalProgress(g);
  const left = g.date ? daysBetween(today(), g.date) : null;
  return `<div class="goal ${done(g) ? 'done' : ''}" data-id="${g.id}" data-act="edit">
    <div class="goal-h"><b>${esc(g.title)}</b>${left != null ? `<span class="chip ${left < 0 ? 'late' : left <= 14 ? 'soon' : ''}">${left < 0 ? 'past due' : left === 0 ? 'today' : left + 'd left'}</span>` : ''}</div>
    <div class="gbar"><span style="width:${p.pct}%"></span></div>
    <div class="goal-s">${p.tgt ? `${p.cur} / ${p.tgt}${p.unit}` : done(g) ? 'done' : 'in progress'}${g.data.metric === 'manual' && p.tgt ? ` <button class="linkish" data-act="goalBump">+1</button>` : ''}</div>
  </div>`;
}
function viewGoals() {
  const gs = of('goal');
  const active = gs.filter((g) => !done(g)).sort(sortDate);
  const fin = gs.filter(done);
  return `${active.length ? `<div class="goals">${active.map(goalCard).join('')}</div>` : empty('No goals yet.')}
    ${section('Done', fin.length ? `<div class="goals">${fin.map(goalCard).join('')}</div>` : '')}
    <button class="btn ghost wide" data-act="pick" data-k="goal">+ New goal</button>`;
}

// ---------- places ----------
const DAY_ORDER = ['MO', 'TU', 'WE', 'TH', 'FR', 'SA', 'SU'];
function viewPlaces() {
  const ps = places();
  const t = localIso(new Date());
  const sel = ps.find((p) => p.id === S.mapPlace) || ps.find((p) => p.data.lat);
  const map = sel?.data.lat ? `<div class="map"><iframe title="Map" loading="lazy" src="https://www.openstreetmap.org/export/embed.html?bbox=${sel.data.lon - 0.012},${sel.data.lat - 0.007},${sel.data.lon + 0.012},${sel.data.lat + 0.007}&layer=mapnik&marker=${sel.data.lat},${sel.data.lon}"></iframe><span class="map-l">${esc(sel.title)}</span></div>` : '';
  const head = `<div class="where-bar"><span>${PT.at ? (PT.origin === 'here' ? `Times from where you are <small>(${esc(PT.src || 'this device')})</small>` : `<b>Times from Home.</b> <small>${esc(PT.err || 'No location yet')}. Tap Refresh to use your location, or pick where you are.</small>`) : 'Finding where you are…'}</span>
    <select data-act="imAt" aria-label="I'm at"><option value="">I'm at…</option>${ps.filter((p) => p.data.lat).map((p) => `<option value="${p.id}">${esc(p.title)}</option>`).join('')}</select><button class="btn sm ghost" data-act="placeTimes">Refresh</button></div>`;
  return `${map}${head}${busesNear()}<div class="list">${ps.map((pe) => {
    const p = P(pe);
    const o = openAt(p.name, t);
    const todayH = p.hours ? hoursText(p.hours[DOW[new Date().getDay()]]) : null;
    return `<div class="row place" data-id="${pe.id}"><div class="main" data-act="mapPlace"><div class="t">${esc(p.name)} ${o === true ? '<span class="chip ok">open</span>' : o === false ? '<span class="chip late">closed</span>' : ''}</div><div class="s">${[placeTime(pe) || (p.travel ? `${p.travel} min ${p.mode || ''}`.trim() : null), todayH && `today ${todayH}`, p.store && 'store'].filter(Boolean).map(esc).join(' · ')}</div>${noteLine(pe)}</div>
      ${p.name !== 'Home' ? `<a class="btn sm" href="${mapsUrl(p)}" target="_blank" rel="noopener">Directions</a>` : ''}<button class="btn sm ghost" data-act="editPlace">Edit</button></div>`;
  }).join('')}</div>
  <button class="btn ghost wide" data-act="editPlace">+ Add place</button>`;
}
// Live departures at the stops nearest you (or Home if location is off).
function busesNear() {
  const b = S.buses;
  const head = `<div class="row"><div class="main"><div class="t">Buses near ${b?.where || 'you'}</div>${b?.at ? `<div class="s">updated ${fmtTime(localIso(new Date(b.at)).slice(11, 16))}</div>` : ''}</div><button class="btn sm" data-act="busesNear">${b ? 'Refresh' : 'Show'}</button></div>`;
  if (!b) return `<div class="list">${head}</div>`;
  if (b.loading) return `<div class="list">${head}<p class="small muted">Loading…</p></div>`;
  if (b.error) return `<div class="list">${head}<p class="small muted">${esc(b.error)}</p></div>`;
  return `<div class="list">${head}${b.stops.map((st) => `<div class="row"><div class="main"><div class="t">${esc(st.name)}</div><div class="s">${st.walk} min walk${st.departures.length ? '' : ' · nothing soon'}</div>
    ${st.departures.map((d) => `<div class="s"><span class="chip" style="background:${esc(d.color)};color:${esc(d.text)}">${esc(d.route.split(' ')[0])}</span> ${esc(d.headsign)} · ${d.mins <= 0 ? 'now' : d.mins + ' min'}${d.live ? '' : ' (sched.)'}</div>`).join('')}</div></div>`).join('')}</div>`;
}
async function loadBusesNear() {
  S.buses = { loading: true }; render();
  const home = placeOf('Home')?.data;
  const pos = await freshPos(true);
  const at = pos ? { lat: pos.lat, lon: pos.lon, where: 'you' } : home?.lat ? { lat: home.lat, lon: home.lon, where: 'Home' } : null;
  if (!at) { S.buses = { error: 'Location is off and Home has no coordinates.' }; return render(); }
  try { S.buses = { stops: await api(`transit/near?lat=${at.lat}&lon=${at.lon}&n=3`), where: at.where, at: Date.now() }; }
  catch (e) { S.buses = { error: e.message, where: at.where }; }
  render();
}
function openPlace(pe) {
  const p = pe ? P(pe) : { name: '', hours: null };
  const h = p.hours || {};
  sheetForm.innerHTML = `
    <div class="sheet-h"><b>${pe ? esc(p.name) : 'New place'}</b><button value="cancel" class="x" aria-label="Close">×</button></div>
    <input type="hidden" id="pl-id" value="${pe?.id || ''}">
    <label>Name<input id="pl-name" value="${esc(p.name)}"></label>
    <label>Address<input id="pl-addr" value="${esc(p.address || '')}"></label>
    <div class="grid2"><label>Walk (min)<input id="pl-walk" type="number" inputmode="numeric" value="${esc(p.walk ?? (p.mode === 'walk' ? p.travel ?? '' : ''))}"></label>
    <label>Bus (min)<input id="pl-bus" type="number" inputmode="numeric" value="${esc(p.bus ?? (p.mode === 'bus' ? p.travel ?? '' : ''))}"></label></div>
    <label class="pl-store"><input id="pl-store" type="checkbox" ${p.store ? 'checked' : ''}>Grocery store</label>
    <h3>Hours</h3>
    <div class="hours">${DAY_ORDER.map((d) => `<label>${d[0] + d[1].toLowerCase()}<input data-day="${d}" placeholder="7-23 or closed" value="${h[d] ? h[d].join('-') : h[d] === false ? 'closed' : ''}"></label>`).join('')}</div>
    <label>Notes<textarea id="pl-notes" rows="2">${esc(pe?.notes || '')}</textarea></label>
    <div class="sheet-f">${pe ? `<button type="button" class="btn ghost danger" data-act="delPlace">Remove</button>` : '<span></span>'}<button type="button" class="btn" data-act="savePlace">Save</button></div>`;
  showSheet();
}
async function savePlace() {
  const id = $('#pl-id').value;
  const name = $('#pl-name').value.trim();
  if (!name) return toast('Name needed');
  const hours = {};
  let any = false;
  for (const inp of sheetForm.querySelectorAll('[data-day]')) {
    const v = inp.value.trim().toLowerCase();
    if (!v) continue;
    any = true;
    if (v === 'closed') { hours[inp.dataset.day] = false; continue; }
    const m = v.match(/^(\d{1,2}(?:\.\d+)?)\s*-\s*(\d{1,2}(?:\.\d+)?)$/);
    if (m) hours[inp.dataset.day] = [Number(m[1]), Number(m[2])];
  }
  const old = id ? byId(id) : null;
  const addr = $('#pl-addr').value.trim();
  const walk = Number($('#pl-walk').value) || null, bus = Number($('#pl-bus').value) || null;
  const [travel, mode] = walk && (walk <= 20 || !bus) ? [walk, 'walk'] : bus ? [bus, 'bus'] : [null, null];
  const data = { address: addr || null, walk, bus, travel, mode, store: $('#pl-store').checked, hours: any ? hours : null };
  if (addr && addr !== old?.data.address) {
    try {
      const r = await (await fetch(`https://nominatim.openstreetmap.org/search?format=json&limit=1&q=${encodeURIComponent(addr)}`)).json();
      if (r[0]) { data.lat = Number(r[0].lat); data.lon = Number(r[0].lon); }
    } catch {}
  }
  const notes = $('#pl-notes').value.trim() || null;
  if (old) await patch(old.id, { title: name, data, notes });
  else await create({ type: 'thing', form: 'place', title: name, tags: ['places'], data, notes });
  sheet.close();
  render();
}

// ---------- generic views: any tag, any entry ----------
function viewTag(path) {
  const t = today();
  const q = tagCfg(path).query;
  const mine = q ? viewItems(path) : S.items.filter((x) => hasTag(x, path));
  const evs = occurrences(mine, t, addDays(t, 14), S.forms);
  const head = q ? `<button class="qline" data-act="tagSettings" data-tag="${esc(path)}">${icon('tag', 13)} ${esc(q)}</button>` : '';
  if (!isThisWeek()) return `${head}${weekDigest((x) => mine.includes(x))}`;
  const tasks = mine.filter((x) => x.type === 'task' && !done(x) && !beforeTarget(x)).sort(sortDate);
  const things = mine.filter((x) => x.type === 'thing');
  const byForm = {};
  for (const x of things) (byForm[F(x).label] ||= []).push(x);
  const children = [...new Set(S.items.flatMap((x) => x.tags || []).filter((x) => x.startsWith(path + '/')).map((x) => path + '/' + x.slice(path.length + 1).split('/')[0]))];
  const recent = mine.filter((x) => x.type !== 'thing' && done(x)).sort((a, b) => (b.updated_at || '').localeCompare(a.updated_at || '')).slice(0, 8);
  const logs = mine.filter((x) => x.type === 'log').sort(sortDate).reverse().slice(0, 8);
  const evRow = (o) => `<div class="row ${o.done ? 'done' : ''}" data-id="${o.e.id}" ${o.recurring ? `data-occ="${o.key}"` : ''}><span class="dot" style="background:${colorOf(areaOf(o.e))}"></span><div class="main" data-act="edit"><div class="t">${esc(occTitle(o))}</div><div class="s">${esc(fmtDate(o.start))}${o.location ? ' · ' + esc(o.location) : ''}</div></div></div>`;
  const soon = tasks.filter((x) => x.date && x.date.slice(0, 10) <= addDays(t, 7)).length;
  const wk = evs.filter((o) => o.start.slice(0, 10) <= addDays(t, 6)).length;
  const stats = tasks.length || evs.length ? `<div class="stats"><div><b>${tasks.length}</b><span>open</span></div><div><b>${soon}</b><span>due in 7 days</span></div><div><b>${wk}</b><span>events this week</span></div></div>` : '';
  const coming = evs.length ? `<div class="list">${evs.slice(0, 4).map(evRow).join('')}</div>${evs.length > 4 ? `<details class="later"><summary>${evs.length - 4} more</summary><div class="list">${evs.slice(4, 24).map(evRow).join('')}</div></details>` : ''}` : '';
  return `${children.length ? `<div class="cats">${children.map((c) => `<a class="tagchip" href="#/t/${c.split('/').map(encodeURIComponent).join('/')}">${esc(tagLeaf(c))}</a>`).join('')}</div>` : ''}
    ${head}${stats}
    ${section('To do', list(tasks, { showKind: true }))}
    ${section('Coming up', coming)}
    ${Object.entries(byForm).map(([k, xs]) => section(esc(k === 'Thing' ? 'Things' : k + 's'), list(xs))).join('')}
    ${section('Log', list(logs))}
    ${section('Recently done', list(recent))}
    ${!mine.length ? empty(q ? 'Nothing matches.' : `Nothing tagged #${esc(path)} yet. Add something below and it lands here.`) : ''}
    ${q ? section('Other', list(mine.filter((x) => x.type !== 'task' && x.type !== 'thing' && x.type !== 'log' && !x.rrule).slice(0, 20))) : ''}
    <p class="small center"><a class="btn sm ghost" href="#" data-act="tagSettings" data-tag="${esc(path)}">Tag settings</a></p>`;
}
function viewEntry(id) {
  const e = byId(id);
  if (!e) return empty('Not found.');
  const f = F(e);
  const groups = {}, occOf = new Map();
  const add = (k, o, occ) => { (groups[k] ||= []).push(o); if (occ) occOf.set(o.id + k, occ); };
  for (const l of outLinks(e.id)) { const o = byId(l.to_id); if (o) add(LINK_TYPES[l.type]?.[0] || l.type, o, l.to_occ && occLabel(o, l.to_occ)); }
  for (const l of inLinks(e.id)) { const o = byId(l.from_id); if (o && !(l.type === 'about' && o.type === 'task' && e.type === 'thing')) add(LINK_TYPES[l.type]?.[2] || l.type, o, l.to_occ && occLabel(e, l.to_occ)); }
  // A thing's tasks: its parts plus tasks about it ("DM Ada Lovelace" on a person).
  const parts = [...(groups.Parts || []), ...(e.type === 'thing' ? relatedTasks(e.id).concat(inLinks(e.id, 'about').map((l) => byId(l.from_id)).filter((x) => x && x.type === 'task' && done(x))) : [])];
  delete groups.Parts;
  const glist = (k, xs) => `<div class="list">${xs.map((o) => row(o, { showKind: true, extra: occOf.has(o.id + k) ? `<span class="chip">${esc(occOf.get(o.id + k))}</span>` : '' })).join('')}</div>`;
  const meets = parts.filter((x) => x.type === 'event' && x.rrule);
  const tasks = parts.filter((x) => x.type === 'task');
  const other = parts.filter((x) => !meets.includes(x) && !tasks.includes(x));
  const fields = f.fields.filter(([k]) => e.data[k] != null && e.data[k] !== '').map(([k, label, type]) => `<div><span>${esc(label)}</span>${type === 'url' || /^https?:/.test(e.data[k]) ? `<a href="${esc(e.data[k])}" target="_blank" rel="noopener">${esc(String(e.data[k]).replace(/^https?:\/\//, '').slice(0, 40))}</a>` : `<b>${esc(Array.isArray(e.data[k]) ? e.data[k].join(', ') : e.data[k])}</b>`}</div>`).join('');
  const open = tasks.filter((x) => !done(x)).sort(sortDate), fin = tasks.filter(done);
  const ctl = f.check ? checkBtn(done(e)) : f.statuses ? `<select class="pill st-${esc(e.status)}" data-act="status" aria-label="Status">${f.statuses.map((x) => `<option ${x === e.status ? 'selected' : ''}>${x}</option>`).join('')}</select>` : '';
  const prog = tasks.length ? `<div class="eprog"><span class="gbar"><span style="width:${Math.round((fin.length / tasks.length) * 100)}%"></span></span><span>${fin.length}/${tasks.length} done${open[0]?.date ? ' · next ' + esc(fmtDate(open[0].date)) : ''}</span></div>` : '';
  const sched = e.type === 'task' && !e.rrule && !done(e) && fk(e) !== 'shop' ? `<button class="btn sm ghost" data-act="schedule" data-eid="${e.id}">Schedule it</button>` : '';
  return `<div class="ehead" data-id="${e.id}"><div class="eh-top">${ctl}<span class="eh-k">${[e.date && esc(fmtDate(e.date)), e.rrule && esc(describeRule(e.rrule))].filter(Boolean).join(' · ') || esc(f.label)}</span>${sched}<button class="btn sm ghost" data-act="links" data-eid="${e.id}">Link</button><button class="btn sm ghost" data-act="edit">Edit</button></div>
      ${prog}
      ${(() => { const tt = sessTotals(e.id); return tt ? `<div class="eprog"><span class="gbar"><span style="width:${Math.min(100, Math.round((tt.actual / Math.max(1, tt.planned)) * 100))}%"></span></span><span>${minText(tt.actual)} worked of ${minText(tt.planned)} planned · ${tt.done}/${tt.n} sessions</span></div>` : ''; })()}
      ${fields ? `<div class="efields">${fields}</div>` : ''}
      ${e.notes ? `<p class="enotes ${e.notes.length > 320 || e.notes.split('\n').length > 7 ? 'clamp' : ''}" data-act="moreNotes">${esc(e.notes)}</p>` : ''}
      ${e.tags.length ? `<div class="etags">${e.tags.map((t) => `<a href="#/${areaHref(t)}">#${esc(t)}</a>`).join('')}</div>` : ''}</div>
    ${section('Meets', meets.length ? `<div class="list">${meets.map((m) => `<div class="row" data-id="${m.id}"><span class="dot" style="background:${colorOf(areaOf(m))}"></span><div class="main" data-act="edit"><div class="t">${esc(describeRule(m.rrule))}</div><div class="s">${esc(fmtTime(m.date.slice(11, 16)))}${m.minutes ? '–' + esc(fmtTime(addMinutes(m.date, m.minutes).slice(11, 16))) : ''}${m.data.location ? ' · ' + esc(m.data.location) : ''}</div></div></div>`).join('')}</div>` : '')}
    ${section('To do', list(open) || '', ` <button class="linkish" data-act="addChild" data-eid="${e.id}">+ add</button>`)}
    ${!open.length && e.type === 'thing' ? `<button class="btn ghost wide" data-act="addChild" data-eid="${e.id}">+ ${fk(e) === 'person' ? `DM ${esc(e.title)}` : `Add a task to ${esc(e.title)}`}</button>` : ''}
    ${section('Parts', list(other))}
    ${Object.entries(groups).map(([k, xs]) => section(esc(k), glist(k, xs))).join('')}
    ${fin.length ? `<details class="later"><summary>Done · ${fin.length}</summary>${list(fin)}</details>` : ''}`;
}

// ---------- links: one picker for every relation ----------
// The task is the from side of before/during/after; events, then things, are what it hangs on.
const RANK = { event: 3, thing: 2, task: 1, log: 0 };
const orient = (x, y) => ((RANK[x.type] ?? 1) > (RANK[y.type] ?? 1) ? { from: y, to: x } : { from: x, to: y });
const LINK_ORDER = ['before', 'during', 'after', 'part-of', 'about', 'session-of'];
const defaultRel = (x) => (x.type === 'thing' ? (['project', 'course'].includes(fk(x)) ? 'part-of' : 'about') : 'before');
// S.lk: { id (null while the entry is new), x (the entry or a stand-in {type, form, title}), occ, rel, q, pending: [], hide (link id managed elsewhere), open }
function lkStart(x, occ = null, extra = {}) {
  S.lk = { id: x.id || null, x, occ, rel: defaultRel(x), q: '', pending: [], hide: null, ...extra };
}
const lkX = () => (S.lk.id && byId(S.lk.id)) || S.lk.x;
const occLabel = (e, key) => fmtDate(occStart(e, key) || key);
function lkRowsHtml() {
  const x = lkX(), lk = S.lk;
  const rows = [];
  if (lk.id) {
    for (const l of outLinks(lk.id)) { const o = byId(l.to_id); if (o && l.id !== lk.hide) rows.push({ l, o, lbl: LINK_TYPES[l.type]?.[0] || l.type, occ: l.to_occ ? occLabel(o, l.to_occ) : '' }); }
    for (const l of inLinks(lk.id)) {
      const o = byId(l.from_id);
      if (!o || l.type === 'session-of' || o.type === 'log') continue;
      if (lk.occ && l.to_occ && l.to_occ !== lk.occ) continue;
      rows.push({ l, o, lbl: LINK_TYPES[l.type]?.[1] || l.type, occ: l.to_occ ? (lk.occ ? '' : occLabel(x, l.to_occ)) : x.rrule && lk.occ ? 'every one' : '' });
    }
  }
  rows.sort((a, b) => LINK_ORDER.indexOf(a.l.type) - LINK_ORDER.indexOf(b.l.type) || (a.o.date || '9').localeCompare(b.o.date || '9'));
  const pend = lk.pending.map((p, i) => ({ p, i, o: p.title ? { title: p.title, type: 'task' } : byId(p.other), lbl: LINK_TYPES[p.rel][0] }));
  const many = rows.length > 8 && lk.id;
  const html = [...(many ? rows.slice(0, 7) : rows).map(({ l, o, lbl, occ }) => `<div class="lrow ${o.type === 'task' && done(o) ? 'done' : ''}" data-lid="${l.id}" data-tid="${o.id}">
      ${o.type === 'task' ? checkBtn(done(o), 'lkToggle') : `<span class="dot" style="background:${colorOf(areaOf(o))}"></span>`}
      <span class="lk">${esc(lbl)}</span><a class="lt" href="#/e/${o.id}" data-act="closeSheet">${esc(o.title)}</a>${occ ? `<span class="chip">${esc(occ)}</span>` : ''}
      <button type="button" class="x" data-act="lkDel" aria-label="Remove link">×</button></div>`),
    ...pend.filter((x) => x.o).map(({ i, o, lbl, p }) => `<div class="lrow" data-pi="${i}"><span class="dot"></span><span class="lk">${esc(lbl)}</span><span class="lt">${esc(o.title)}</span>${p.occ ? `<span class="chip">${esc(occLabel(o, p.occ))}</span>` : ''}<button type="button" class="x" data-act="lkDel" aria-label="Remove">×</button></div>`)];
  if (many) html.push(`<a class="lrow more" href="#/e/${lk.id}" data-act="closeSheet">${rows.length - 7} more</a>`);
  return html.join('');
}
function lkPool() {
  return S.items.filter((i) => i.id !== S.lk.id && i.type !== 'log' && !['session', 'template', 'plan', 'place'].includes(fk(i)));
}
function lkResultsHtml() {
  const x = lkX(), lk = S.lk, q = lk.q.trim().toLowerCase(), t = today();
  const occChips = (i) => {
    const os = occurrences([i], t, addDays(t, 60), S.forms).filter((o) => !o.done).slice(0, 4);
    return `<div class="lres-o">${os.map((o) => `<button type="button" class="qchip" data-act="lkPick" data-tid="${i.id}" data-occ="${o.key}">${esc(fmtDate(o.start))}</button>`).join('')}<button type="button" class="qchip" data-act="lkPick" data-tid="${i.id}" data-occ="">Every one</button></div>`;
  };
  const item = (i, occ = null) => {
    const sub = [F(i).label, occ ? fmtDate(occStart(i, occ)) : i.rrule ? describeRule(i.rrule) : i.date && fmtDate(i.date)].filter(Boolean).join(' · ');
    const pick = !(i.rrule && i.type === 'event' && !occ);
    return `<div class="lres-r">${pick ? `<button type="button" class="lres-i ${done(i) ? 'done' : ''}" data-act="lkPick" data-tid="${i.id}" data-occ="${occ || ''}">` : '<div class="lres-i">'}<span class="t">${esc(i.title)}</span><span class="s">${esc(sub)}</span>${pick ? '</button>' : '</div>'}${pick ? '' : occChips(i)}</div>`;
  };
  if (!q) {
    // Suggestions: for a task, what is coming up; for anything else, open tasks that aren't linked to anything yet.
    if (x.type === 'task') {
      const os = occurrences(S.items.filter((i) => i.type === 'event' && i.id !== lk.id && fk(i) !== 'session'), t, addDays(t, 2), S.forms).filter((o) => !o.done && !(o.recurring ? false : done(o.e)) && (o.timed ? o.end : o.start + 'T23:59') >= localIso(new Date())).slice(0, 5);
      return os.map((o) => item(o.e, o.recurring ? o.key : null)).join('');
    }
    const near = (i) => Math.abs(daysBetween(x.date || t, i.date || t));
    return S.items.filter((i) => i.type === 'task' && F(i).check && i.id !== lk.id && !done(i) && !i.rrule && !repeatsAfter(i) && fk(i) !== 'shop' && !outLinks(i.id).length).sort((a, b) => near(a) - near(b)).slice(0, 4).map((i) => item(i)).join('');
  }
  const words = q.split(/\s+/);
  const hits = lkPool().filter((i) => words.every((w) => i.title.toLowerCase().includes(w)))
    .map((i) => ({ i, k: (i.title.toLowerCase().startsWith(q) ? 0 : 1) + (done(i) ? 2 : 0) + (i.type === 'thing' && x.type === 'thing' ? 1 : 0) }))
    .sort((a, b) => a.k - b.k || Math.abs(daysBetween(t, a.i.date || t)) - Math.abs(daysBetween(t, b.i.date || t))).slice(0, 6).map((h) => h.i);
  const exact = hits.some((i) => i.title.toLowerCase() === q);
  return hits.map((i) => item(i)).join('') + (exact ? '' : `<button type="button" class="lres-i new" data-act="lkNew"><span class="t">New task: ${esc(lk.q.trim())}</span></button>`);
}
function linkBox() {
  const x = lkX();
  return `<div class="lrows" id="lrows">${lkRowsHtml()}</div>
    <div class="lrel" role="radiogroup" aria-label="Relation">${LINK_PICK.map(([k, l]) => `<button type="button" class="qchip ${S.lk.rel === k ? 'on' : ''}" data-act="lkRel" data-k="${k}" role="radio" aria-checked="${S.lk.rel === k}">${l}</button>`).join('')}</div>
    <input id="lq" class="lq" placeholder="${x.type === 'task' ? 'Find an event or entry' : 'Find, or type a new task'}" autocomplete="off" enterkeyhint="go" aria-label="Find an entry to link" value="${esc(S.lk.q)}">
    <div class="lres" id="lres">${lkResultsHtml()}</div>`;
}
const lkRedraw = (rows = true) => {
  if (rows && $('#lrows')) $('#lrows').innerHTML = lkRowsHtml();
  if ($('#lres')) $('#lres').innerHTML = lkResultsHtml();
  const n = $('#lcount');
  if (n && S.lk.id) n.textContent = String(outLinks(S.lk.id).filter((l) => l.id !== S.lk.hide).length + inLinks(S.lk.id).filter((l) => l.type !== 'session-of').length || '');
};
// Where a new task linked to x lands in time: prep time for before, the start for during, the end for after.
function anchorStart(x, occ) {
  if (!x?.date) return null;
  if (x.rrule) { const k = occ || nextOcc(x)?.key; return k ? occStart(x, k) : null; }
  return x.date;
}
function newTaskDate(x, rel, occ) {
  const st = anchorStart(x, occ);
  if (!st || x.type === 'task') return null;
  if (rel === 'before') return prepFor(x, st);
  if (rel === 'during') return st;
  if (rel === 'after') return isTimed(st) ? addMinutes(st, x.minutes ?? F(x).defaultMinutes ?? 60) : st;
  return null;
}
// Links x (a saved entry) and y with a relation, picking the direction and the occurrence.
async function lkLink(x, y, rel, occ = null, xOcc = null) {
  const { from, to } = rel === 'session-of' ? (x.type === 'event' ? { from: x, to: y } : { from: y, to: x }) : orient(x, y);
  const toOcc = to.rrule && to.type === 'event' ? (to.id === x.id ? xOcc : occ) || null : null;
  const l = await link(from.id, to.id, rel, null, toOcc);
  if (rel === 'part-of' && to.type === 'thing') { const add = (to.tags || []).filter((t) => !(byId(from.id)?.tags || []).includes(t)); if (add.length) await patch(from.id, { add_tags: add }); }
  return l;
}
async function lkNewTask(x, rel, title, xOcc = null) {
  const occ = x.rrule && x.type === 'event' && ['before', 'during', 'after'].includes(rel) ? xOcc || nextOcc(x)?.key || null : xOcc;
  const asFrom = (RANK[x.type] ?? 1) <= RANK.task; // task-to-task: this one comes first
  return create({ type: 'task', title: cap(title), tags: x.tags || [], date: newTaskDate(x, rel, occ), links: [asFrom ? { type: rel, from: x.id } : { type: rel, to: x.id, occ: x.rrule ? occ : null }] });
}
async function applyPending(saved) {
  for (const p of S.lk?.pending || []) {
    if (p.title) await lkNewTask(saved, p.rel, p.title, p.occ);
    else { const y = byId(p.other); if (y) await lkLink(saved, y, p.rel, p.occ); }
  }
}
async function lkPick(tid, occ) {
  const y = byId(tid);
  if (!y) return;
  const lk = S.lk;
  if (!lk.id) lk.pending.push({ rel: lk.rel, other: y.id, occ: occ || null });
  else await lkLink(byId(lk.id), y, lk.rel, occ || null, lk.occ);
  lk.q = '';
  const q = $('#lq'); if (q) q.value = '';
  lkRedraw();
}
async function lkNew(title) {
  const lk = S.lk;
  if (!title.trim()) return;
  if (!lk.id) lk.pending.push({ rel: lk.rel, title: title.trim(), occ: lk.occ });
  else await lkNewTask(byId(lk.id), lk.rel, title.trim(), lk.occ);
  lk.q = '';
  const q = $('#lq'); if (q) { q.value = ''; q.focus(); }
  lkRedraw();
}
// The link picker on its own, from an entry page.
function openLinks(e, occ = null) {
  lkStart(e, occ);
  S.sheet = null;
  sheetForm.innerHTML = `<div class="sheet-h"><b>${esc(e.title)}${occ ? ` <span class="muted">${esc(occLabel(e, occ))}</span>` : ''}</b><button value="cancel" class="x" aria-label="Close">×</button></div>
    <div class="lbox solo">${linkBox()}</div>
    <div class="sheet-f"><span></span><button value="cancel" class="btn">Done</button></div>`;
  showSheet();
  setTimeout(() => $('#lq')?.focus(), 60);
}

// ---------- edit sheet ----------
const sheet = $('#sheet');
const sheetForm = $('#sheet-form');
const UNITS = ['', 'count', 'lb', 'oz', 'g', 'kg', 'pack', 'bag', 'can', 'jar', 'bottle', 'box', 'dozen', 'cup', 'tbsp', 'tsp', 'gal', 'L'];
function fieldHtml([key, label, type = 'text', opts], val) {
  const v = val ?? '';
  if (type === 'textarea') return `<label>${label}<textarea name="${key}" rows="3">${esc(v)}</textarea></label>`;
  if (type === 'select') return `<label>${label}<select name="${key}"><option value=""></option>${opts.map((o) => `<option ${o === v ? 'selected' : ''}>${o}</option>`).join('')}</select></label>`;
  if (type === 'loc') return `<label>${label}<input name="${key}" value="${esc(v)}" list="placelist"><datalist id="placelist">${places().map((p) => `<option value="${esc(p.title)}">`).join('')}</datalist></label>`;
  if (type === 'place') return `<label>${label}<select name="${key}"><option value=""></option>${places().map((p) => `<option ${p.title === v ? 'selected' : ''}>${esc(p.title)}</option>`).join('')}</select></label>`;
  if (type === 'qty') {
    const m = String(v).match(/^\s*([\d.\/½¼¾–-]+)\s*(.*)$/);
    const amt = m ? m[1] : '', unit = m ? m[2].trim() : String(v).trim();
    const known = UNITS.includes(unit);
    return `<div class="grid2 qty"><label>${label}<input name="${key}__n" value="${esc(amt || (!known ? unit : ''))}" inputmode="decimal" placeholder="2"></label><label>Unit<select name="${key}__u">${UNITS.map((u) => `<option ${u === unit || (!unit && u === '') ? 'selected' : ''} value="${u}">${u || '—'}</option>`).join('')}</select></label></div>`;
  }
  if (type === 'list') return `<label>${label}<textarea name="${key}" rows="2">${esc(Array.isArray(v) ? v.join(', ') : v)}</textarea></label>`;
  return `<label>${label}<input name="${key}" type="${type === 'url' ? 'url' : type}" value="${esc(v)}" ${type === 'number' ? 'inputmode="decimal" step="any"' : ''}></label>`;
}
const grow = (ta) => { ta.style.height = 'auto'; const h = ta.scrollHeight + 2; ta.style.height = Math.min(h, 320) + 'px'; ta.style.overflowY = h > 320 ? 'auto' : 'hidden'; };
const showSheet = () => {
  if (!sheet.open) sheet.showModal();
  sheet.scrollTop = 0;
  sheetForm.querySelectorAll('textarea').forEach(grow);
  fades(sheetForm);
};
// Horizontal chip rows: fade the edge that has more, and keep the selected one in view.
const SCROLLERS = '.seg, .cats, .fchips, .qfood, .qd, .qchips';
function fade(el) {
  const max = el.scrollWidth - el.clientWidth;
  el.classList.toggle('ovf-l', el.scrollLeft > 4);
  el.classList.toggle('ovf-r', max - el.scrollLeft > 4);
}
function fades(root = document) {
  for (const el of root.querySelectorAll(SCROLLERS)) {
    const on = el.querySelector('.on');
    if (on && el.scrollWidth > el.clientWidth) {
      const l = on.getBoundingClientRect().left - el.getBoundingClientRect().left + el.scrollLeft, r = l + on.offsetWidth;
      if (l < el.scrollLeft + 20 || r > el.scrollLeft + el.clientWidth - 20) el.scrollLeft = Math.max(0, l - (el.clientWidth - on.offsetWidth) / 2);
    }
    fade(el);
  }
}
document.addEventListener('scroll', (e) => { if (e.target.matches?.(SCROLLERS)) fade(e.target); }, true);
document.addEventListener('input', (e) => { if (e.target.tagName === 'TEXTAREA' && sheet.contains(e.target)) grow(e.target); });
sheetForm.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && e.target.classList?.contains('tp-in')) { e.preventDefault(); const v = e.target.value.trim(); if (v) tpSet([...tpGet(), v]); setTimeout(() => $('#tagpick .tp-in')?.focus(), 0); return; } if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { const b = sheetForm.querySelector('.sheet-f button[value="save"]'); if (b) { e.preventDefault(); b.click(); } } });
sheetForm.addEventListener('toggle', (e) => { if (e.target.open) e.target.querySelectorAll('textarea').forEach(grow); }, true);
function sessEditRow(s) {
  const mins = [30, 45, 60, 90, 120, 180];
  return `<div class="sessrow" data-sid="${esc(s.id)}">
    <input type="date" value="${esc(s.date.slice(0, 10))}" aria-label="Session date">
    <input type="time" value="${esc(s.date.slice(11, 16))}" aria-label="Session start">
    <select aria-label="Planned length">${mins.map((n) => `<option value="${n}" ${n === Number(s.minutes || 60) ? 'selected' : ''}>${n < 60 ? n + 'm' : n / 60 + 'h'}</option>`).join('')}</select>
    <input type="number" inputmode="numeric" class="sess-act" value="${esc(s.data?.actual ?? '')}" placeholder="actual" aria-label="Actual minutes">
    <button type="button" class="x" data-act="sessDel" aria-label="Remove session">×</button>
  </div>`;
}
const WEEKDAYS = ['MO', 'TU', 'WE', 'TH', 'FR', 'SA', 'SU'];
function repeatHtml(rrule, date, after = 0, isTask = false) {
  const r = parseRule(rrule);
  const mode = after ? 'after' : !r ? '' : r.freq === 'WEEKLY' && r.interval === 2 ? 'biweekly' : r.freq === 'DAILY' && r.interval > 1 ? 'ndays' : r.freq.toLowerCase();
  const days = r?.byday?.map((x) => x.slice(-2)) || (date ? [dowOf(date.slice(0, 10))] : []);
  const weekly = mode === 'weekly' || mode === 'biweekly';
  const opts = [['', 'Does not repeat'], ['daily', 'Every day'], ['ndays', 'Every few days'], ['weekly', 'Every week'], ['biweekly', 'Every other week'], ['monthly', 'Every month'], ...(isTask ? [['after', 'Again after done']] : [])];
  const n = after || (mode === 'ndays' ? r.interval : 2);
  return `<div class="rep"><div class="grid2"><label>Repeat<select name="_rep" data-act="repMode">${opts.map(([v, l]) => `<option value="${v}" ${v === mode ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
    <label class="rep-n" ${mode === 'after' || mode === 'ndays' ? '' : 'hidden'}>Every (days)<input type="number" name="_n" inputmode="numeric" min="1" value="${esc(n)}"></label>
    <label class="rep-until" ${mode && mode !== 'after' ? '' : 'hidden'}>Until<input type="date" name="_until" value="${esc(r?.until?.slice(0, 10) || '')}"></label></div>
    <div class="rep-days" ${weekly ? '' : 'hidden'}>${WEEKDAYS.map((d) => `<label class="dbox"><input type="checkbox" name="_byday" value="${d}" ${days.includes(d) ? 'checked' : ''}><span>${d[0] + d[1].toLowerCase()}</span></label>`).join('')}</div></div>`;
}
function readRepeat(f, date) {
  const mode = f.get('_rep');
  if (!mode || mode === 'after') return null;
  const until = f.get('_until') || null;
  const r = { freq: mode === 'biweekly' ? 'WEEKLY' : mode === 'ndays' ? 'DAILY' : mode.toUpperCase(), interval: mode === 'biweekly' ? 2 : mode === 'ndays' ? Math.max(1, Number(f.get('_n')) || 2) : 1, until: until ? until + 'T23:59' : null };
  if (r.freq === 'WEEKLY') { const bd = f.getAll('_byday'); r.byday = bd.length ? bd : [dowOf(date.slice(0, 10))]; }
  return ruleString(r);
}
const thingOptions = (forms, sel) => forms.map((k) => { const xs = of(k).filter((x) => !done(x) || x.id === sel); return xs.length ? `<optgroup label="${esc(S.forms[k].label)}">${xs.map((x) => `<option value="${x.id}" ${x.id === sel ? 'selected' : ''}>${esc(x.title)}</option>`).join('')}</optgroup>` : ''; }).join('');
const entryLabel = (x) => `${x.title} · ${F(x).label}${x.date ? ' · ' + fmtDate(x.date) : ''}`;

// The area page an entry belongs to (Jobs, School, ...), linked from its editor.
function sheetArea(it) {
  if (!it) return '';
  const a = areaOf(it);
  if (!a || ['events', 'other', 'calendar'].includes(a) || !(BUILTIN.has(a) || tagCfg(a).tile)) return '';
  return `<a class="sheet-area" href="#/${areaHref(a)}" data-act="closeSheet" style="--c:${colorOf(a)}"><i></i>${esc(areaLabel(a))} ›</a>`;
}
function openSheet(form, it = null, preset = {}, occKey = null) {
  const f = S.forms[form] || FORMS[form];
  const type = f.type;
  let d = it?.data || preset.data || {};
  const ck = form === 'friend' && it ? checkinOf(it) : null;
  if (ck) d = { ...d, every: EVERY_BY_DAYS[repeatsAfter(ck)] || 'week', action: ck.title.endsWith(it.title) ? ck.title.slice(0, -it.title.length).trim() : 'Check in with', time: isTimed(ck.date) ? ck.date.slice(11, 16) : '' };
  const ov = it?.rrule && occKey ? it.data.occ?.[occKey] || {} : null;
  const date = ov ? ov.start || occKey + it.date.slice(10) : it?.date || ck?.date?.slice(0, 10) || preset.date || '';
  const mins = ov?.minutes ?? it?.minutes ?? preset.minutes ?? '';
  S.sheet = { form, id: it?.id || null, occKey: ov ? occKey : null, preset };
  const prim = new Set(f.primary || []);
  const fields = f.fields.filter(([k]) => k !== 'minutes' || type === 'thing');
  const fieldVal = (k) => (k === 'minutes' ? it?.minutes ?? preset.minutes : d[k]);
  const primaryHtml = fields.filter((x) => prim.has(x[0]) || (type === 'event' && x[0] === 'location')).map((x) => fieldHtml(x, fieldVal(x[0]))).join('');
  const moreFields = fields.filter((x) => !prim.has(x[0]) && !(type === 'event' && x[0] === 'location'));
  const remind = !f.noDate && type !== 'log' && type !== 'thing' || ['person', 'startup', 'project', 'application'].includes(form)
    ? `<label>Remind me<select name="_remind">${REMIND.map(([v, l]) => `<option value="${v}" ${String(d.remind ?? '') === v ? 'selected' : ''}>${l}</option>`).join('')}</select></label>` : '';
  // Part-of picker, for forms that always belong to something (assignment -> course, class -> course). Everything else links below.
  const curParent = f.parent ? (it ? parentOf(it, 'part-of', f.parent) : preset.parent ? byId(preset.parent) : null) : null;
  const parentHtml = f.parent ? `<label>${esc(S.forms[f.parent].label)}<select name="_parent"><option value=""></option>${thingOptions([f.parent], curParent?.id)}</select></label>` : '';
  // Links: what this is before, during, after, part of or related to. Saved entries link right away; new ones on Save.
  lkStart(it || { type, form, title: preset.title || '', date: preset.date || null, rrule: preset.rrule || null, tags: preset.tags || [], data: d }, ov ? occKey : null, { hide: curParent && it ? outLinks(it.id, 'part-of').find((l) => l.to_id === curParent.id)?.id : null });
  if (!it) {
    for (const t of preset.prep || []) S.lk.pending.push({ rel: 'before', title: t });
    for (const l of preset.links || []) S.lk.pending.push({ rel: l.type, other: l.to, occ: l.occ || null });
    if (preset.parent && !f.parent && byId(preset.parent)) S.lk.pending.push({ rel: byId(preset.parent).type === 'thing' && fk(byId(preset.parent)) === 'person' ? 'about' : 'part-of', other: preset.parent });
  }
  const nLinks = it ? outLinks(it.id).filter((l) => l.id !== S.lk.hide).length + inLinks(it.id).filter((l) => l.type !== 'session-of').length : S.lk.pending.length;
  const leadHtml = f.prep && type !== 'task' && !ov ? `<label class="lead">Prep reminder<select name="_prep_lead">${PREP_LEAD.map(([v, l]) => `<option value="${v}" ${(d.prep_lead || 'night') === v ? 'selected' : ''}>${l}</option>`).join('')}</select></label>` : '';
  const prep = type === 'log' ? '' : `<details class="block fold lbox" ${nLinks || (type === 'event' && !it) ? 'open' : ''}>
      <summary class="block-h"><b>${icon('link', 16)} Links</b><span class="fold-n" id="lcount">${nLinks || ''}</span></summary>
      ${linkBox()}${leadHtml}
    </details>`;
  const sessList = it ? sessionsOf(it.id) : [];
  const sess = f.sessions && !ov ? `<details class="block fold" ${sessList.length ? 'open' : ''}>
      <summary class="block-h"><b>${icon('clock', 16)} Work sessions</b>${(() => { const tt = it && sessTotals(it.id); return tt ? `<span class="fold-n">${minText(tt.actual)} of ${minText(tt.planned)}</span>` : ''; })()}<button type="button" class="linkish" data-act="sessAdd">+ Add</button></summary>
      <div id="sessions">${sessList.map(sessEditRow).join('')}</div>
    </details>` : '';
  // Turn a task into an event (or back), or give it a time block.
  const acts = it && !ov ? [
    type === 'task' && !it.rrule && fk(it) !== 'shop' && `<button value="save" class="btn sm ghost" data-act="then" data-then="schedule">Schedule it</button>`,
    type === 'task' && !it.form && `<button value="save" class="btn sm ghost" data-act="then" data-then="toEvent">Make it an event</button>`,
    type === 'event' && !['gym', 'class', 'session'].includes(form) && `<button value="save" class="btn sm ghost" data-act="then" data-then="toTask">Make it a task</button>`,
    (type === 'event' || type === 'task') && '<button type="button" class="btn sm ghost" data-act="asTemplate">Save as template</button>',
  ].filter(Boolean).join('') : '';
  const linksHtml = acts ? `<div class="acts">${acts}</div>` : '';
  const repeatBlock = !ov && ((type === 'event' && (f.recur || it?.rrule)) || (type === 'task' && !f.noDate)) ? repeatHtml(it?.rrule || preset.rrule, date, repeatsAfter(it || preset), type === 'task') : '';
  const knownTags = [...new Set([...Object.keys(S.tags), ...S.items.flatMap((x) => x.tags || [])])].sort();
  const tagsVal = (it ? it.tags : preset.tags || f.tags || []).join(', ');
  const timeInputs = f.dateOnly ? '<span></span>' : `<label>Time <span class="muted">(optional)</span><input type="time" name="_time" value="${date.slice(11, 16)}"></label>`;
  const dateRow = f.noDate ? '' : `<div class="grid2"><label>${esc(f.dateLabel || 'Date')}<input type="date" name="_date" value="${date.slice(0, 10)}"></label>${form === 'pantry' ? `<label>Shelf-life preset<select data-act="shelf"><option value="">pick…</option>${SHELF.map(([l, n], i) => `<option value="${i}">${esc(l)} · ${n}d</option>`).join('')}</select></label>` : timeInputs}</div>`;
  const lenRow = type === 'event' || (type === 'task' && !f.noDate) ? `<label>Length (min)<input type="number" name="_minutes" inputmode="numeric" value="${esc(mins)}" placeholder="${esc(f.defaultMinutes ?? '')}"></label>` : '';
  const occBar = ov ? `<div class="occbar"><span class="occ-r">${icon('repeat', 14)} ${esc(describeRule(it.rrule))}</span><div class="seg2"><label><input type="radio" name="_scope" value="one" checked>This one</label><label><input type="radio" name="_scope" value="all">Every one</label></div><button type="button" class="btn sm ghost" data-act="occSkip">Skip this one</button></div>` : '';
  const statusHtml = f.statuses && !(f.check && !it) && !ov ? `<label>Status<select name="_status">${f.statuses.map((s) => `<option ${s === (it?.status || preset.status) ? 'selected' : ''}>${s}</option>`).join('')}</select></label>` : '';
  const top = [type === 'event' ? lenRow : '', statusHtml, parentHtml].filter(Boolean);
  const topHtml = top.length === 3 ? `<div class="grid2">${top[0]}${top[1]}</div>${top[2]}` : top.length === 2 ? `<div class="grid2">${top.join('')}</div>` : top.join('');
  const taskLen = type !== 'event' && type !== 'log' && lenRow && !f.dateOnly ? lenRow : '';
  sheetForm.innerHTML = `
    <div class="sheet-h kind"><b>${it ? esc(f.label) : 'New ' + esc(f.label.toLowerCase())}</b>${sheetArea(it)}<button value="cancel" class="x" formnovalidate aria-label="Close">×</button></div>
    <input name="_title" class="big-title" value="${esc(it?.title || preset.title || '')}" placeholder="${esc(f.title || f.label)}" required aria-label="${esc(f.title || 'Title')}">
    ${occBar}
    ${dateRow}
    ${f.noDate ? '' : `<div class="qd">${[['today', 'Today'], ['tomorrow', 'Tomorrow'], ['+1', '+1 day'], ['+7', '+1 week']].map(([v, l]) => `<button type="button" class="qchip" data-act="qd" data-v="${v}">${l}</button>`).join('')}${f.dateOnly ? '' : [['-30', '−30m'], ['+30', '+30m'], ['+60', '+1h']].map(([v, l]) => `<button type="button" class="qchip" data-act="qt" data-v="${v}">${l}</button>`).join('')}<button type="button" class="qchip" data-act="qd" data-v="clear">No date</button></div>`}
    ${topHtml}
    ${primaryHtml}
    ${(() => { const pl = placeOf(d.location); if (!pl || pl.title === 'Home') return ''; const o = date.length > 10 ? openAt(pl.title, date) : null; return `<div class="placeline">${o === false ? '<span class="chip late">closed then</span>' : o ? '<span class="chip ok">open then</span>' : ''}<a class="btn sm ghost" href="${mapsUrl(P(pl))}" target="_blank" rel="noopener">Directions to ${esc(pl.title)}</a></div>`; })()}
    <label>Notes<textarea name="_notes" rows="2">${esc(ov?.notes ?? (it?.notes || preset.notes || ''))}</textarea></label>
    ${prep}
    <div class="field-l">Tags</div>${tagPicker(it ? it.tags : preset.tags || f.tags || [])}
    ${taskLen || moreFields.length || remind || repeatBlock || sess || linksHtml ? `<details class="more"><summary>More</summary>${taskLen}${repeatBlock}${moreFields.map((x) => fieldHtml(x, fieldVal(x[0]))).join('')}${remind}${sess}${linksHtml}</details>` : ''}
    <div class="sheet-f">
      ${it ? '<button value="delete" class="btn ghost danger" formnovalidate>Delete</button>' : '<span></span>'}
      <button value="save" class="btn">Save</button>
    </div>`;
  showSheet();
  if (!it) setTimeout(() => sheetForm._title?.focus(), 60);
}
const PICK = [
  ['Tasks', [['task', 'task'], ['assignment', 'doc'], ['shop', 'cart'], ['application', 'send']]],
  ['Events', [['event', 'star'], ['interview', 'jobs'], ['chat', 'person'], ['class', 'cap'], ['gym', 'gym']]],
  ['Things', [['thing', 'thing'], ['project', 'code'], ['course', 'school'], ['meal', 'food'], ['person', 'person'], ['startup', 'rocket'], ['friend', 'people'], ['pantry', 'box'], ['goal', 'target'], ['place', 'places']]],
  ['Log', [['food', 'flame'], ['weigh', 'scale']]],
];
function openPicker(preset = {}) {
  S.pickPreset = preset;
  const tpls = templates();
  sheetForm.innerHTML = `
    <div class="sheet-h"><b>Add</b><button value="cancel" class="x" aria-label="Close">×</button></div>
    ${tpls.length ? `<h3>Templates</h3><div class="tpls">${tpls.map((t) => `<button type="button" class="qchip" data-act="useTpl" data-tid="${t.id}">${esc(t.title)}</button>`).join('')}</div>` : ''}
    ${PICK.map(([g, ks]) => `<h3>${g}</h3><div class="picker">${ks.map(([k, ic]) => `<button type="button" class="pick" data-act="pick" data-k="${k}"><span class="pe">${icon(ic, 22)}</span><span>${esc(S.forms[k].label)}</span></button>`).join('')}</div>`).join('')}`;
  showSheet();
}
function openForm(k, preset = {}) {
  if (k === 'place') return openPlace(null);
  const pt = pageTag();
  const f = S.forms[k];
  const tags = [...new Set([...(f.tags || []), ...(pt && !(f.tags || []).some((t) => hasTag({ tags: [t] }, pt) || hasTag({ tags: [pt] }, t)) ? [pt] : [])])];
  openSheet(k, null, { ...preset, tags });
}
sheetForm.addEventListener('change', (e) => {
  if (e.target.dataset.act === 'shelf' && e.target.value !== '') {
    const [, n, w] = SHELF[Number(e.target.value)];
    sheetForm._date.value = addDays(today(), n);
    if (sheetForm.where) sheetForm.where.value = w;
  }
  if (e.target.dataset.act === 'repMode') {
    const dd = sheetForm.querySelector('.rep-days'), un = sheetForm.querySelector('.rep-until');
    if (dd) dd.hidden = !['weekly', 'biweekly'].includes(e.target.value);
    if (un) un.hidden = !e.target.value || e.target.value === 'after';
    const nn = sheetForm.querySelector('.rep-n');
    if (nn) nn.hidden = !['after', 'ndays'].includes(e.target.value);
  }
});
const parseTags = (s) => [...new Set(String(s || '').split(',').map(normTag).filter(Boolean))];

sheet.addEventListener('close', async () => {
  const action = sheet.returnValue;
  sheet.returnValue = '';
  if (action !== 'save' && action !== 'delete') return;
  if (!S.sheet) return;
  const fd = new FormData(sheetForm);
  const { form, id, occKey, preset } = S.sheet;
  const f = S.forms[form];
  const prev = id ? byId(id) : null;
  try {
    if (action === 'delete') {
      const prepN = prepTasks(id).filter((t) => !done(t)).length;
      if (!confirm(prev.rrule ? 'Delete every occurrence?' : prepN ? `Delete this and its ${prepN} before-task${prepN > 1 ? 's' : ''}?` : 'Delete this?')) return;
      await remove(id, 'before');
      render();
      return;
    }
    const data = {};
    for (const [key, , ftype] of f.fields) {
      if (key === 'minutes' && f.type !== 'thing') continue;
      if (ftype === 'qty') {
        if (!fd.has(key + '__n')) continue;
        const n = String(fd.get(key + '__n') || '').trim(), u = fd.get(key + '__u') || '';
        data[key] = n ? `${n}${u && u !== 'count' ? ' ' + u : ''}` : u && u !== 'count' ? u : null;
        continue;
      }
      let v = fd.get(key);
      if (v === null) continue;
      if (ftype === 'list') v = String(v || '').split(',').map((s) => s.trim()).filter(Boolean);
      else if (ftype === 'number') v = v === '' ? null : Number(v);
      else v = v === '' ? null : v;
      data[key] = v;
    }
    let minutes = fd.has('_minutes') ? (fd.get('_minutes') === '' ? null : Number(fd.get('_minutes'))) : undefined;
    if (f.type === 'thing' && 'minutes' in data) { minutes = data.minutes; delete data.minutes; }
    if (fd.has('_remind')) data.remind = fd.get('_remind') || null;
    // A friend's cadence lives on its check-in task (a repeating task linked about the friend).
    const cadence = form === 'friend' ? { every: data.every, action: data.action, time: data.time } : null;
    if (cadence) { for (const k of ['every', 'action', 'time']) data[k] = null; }
    if (f.prep && fd.has('_prep_lead')) data.prep_lead = fd.get('_prep_lead') || 'night';
    const date = fd.get('_date') ? fd.get('_date') + (fd.get('_time') ? 'T' + fd.get('_time') : '') : null;
    const notes = String(fd.get('_notes') || '').trim() || null;
    const tags = parseTags(fd.get('_tags'));
    const title = String(fd.get('_title') || '').trim();

    // A single occurrence of a recurring event.
    if (occKey && fd.get('_scope') === 'one') {
      const orig = occKey + prev.date.slice(10);
      const ov = {};
      ov.start = date && date !== orig ? date : null;
      ov.minutes = minutes != null && minutes !== prev.minutes ? minutes : null;
      ov.location = data.location && data.location !== prev.data.location ? data.location : null;
      ov.notes = notes && notes !== prev.notes ? notes : null;
      await setOcc(prev, occKey, ov);
      if (title !== prev.title) await patch(prev.id, { title });
      render();
      return;
    }

    const body = { title, date, notes, tags, data };
    if (minutes !== undefined) body.minutes = minutes;
    if (f.statuses && fd.has('_status')) body.status = fd.get('_status') || f.statuses[0];
    if ((f.type === 'event' || f.type === 'task') && fd.has('_rep')) {
      const mode = fd.get('_rep');
      if (mode && !body.date) body.date = today();
      body.rrule = body.date ? readRepeat(fd, body.date) : null;
      if (f.type === 'task') body.data.repeat = mode === 'after' ? { after: Math.max(1, Number(fd.get('_n')) || 1) } : null;
    }
    let saved;
    if (prev) {
      if (prev.date && date && prev.rrule && body.rrule && prev.date.slice(0, 10) !== date.slice(0, 10)) body.data.occ = null; // series moved: old exceptions no longer apply
      saved = await patch(id, body);
    } else {
      body.type = f.type;
      body.form = S.forms[form].type === form ? null : form;
      if (form === 'pantry') body.data.added = today();
      if (f.statuses && !body.status) body.status = preset.status || f.statuses[0];
      saved = await create(body);
      toast(`Added ${f.label.toLowerCase()}`);
    }
    if (!prev && preset.tpl) { const t = byId(preset.tpl); if (t) await applyTemplate(t, saved); }
    if (cadence) {
      const c = checkinOf(saved);
      if (cadence.every) {
        const n = EVERY_DAYS[cadence.every] || 7;
        const day = date ? date.slice(0, 10) : c?.date?.slice(0, 10) || addDays(today(), n);
        const t = { title: `${cadence.action || 'Check in with'} ${saved.title}`, date: day + (cadence.time ? 'T' + cadence.time : ''), tags: saved.tags, data: { repeat: { after: n } } };
        if (c) await patch(c.id, t); else await create({ type: 'task', status: 'todo', ...t, links: [{ type: 'about', to: saved.id }] });
      } else if (c) await remove(c.id);
      if (saved.date) saved = await patch(saved.id, { date: null });
    }
    // Part of
    if (fd.has('_parent')) {
      const want = fd.get('_parent') || null;
      const cur = outLinks(saved.id, 'part-of').find((l) => { const o = byId(l.to_id); return o && (f.parent ? fk(o) === f.parent : ['project', 'course'].includes(fk(o))); });
      if ((cur?.to_id || null) !== want) {
        if (cur) await unlink(cur.id);
        if (want) {
          await link(saved.id, want, 'part-of');
          const pt = byId(want)?.tags || [];
          const add = pt.filter((t) => !saved.tags.includes(t));
          if (add.length) saved = await patch(saved.id, { add_tags: add });
        }
      }
    }
    // Links picked while the entry was new; prep tasks of a saved one follow it on the server when it moves.
    if (!prev) await applyPending(saved);
    // A time block for an undated task makes that its time.
    const blockOf = !prev && form === 'session' && (preset.links || []).find((l) => l.type === 'session-of');
    if (blockOf && byId(blockOf.to) && !byId(blockOf.to).date && saved.date) await patch(blockOf.to, { date: saved.date });
    // Work sessions are events linked session-of this entry.
    if (f.sessions && sheetForm.querySelector('#sessions')) {
      const rows = [...sheetForm.querySelectorAll('.sessrow')].map((r) => { const [di, ti, sel] = r.querySelectorAll('input, select'); const ac = r.querySelector('.sess-act'); return { sid: r.dataset.sid, date: di.value ? `${di.value}T${ti.value || '15:00'}` : null, minutes: Number(sel.value), actual: ac?.value === '' || !ac ? null : Number(ac.value) }; });
      const existing = sessionsOf(saved.id);
      for (const s of existing) if (!rows.some((r) => r.sid === s.id)) await remove(s.id);
      for (const r of rows) {
        if (!r.date) continue;
        const ex = existing.find((s) => s.id === r.sid);
        if (ex) { if (ex.date !== r.date || ex.minutes !== r.minutes || (ex.data.actual ?? null) !== r.actual) await patch(ex.id, { date: r.date, minutes: r.minutes, data: { actual: r.actual }, ...(r.actual != null && !done(ex) ? { status: 'done' } : {}) }); }
        else await create({ type: 'event', form: 'session', title: saved.title, status: r.actual != null ? 'done' : 'upcoming', date: r.date, minutes: r.minutes, tags: saved.tags, data: r.actual != null ? { actual: r.actual } : {}, links: [{ type: 'session-of', to: saved.id }] });
      }
      if (prev && prev.title !== saved.title) for (const s of sessionsOf(saved.id)) await patch(s.id, { title: saved.title });
    }
    const then = S.then;
    S.then = null;
    if (then) await afterSave(then, byId(saved.id) || saved);
    else render();
  } catch (e) { toast('Error: ' + e.message); }
});
// Sheet actions that save first: give a task a time block, or turn a task into an event and back.
async function afterSave(then, x) {
  if (then === 'schedule') return scheduleTask(x);
  if (then === 'toEvent' || then === 'toTask') {
    const toEvent = then === 'toEvent', wasDone = done(x);
    const n = await patch(x.id, { type: toEvent ? 'event' : 'task', form: null, status: wasDone ? 'done' : toEvent ? 'upcoming' : 'todo', ...(toEvent && !x.date ? { date: S.day || today() } : {}) });
    toast(toEvent ? 'Now an event' : 'Now a task', { label: 'Undo', fn: async () => { await patch(x.id, { type: x.type, form: x.form, status: x.status, date: x.date }); render(); } });
    render();
    return n;
  }
  render();
}
function scheduleTask(t) {
  const day = t.date?.slice(0, 10) || S.day || today();
  const h = new Date().getHours() + 1;
  const time = isTimed(t.date || '') ? t.date.slice(11, 16) : day === today() && h < 23 ? `${pad(h)}:00` : '09:00';
  if (sheet.open) sheet.close();
  openSheet('session', null, { title: t.title, date: `${day}T${time}`, minutes: t.minutes || 60, tags: t.tags, links: [{ type: 'session-of', to: t.id }] });
}

function openRecipe(m) {
  const ings = m.data.ingredients || [];
  sheetForm.innerHTML = `
    <div class="sheet-h"><b>${esc(m.title)}</b><button value="cancel" class="x" aria-label="Close">×</button></div>
    <p class="small muted">${[m.minutes && m.minutes + ' min', m.data.servings && m.data.servings + ' servings', m.data.kcal && m.data.kcal + ' kcal', m.data.protein && m.data.protein + 'g protein', m.data.carbs != null && m.data.carbs + 'g carbs', m.data.fat != null && m.data.fat + 'g fat', m.data.cooked && `cooked ${m.data.cooked}×`].filter(Boolean).join(' · ')}</p>
    ${m.data.kcal ? `<div class="row-btns"><button type="button" class="btn sm" data-act="eatMeal" data-mid="${m.id}" data-n="1">Log a serving</button><button type="button" class="btn sm ghost" data-act="eatMeal" data-mid="${m.id}" data-n="0.5">Half</button><button type="button" class="btn sm ghost" data-act="eatMeal" data-mid="${m.id}" data-n="1.5">1.5×</button></div>` : ''}
    <h3>Ingredients</h3>
    <div class="ing-list">${ings.map((i, n) => { const nm = i.replace(/\?$/, ''); const h = have(i); return `<label class="ing ${h ? 'have' : ''}"><input type="checkbox" data-n="${n}" ${!h && !i.endsWith('?') ? 'checked' : ''}><span>${esc(nm)}${i.endsWith('?') ? ' <span class="muted">(optional)</span>' : ''}</span>${h ? '<span class="small">have</span>' : `<span class="small muted">${esc(storeFor(nm))}</span>`}</label>`; }).join('')}</div>
    <button type="button" class="btn wide" data-act="toCart" data-mid="${m.id}">Add checked to cart</button>
    <h3>Steps</h3><ol>${String(m.data.steps || '').split('\n').filter(Boolean).map((x) => `<li>${esc(x.replace(/^\d+[.)]\s*/, ''))}</li>`).join('')}</ol>
    ${m.notes ? `<p class="note">${esc(m.notes)}</p>` : ''}
    ${/^https?:\/\//.test(m.data.source_url || '') ? `<p class="small"><a href="${esc(m.data.source_url)}" target="_blank" rel="noopener">${esc(m.data.source_name || 'Original recipe')}</a></p>` : ''}
    <div class="sheet-f"><button type="button" class="btn ghost" data-act="editId" data-eid="${m.id}">Edit</button><button type="button" class="btn" data-act="cooked" data-mid="${m.id}">Cooked it</button></div>`;
  S.sheet = null;
  showSheet();
}
const MEAT = /chicken|turkey|fish|salmon|shrimp|tilapia|lamb|goat|paneer|tofu/i;
const storeFor = (name) => (MEAT.test(name) ? 'H Mart' : 'Schnucks');

function openExercise(name) {
  const g = gym();
  const e = Object.values(g.sessions).flat().find((x) => x.name === name);
  if (!e) return;
  const notes = (S.settings.exnotes || {})[name] || '';
  const hist = of('lift').filter((l) => l.data.sets?.[name]).sort(sortDate).reverse().slice(0, 8);
  sheetForm.innerHTML = `
    <div class="sheet-h"><b>${esc(e.name)}</b><button value="cancel" class="x" aria-label="Close">×</button></div>
    <p class="small muted">${esc(e.sets)}</p>
    <div class="video"><iframe src="https://www.youtube-nocookie.com/embed/${e.video}?rel=0&playsinline=1" title="${esc(e.name)} tutorial" allow="encrypted-media; picture-in-picture; fullscreen" allowfullscreen loading="lazy"></iframe></div>
    <p class="small"><a href="https://youtu.be/${e.video}" target="_blank" rel="noopener">Open in YouTube</a> <span class="muted">· video by ${esc(e.by)}</span></p>
    <p>${esc(e.cue)}</p>
    <label>Your notes (seat height, pin settings, what felt off)<textarea id="exnote" rows="3">${esc(notes)}</textarea></label>
    <button type="button" class="btn wide" data-act="saveExNote" data-name="${esc(name)}">Save note</button>
    ${hist.length ? `<h3>History</h3><div class="list">${hist.map((l) => `<div class="row"><div class="main"><div class="t">${esc(l.data.sets[name])}</div><div class="s">${esc(fmtDate(l.date))}</div></div></div>`).join('')}</div>` : ''}`;
  S.sheet = null;
  showSheet();
}

// ---------- templates ----------
const TPL_FORMS = ['event', 'interview', 'chat', 'class', 'task', 'assignment', 'application', 'session'];
function openTemplate(t = null) {
  const d = t?.data || {};
  S.sheet = null;
  sheetForm.innerHTML = `
    <div class="sheet-h"><b>${t ? 'Template' : 'New template'}</b><button value="cancel" class="x" aria-label="Close">×</button></div>
    <input type="hidden" id="tp-id" value="${t?.id || ''}">
    <label>Name<input id="tp-name" value="${esc(t?.title || '')}" placeholder="Interview"></label>
    <div class="grid2"><label>Creates<select id="tp-form">${TPL_FORMS.map((k) => `<option value="${k}" ${k === (d.form || 'event') ? 'selected' : ''}>${esc(S.forms[k].label)}</option>`).join('')}</select></label><label>Length (min)<input id="tp-min" type="number" inputmode="numeric" value="${esc(d.minutes ?? '')}"></label></div>
    <label>Default title<input id="tp-title" value="${esc(d.title || '')}"></label>
    <label>Before (one per line)<textarea id="tp-before" rows="3">${esc((d.before || []).join('\n'))}</textarea></label>
    <label>During<textarea id="tp-during" rows="2">${esc((d.during || []).join('\n'))}</textarea></label>
    <label>After<textarea id="tp-after" rows="2">${esc((d.after || []).join('\n'))}</textarea></label>
    <label>Tags<input id="tp-tags" value="${esc((d.tags || []).join(', '))}"></label>
    <label>Notes for the new entry<textarea id="tp-notes" rows="2">${esc(d.notes || '')}</textarea></label>
    <div class="sheet-f">${t ? '<button type="button" class="btn ghost danger" data-act="delTpl">Delete</button>' : '<span></span>'}<button type="button" class="btn" data-act="saveTpl">Save</button></div>`;
  showSheet();
}
const lines = (id) => $(id).value.split('\n').map((x) => x.trim()).filter(Boolean);
async function saveTemplate() {
  const id = $('#tp-id').value, name = $('#tp-name').value.trim();
  if (!name) return toast('Name needed');
  const min = $('#tp-min').value;
  const data = { form: $('#tp-form').value, title: $('#tp-title').value.trim() || null, minutes: min === '' ? null : Number(min), tags: parseTags($('#tp-tags').value), notes: $('#tp-notes').value.trim() || null, before: lines('#tp-before'), during: lines('#tp-during'), after: lines('#tp-after') };
  if (id) await patch(id, { title: name, data }); else await create({ type: 'thing', form: 'template', title: name, tags: [], data });
  sheet.close();
  toast('Template saved');
}
function templateFrom(e) {
  const titlesOf = (type) => inLinks(e.id, type).map((l) => byId(l.from_id)?.title).filter(Boolean);
  return { form: fk(e), title: null, minutes: e.minutes ?? null, tags: e.tags, notes: null, before: titlesOf('before'), during: titlesOf('during'), after: titlesOf('after') };
}

// ---------- settings ----------
function openSettings() {
  const cals = S.settings.calendars || [];
  const feed = S.settings.feed_url;
  const tops = [...new Set([...Object.keys(DEFAULT_TAGS), ...Object.keys(S.tags), ...S.items.flatMap((x) => x.tags || [])].map(tagTop))].sort((a, b) => (tagCfg(a).order ?? 50) - (tagCfg(b).order ?? 50) || a.localeCompare(b));
  S.sheet = null;
  sheetForm.innerHTML = `
    <div class="sheet-h"><b>Settings</b><button value="cancel" class="x" aria-label="Close">×</button></div>
    <h3>Areas</h3>
    <div class="list">${tops.map((t) => `<div class="row" data-tag="${esc(t)}"><span class="dot" style="background:${colorOf(t)}"></span><div class="main"><div class="t">${esc(areaLabel(t))}</div><div class="s">#${esc(t)} · ${S.items.filter((x) => hasTag(x, t)).length}</div></div><label class="tog"><input type="checkbox" data-act="tagTile" ${tagCfg(t).tile ? 'checked' : ''}>Home</label><button type="button" class="btn sm ghost" data-act="tagSettings" data-tag="${esc(t)}">Edit</button></div>`).join('')}</div>
    <div class="grid2"><input id="new-area" placeholder="New area, e.g. Music"><button type="button" class="btn" data-act="newArea">Add area</button></div>
    <h3>Notifications</h3>
    <p class="small muted" id="push-status">${pushStatus()}</p>
    <div class="row-btns"><button type="button" class="btn sm" data-act="pushOn">Turn on for this device</button><button type="button" class="btn sm ghost" data-act="pushTest">Send a test</button></div>
    <h3>Apple Calendar feed</h3>
    ${feed ? `<pre class="feed">${esc(feed)}</pre><div class="row-btns"><button type="button" class="btn sm" data-act="copyFeed">Copy URL</button><a class="btn sm ghost" href="${esc(feed.replace(/^https:/, 'webcal:'))}">Subscribe on this device</a></div>
    <p class="small muted">iPhone: Settings → Apps → Calendar → Calendar Accounts → Add Account → Other → Add Subscribed Calendar.</p>` : '<p class="small muted">Not set up yet.</p>'}
    <h3>Google / Outlook calendars</h3>
    <div class="list">${cals.map((c, i) => `<div class="row"><span class="dot" style="background:${esc(c.color)}"></span><div class="main"><div class="t">${esc(c.name)}</div><div class="s">${esc(c.url.slice(0, 48))}…</div></div><button type="button" class="x" data-act="delCal" data-i="${i}" aria-label="Remove">×</button></div>`).join('')}</div>
    <div class="grid2"><input id="cal-name" placeholder="Name (e.g. School)"><input id="cal-color" type="color" value="#4f7cff" aria-label="Color"></div>
    <input id="cal-url" placeholder="Secret iCal address (https://… .ics)">
    <button type="button" class="btn wide" data-act="addCal">Add calendar</button>
    <h3>Special days</h3>
    <p class="small muted">Tinted on the calendar. Monthly shows the month count; use year 0000 for days with no count (holidays).</p>
    <div class="list">${(S.settings.special_days || []).map((x, i) => `<div class="row" data-sp="${esc(x.kind || 'holiday')}"><span class="sp-ic">${spIcon({ kind: x.kind })}</span><div class="main"><div class="t">${esc(x.title)}</div><div class="s">${esc(x.date.startsWith('0000') ? x.date.slice(5) : x.date)}${x.time ? ' ' + esc(fmtTime(x.time)) : ''} · ${esc(x.repeat || 'yearly')}</div></div><button type="button" class="x" data-act="delSpecial" data-i="${i}" aria-label="Remove">×</button></div>`).join('')}</div>
    <input id="sp-title" placeholder="Name, e.g. Mom's birthday">
    <div class="grid2"><input id="sp-date" type="date" aria-label="Date"><select id="sp-kind" aria-label="Kind"><option value="birthday">Birthday</option><option value="anniversary">Anniversary</option><option value="holiday">Holiday</option></select></div>
    <div class="grid2"><select id="sp-repeat" aria-label="Repeats"><option value="yearly">Every year</option><option value="monthly">Every month</option></select><button type="button" class="btn" data-act="addSpecial">Add special day</button></div>
    <h3>Hidden calendar events</h3>
    ${(S.settings.hidden_events || []).length ? `<div class="list">${S.settings.hidden_events.map((h) => `<div class="row"><div class="main"><div class="t">${esc(h)}</div></div><button type="button" class="btn sm ghost" data-act="unhide" data-h="${esc(h)}">Show</button></div>`).join('')}</div>` : '<p class="small muted">None. Tap any Google/Outlook event to hide it.</p>'}
    <h3>Templates</h3>
    <div class="tpls">${templates().map((t) => `<button type="button" class="qchip" data-act="editTpl" data-tid="${t.id}">${esc(t.title)}</button>`).join('')}<button type="button" class="qchip" data-act="editTpl">+ New</button></div>
    <h3>Saved views</h3>
    <div class="grid2"><input id="new-view" placeholder="Name, e.g. Due soon"><input id="new-view-q" placeholder="type:task open due:<7d"></div>
    <button type="button" class="btn ghost wide" data-act="newView">Add view</button>
    <h3>Build your own tools</h3>
    <p class="small"><a href="/api.md" target="_blank">API reference</a> · <a href="/sdk.js" target="_blank">sdk.js</a></p>
    <div class="row-btns"><button type="button" class="btn sm ghost" data-act="newToken">New API token</button></div>
    <pre class="feed" id="tok-out" hidden></pre>
    <h3>Data</h3>
    <div class="row-btns"><a class="btn sm ghost" href="#/places" data-act="closeSheet">Places</a><button type="button" class="btn sm ghost" data-act="export">Export JSON</button><button type="button" class="btn sm ghost danger" data-act="logout">Sign out</button></div>`;
  showSheet();
}
function openTagSettings(path) {
  const c = tagCfg(path);
  S.sheet = null;
  sheetForm.innerHTML = `
    <div class="sheet-h"><b>#${esc(path)}</b><button value="cancel" class="x" aria-label="Close">×</button></div>
    <input type="hidden" id="tg-path" value="${esc(path)}">
    <label>Name<input id="tg-label" value="${esc(c.label || cap(tagLeaf(path)))}"></label>
    ${c.query ? `<label>Search<input id="tg-query" value="${esc(c.query)}"></label>` : `<label>Rename tag (moves everything under it too)<input id="tg-rename" value="${esc(path)}"></label>`}
    <div class="grid2"><label>Color<input id="tg-color" type="color" value="${/^#/.test(c.color || '') ? esc(c.color) : '#8a7f70'}" ${/^var/.test(c.color || '') ? 'data-keep="1"' : ''}></label><label class="pl-store"><input id="tg-tile" type="checkbox" ${c.tile ? 'checked' : ''}>Show on home</label></div>
    <div class="sheet-f"><button type="button" class="btn ghost danger" data-act="delTag">Remove tag</button><button type="button" class="btn" data-act="saveTag">Save</button></div>`;
  showSheet();
}

// ---------- push ----------
const isStandalone = () => window.matchMedia('(display-mode: standalone)').matches || navigator.standalone;
function pushStatus() {
  if (!('Notification' in window) || !('PushManager' in window)) return /iPhone|iPad/.test(navigator.userAgent) && !isStandalone() ? 'Open Life from your Home Screen to turn on notifications.' : 'This browser can\'t do push notifications.';
  return Notification.permission === 'granted' ? 'On for this device.' : Notification.permission === 'denied' ? 'Blocked. Allow notifications for Life in your phone\'s Settings.' : 'Off for this device.';
}
async function enablePush() {
  if (!('Notification' in window) || !('PushManager' in window)) return toast(pushStatus());
  const perm = await Notification.requestPermission();
  if (perm !== 'granted') return toast('Notifications not allowed');
  const reg = await navigator.serviceWorker.ready;
  const { key } = await api('push/key');
  const raw = Uint8Array.from(atob(key.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (key.length % 4)) % 4)), (c) => c.charCodeAt(0));
  let sub = await reg.pushManager.getSubscription();
  if (sub && sub.options?.applicationServerKey && btoa(String.fromCharCode(...new Uint8Array(sub.options.applicationServerKey))) !== btoa(String.fromCharCode(...raw))) { await sub.unsubscribe(); sub = null; }
  sub ||= await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: raw });
  await api('push/subscribe', { method: 'POST', body: sub.toJSON() });
  const st = $('#push-status');
  if (st) st.textContent = pushStatus();
  toast('Notifications on');
}

// ---------- login ----------
async function showLogin() {
  let providers = [];
  try { providers = (await (await fetch('/auth/providers')).json()).providers || []; } catch {}
  view.innerHTML = `<section class="login"><h2>Sign in</h2>
    ${providers.map((p) => `<a class="btn wide" href="/auth/${p}">Continue with ${p === 'github' ? 'GitHub' : 'Google'}</a>`).join('')}
    <form data-act="login"><input name="token" type="password" placeholder="token" required autocomplete="current-password" aria-label="Token"><button class="btn wide ${providers.length ? 'ghost' : ''}">Continue</button></form></section>`;
}

// ---------- render & routing ----------
// ---------- the tree: Home → area homes → pages ----------
// Each area home shows a few widgets, its open tasks, and its pages grouped by kind:
// lists you act on (tasks), reference (info), and tools (widgets).
const KIND_LABEL = { tasks: 'To do', info: 'Reference', widget: 'Tools' };
const TREE = {
  gym: [['today', "Today's workout", 'tasks'], ['plan', 'Workouts', 'info'], ['log', 'History', 'info'], ['body', 'Weight & targets', 'widget']],
  food: [['today', 'Food log', 'widget'], ['buy', 'Shopping list', 'tasks'], ['cook', 'What I can make', 'tasks'], ['meals', 'Recipes', 'info'], ['have', 'On hand', 'info']],
  jobs: [['pipeline', 'Applications', 'tasks'], ['events', 'OAs & interviews', 'tasks'], ['people', 'People', 'info'], ['startups', 'Startups', 'info'], ['playbook', 'Playbook', 'info']],
  school: [['due', 'Due', 'tasks'], ['week', 'This week', 'widget'], ['classes', 'Classes', 'info']],
  projects: [['tasks', 'Tasks', 'tasks'], ['all', 'Projects', 'info']],
  social: [['tasks', 'Check-ins', 'tasks'], ['friends', 'Friends', 'info']],
};
const HOME_AREAS = ['gym', 'food', 'jobs', 'school', 'projects', 'social', 'goals'];
const areaTasks = (a) => S.items.filter((x) => x.type === 'task' && fk(x) !== 'shop' && !done(x) && (hasTag(x, a) || areaOf(x) === a));

// One short line per page for its tile on the area home.
function pageSummary(a, k) {
  const t = today();
  const n = (xs, w) => `${xs.length} ${w}${xs.length === 1 ? '' : 's'}`;
  switch (`${a}/${k}`) {
    case 'gym/today': { const ses = sessionFor(t); return gymOn(t) && ses ? `${sesName(ses)} · ${sesAbout(ses)}` : 'Rest day · walk at home?'; }
    case 'gym/plan': { const g = gym(); return [...g.order, ...(g.extra || [])].map(sesName).join(' · '); }
    case 'gym/log': { const ws = weekStart(t); return n(of('lift').filter((l) => l.date >= ws), 'workout') + ' this week'; }
    case 'gym/body': { const w = latestWeight(); return w ? `${w} lb` : 'log a weigh-in'; }
    case 'food/today': { const c = calToday(t); return `${c.kcal} / ${c.target} kcal · ${c.protein}g protein`; }
    case 'food/buy': return n(of('shop').filter((x) => x.status !== 'bought'), 'item');
    case 'food/cook': return n(of('meal').filter((m) => !mealStatus(m).missing.length), 'recipe') + ' ready now';
    case 'food/meals': return n(of('meal'), 'recipe');
    case 'food/have': return n(of('pantry').filter((x) => x.status === 'in'), 'thing');
    case 'jobs/pipeline': return `${of('application').filter((x) => !done(x)).length} active · ${weekCount('application', 'applied')} this week`;
    case 'jobs/events': { const up = of('interview').concat(of('chat')).filter((e) => !done(e) && e.date >= t).sort(sortDate)[0]; return up ? `${up.title} · ${fmtDate(up.date)}` : 'nothing booked'; }
    case 'jobs/people': return n(of('person').filter((x) => !done(x)), 'person') + ' in progress';
    case 'jobs/startups': return n(of('startup').filter((x) => !done(x)), 'startup');
    case 'jobs/playbook': return 'how to reach out, follow up, prep';
    case 'school/due': { const d = of('assignment').filter((x) => !done(x) && x.date && x.date.slice(0, 10) <= addDays(t, 7)); return `${d.length} due this week`; }
    case 'school/week': return weekLabel(weekStart(t));
    case 'school/classes': return n(of('course').filter((x) => !done(x)), 'class');
    case 'projects/tasks': return n(areaTasks('projects'), 'open task');
    case 'projects/all': return n(of('project').filter((p) => p.status === 'active'), 'active project');
    case 'social/tasks': return n(of('friend').filter((f) => nextCheckin(f) && nextCheckin(f).slice(0, 10) <= t), 'check-in') + ' due';
    case 'social/friends': return n(of('friend'), 'friend');
  }
  return '';
}
// Widgets: modules in /widgets/ built on the public SDK (see widgets/kit.js). Listed per area, in order.
const AREA_WIDGETS = {
  gym: ['gym-week', 'gym-weight', 'places'],
  food: ['food-week', 'food-cooked', 'places'],
  jobs: ['jobs-funnel', 'jobs-next'],
  school: ['school-load', 'school-classes', 'places'],
  projects: ['projects-progress', 'projects-next'],
  social: ['social-touch', 'social-coming'],
};
const widgetMods = {};
const widgetState = {};
function widgetCtx(id) {
  return {
    life: new Life({ token: TOKEN || undefined }),
    area: S.tab, items: S.items, of, byId, today, addDays, weekStart, colorOf, esc, fmtDate, targets,
    state: (widgetState[id] ||= {}),
    toast: (m) => toast(m),
    refresh: async () => { await refresh(); },
    app: {
      pantryFor: (ing) => { const n = norm(ing.replace(/\?$/, '')); return of('pantry').find((p) => p.status === 'in' && (norm(p.title).includes(n) || n.includes(norm(p.title)))) || null; },
      logFood: (o) => logFood(o),
      prepOf: (id) => prepTasks(id),
      classesOn: (d) => occurrences(of('class'), d, d, S.forms).filter((o) => !o.skip).sort((x, y) => x.start.localeCompare(y.start)).map((o) => { const course = parentOf(o.e, 'part-of'); const nx = course ? childrenOf(course.id).filter((k) => k.type === 'task' && !done(k) && k.date).sort(sortDate)[0] : null; return { id: o.e.id, title: o.e.title, time: fmtTime(o.start.slice(11, 16)), where: o.location ? shortPlace(o.location) : '', next: nx ? `${nx.title} ${fmtDate(nx.date)}` : '' }; }),
      occurrences: (pred, from, to) => occurrences(S.items.filter(pred), from, to, S.forms).filter((o) => !o.done).sort((x, y) => x.start.localeCompare(y.start)).map((o) => ({ id: o.e.id, title: occTitle(o), start: o.start, repeat: o.recurring ? repeatText(o.e) : '' })),
      placesFor: (a) => placesFor(a), placeTime: (pe) => placeTime(pe), openAt: (name, local) => openAt(name, local), hoursToday: (pe) => (pe.data.hours ? hoursText(pe.data.hours[DOW[new Date().getDay()]]) : null), directions: (pe) => mapsUrl(P(pe)), now: () => localIso(new Date()),
      planned: (id) => !unplanned(byId(id)),
      childTasks: (id) => childrenOf(id).filter((x) => x.type === 'task'),
      checkin: async (fid, type) => { const f = byId(fid); const c = checkinOf(f); await patch(f.id, { data: { last: today(), log: [...(f.data.log || []), { d: today(), t: type }].slice(-120) } }); if (c) await patch(c.id, { date: nextAfterDone(c, today()), data: { last: today(), log: [...(c.data.log || []), { d: today() }].slice(-120) } }); toast(`Checked in with ${f.title}`); },
    },
  };
}
function mountWidgets(root) {
  for (const el of root.querySelectorAll('[data-widget]')) {
    const id = el.dataset.widget;
    const body = el.querySelector('.wg-b');
    const run = (m) => { el.querySelector('.wg-h b').textContent = m.meta?.title || id; try { m.render(body, widgetCtx(id)); } catch (e) { body.innerHTML = `<p class="warn small">${esc(e.message)}</p>`; } };
    if (widgetMods[id]) run(widgetMods[id]);
    else if (!widgetMods['_' + id]) widgetMods['_' + id] = import(`/widgets/${id}.js`).then((m) => { widgetMods[id] = m; mountWidgets(view); }).catch((e) => { body.innerHTML = `<p class="warn small">Widget ${esc(id)} failed: ${esc(e.message)}</p>`; });
  }
}
// The headline of an area page: the one thing that matters there right now.
function areaHero(a) {
  const t = today();
  const H = (big, sub = '', acts = '') => ({ big, sub, acts });
  switch (a) {
    case 'gym': {
      const ses = sessionFor(t), g = gymOn(t), done1 = of('lift').some((l) => l.date === t);
      if (done1) return H('Done for today.', 'Logged ' + of('lift').filter((l) => l.date === t).map((l) => l.title).join(', '));
      if (g && ses) return H(`${sesName(ses)} day.`, `${sesAbout(ses)}${g.time ? ' · ' + fmtTime(g.time) : ''}${g.place ? ' at ' + g.place : ''}`);
      return H('Rest day.', 'Recovery counts. A walk from home keeps the streak going.');
    }
    case 'food': { const c = calToday(t); return H(`${Math.max(0, c.target - c.kcal).toLocaleString()} kcal left.`, `${c.protein} of ${c.ptarget} g protein · ${of('meal').filter((m) => !mealStatus(m).missing.length).length} recipes you can make now`); }
    case 'jobs': {
      const up = [...of('interview'), ...of('chat')].filter((e) => !done(e) && e.date >= t).sort(sortDate)[0];
      return up ? H(`${up.title}.`, `${fmtDate(up.date)}${prepTasks(up.id).filter((x) => !done(x)).length ? ' · prep still open' : ''}`, `<button class="btn" data-act="edit" data-id="${up.id}">Open</button>`) : H('Nothing booked.', `${of('person').filter((p) => !done(p)).length} people in progress · one DM a day`);
    }
    case 'school': { const open = of('assignment').filter((x) => !done(x) && x.date); const d = open.filter((x) => x.date.slice(0, 10) >= t && x.date.slice(0, 10) <= addDays(t, 7)).sort(sortDate); const late = open.filter((x) => x.date.slice(0, 10) < t).length; return H(`${d.length} due this week.`, [d[0] ? `Next: ${d[0].title}, ${fmtDate(d[0].date)}` : 'Nothing else due.', late && `${late} overdue`].filter(Boolean).join(' · '), late || d.some(unplanned) ? '<button class="btn" data-act="triage">Plan them</button>' : ''); }
    case 'projects': { const p = of('project').filter((x) => x.status === 'active'); const nx = areaTasks('projects').sort(sortDate)[0]; return H(`${p.length} active.`, nx ? `Next: ${nx.title}${nx.date ? ', ' + fmtDate(nx.date) : ''}` : 'No open tasks.'); }
    case 'social': { const due = of('friend').filter((f) => nextCheckin(f) && nextCheckin(f).slice(0, 10) <= t); return H(due.length ? `${due.length} to check in with.` : 'All caught up.', due.map((f) => f.title).slice(0, 3).join(', ')); }
  }
  return H(areaLabel(a));
}
function areaHome(a) {
  const hero = areaHero(a);
  const pages = TREE[a] || [];
  const groups = ['tasks', 'info', 'widget'].flatMap((kind) => pages.filter((p) => p[2] === kind).map(([k, label]) => `<a class="leaf" href="#/${a}/${k}"><span class="leaf-k">${KIND_LABEL[kind]}</span><span class="leaf-t">${esc(label)}</span><span class="leaf-s">${esc(pageSummary(a, k))}</span><span class="leaf-go">›</span></a>`)).join('');
  const open = areaTasks(a).sort(sortDate).slice(0, 5);
  const ws = (AREA_WIDGETS[a] || []).map((id) => `<section class="wg" data-widget="${id}"><div class="wg-h"><b>${esc(id)}</b></div><div class="wg-b"></div></section>`).join('');
  return `<div class="area-home" style="--wc:${colorOf(a)}">
    <div class="ah-hero"><h2 class="ah-big">${esc(hero.big)}</h2>${hero.sub ? `<p class="ah-sub">${esc(hero.sub)}</p>` : ''}${hero.acts ? `<div class="ah-acts">${hero.acts}</div>` : ''}</div>
    <div class="ah-grid">
      <div class="ah-main">${ws ? `<div class="wgrid">${ws}</div>` : ''}
        ${open.length ? `<section><h2 class="serif-h">Open tasks <a class="h-link" href="#/tasks">All ›</a></h2>${taskList(open)}</section>` : ''}</div>
      <nav class="ah-tree">${groups}</nav>
    </div>
  </div>`;
}
// Pages that exist only in the tree (no old sub-tab of their own).
function areaTaskPage(a) {
  const xs = areaTasks(a).sort(sortDate);
  return xs.length ? taskList(xs) : empty('Nothing open.');
}

// ---------- free time and scheduling ----------
const minOf = (local) => Number(local.slice(11, 13)) * 60 + Number(local.slice(14, 16));
const atMin = (ymd, m) => `${ymd}T${pad(Math.floor(m / 60))}:${pad(m % 60)}`;
const DAY_FROM = 8 * 60, DAY_TO = 23 * 60;
// Free gaps on a day, after `fromMin`: everything timed counts as busy, including travel before it.
function gapsOn(ymd, fromMin = DAY_FROM) {
  const busy = dayEntries(ymd).timed.filter((e) => !e.deadline && e.start.slice(0, 10) === ymd).map((e) => {
    const lb = e.loc ? leaveBy(e.start, e.loc) : null;
    return [minOf(lb && lb < e.start ? lb : e.start), e.end.slice(0, 10) > ymd ? DAY_TO : minOf(e.end)];
  }).sort((x, y) => x[0] - y[0]);
  const out = []; let t = Math.max(fromMin, DAY_FROM);
  for (const [a, b] of busy) { if (a > t) out.push([t, a]); t = Math.max(t, b); }
  if (t < DAY_TO) out.push([t, DAY_TO]);
  return out;
}
const taskMin = (it) => Number(it.minutes || it.data?.minutes) || 30;
function slotToday(it) {
  const now = new Date();
  const from = Math.ceil((now.getHours() * 60 + now.getMinutes() + 5) / 5) * 5;
  const g = gapsOn(today(), from).find(([a, b]) => b - a >= taskMin(it));
  return g ? atMin(today(), g[0]) : null;
}
function slotLater(it) {
  for (let i = 1; i <= 14; i++) {
    const d = addDays(today(), i);
    const g = gapsOn(d, 10 * 60).find(([a, b]) => b - a >= taskMin(it));
    if (g) return atMin(d, g[0]);
  }
  return null;
}
async function scheduleAt(it, when) {
  await create({ type: 'event', form: 'session', title: it.title, status: 'upcoming', date: when, minutes: taskMin(it), tags: it.tags, links: [{ type: 'session-of', to: it.id }] });
  toast(`Scheduled ${fmtDate(when)}`);
}
// Not done, and nothing planned for it from now on.
const unplanned = (it) => !done(it) && !sessionsOf(it.id).some((x) => !done(x) && x.date >= localIso(new Date()).slice(0, 16));

// ---------- tasks panel (home + #/tasks) ----------
function taskRow(it) {
  const ses = sessionsOf(it.id).find((x) => !done(x) && x.date >= today());
  const r = row(it, { showKind: true });
  const btn = ses ? `<span class="chip ok" title="Planned">${esc(fmtDate(ses.date))}</span>` : `<button class="btn sm ghost" data-act="schedOne">Schedule</button>`;
  return r.replace(/<\/div>$/, `<span class="row-r">${btn}</span></div>`);
}
const taskList = (xs) => `<div class="list">${xs.map(taskRow).join('')}</div>`;
function taskGroups() {
  const t = today(), wk = addDays(t, 7);
  const cat = S.tab === 'tasks' && S.cat && S.cat !== 'all' ? S.cat : null;
  // Applications waiting on the company aren't to-dos: they live on the Jobs page until the stage changes.
  // An application whose next step is its own task ("Take the Everpure OA") shows once, as that task.
  const waiting = (i) => ['applied', 'rejected', 'ghosted', 'offer'].includes(i.status) || (fk(i) === 'application' && childrenOf(i.id).some((x) => x.type === 'task' && !done(x)));
  const all = S.items.filter((i) => i.type === 'task' && fk(i) !== 'shop' && !done(i) && !waiting(i) && (!cat || areaOf(i) === cat));
  const due = (i) => (i.rrule ? nextOcc(i)?.start : i.date)?.slice(0, 10) || null;
  const g = { overdue: [], today: [], risk: [], soon: [], later: [], someday: [] };
  for (const i of all) {
    const d = due(i);
    if (!d) g.someday.push(i);
    else if (d < t) g.overdue.push(i);
    else if (d === t) g.today.push(i);
    else if (d <= wk && unplanned(i)) g.risk.push(i);
    else if (d <= wk) g.soon.push(i);
    else g.later.push(i);
  }
  const key = (i) => (i.rrule ? nextOcc(i)?.start : i.date) || '9999';
  for (const k in g) g[k].sort((a, b) => key(a).localeCompare(key(b)));
  return g;
}
const triageQueue = () => { const g = taskGroups(); return [...g.overdue, ...g.today.filter(unplanned), ...g.risk].map((i) => i.id); };
function tasksPanel(full = false) {
  if (S.triage) return triageCard();
  const g = taskGroups();
  const q = triageQueue();
  const cap = (xs) => (full ? xs : xs.slice(0, 6));
  const more = (xs) => (!full && xs.length > 6 ? `<a class="more-l" href="#/tasks">+ ${xs.length - 6} more</a>` : '');
  const grp = (title, xs, cls = '') => (xs.length ? `<section class="tg ${cls}"><h2 class="serif-h">${title} <span class="n">${xs.length}</span></h2>${taskList(cap(xs))}${more(xs)}</section>` : '');
  return `<div class="tasks-p">
    ${q.length ? `<button class="catchup" data-act="triage"><span><b>Catch up</b><small>${q.length} slipped or unplanned · give each a time</small></span><kbd>C</kbd></button>` : ''}
    ${grp('Overdue', g.overdue, 'late')}
    ${grp('Today', g.today)}
    ${grp('This week, nothing planned', g.risk, 'risk')}
    ${grp('This week', g.soon)}
    ${full ? grp('Later', g.later) + grp('Someday', g.someday) : grp('Later', g.later.slice(0, 3))}
  </div>`;
}
function triageCard() {
  const q = S.triage.q, i = S.triage.i;
  const it = byId(q[i]);
  const bar = `<div class="tri-bar">${q.map((_, j) => `<i class="${j < i ? 'd' : j === i ? 'c' : ''}"></i>`).join('')}</div>`;
  if (!it) return `<div class="tri">${bar}<div class="tri-card"><p class="tri-why ok">All caught up</p><h3 class="tri-t">Everything has a time or is gone.</h3><button class="btn" data-act="triageEnd">Back to tasks</button></div></div>`;
  const tdy = slotToday(it), later = slotLater(it);
  const d = it.date?.slice(0, 10);
  const why = d && d < today() ? `slipped · was due ${fmtDate(it.date)}` : d === today() ? 'due today · nothing planned' : `due ${fmtDate(it.date)} · nothing planned`;
  const key = (k, label, sub, cls = '', off = false) => `<button class="tri-k ${cls}" data-act="triageKey" data-k="${k}" ${off ? 'disabled' : ''}><b>${label}<kbd>${k.toUpperCase()}</kbd></b><span>${esc(sub)}</span></button>`;
  return `<div class="tri">
    <div class="tri-top"><span>${i + 1} of ${q.length}</span><button class="linkish" data-act="triageEnd">Done for now <kbd>Esc</kbd></button></div>${bar}
    <div class="tri-card" data-id="${it.id}">
      <p class="tri-why">${esc(why)} · ${taskMin(it)} min</p>
      <h3 class="tri-t">${esc(it.title)}</h3>
      ${it.notes ? `<p class="tri-n">${esc(it.notes.split('\n')[0].slice(0, 160))}</p>` : ''}
      <div class="tri-keys">
        ${key('t', 'Today', tdy ? fmtTime(tdy.slice(11, 16)) : 'no room', 'ok', !tdy)}
        ${key('n', 'Next free', later ? fmtDate(later) : '—', '', !later)}
        ${key('p', 'Pick', 'choose a time')}
        ${key('d', 'Done', 'mark it off', 'pu')}
        ${key('x', 'Drop', 'not doing it', 'mute')}
      </div>
      ${S.triage.pick ? `<form class="tri-pick" data-act="triagePick"><input type="datetime-local" name="w" value="${esc(tdy || later || today() + 'T17:00')}" required><button class="btn">Schedule</button></form>` : ''}
    </div>
    ${triageSchedule(it)}
  </div>`;
}
// The next few days beside the card: what's already on, and every free gap the task fits in (tap one to put it there).
function triageSchedule(it) {
  const t = today(), need = taskMin(it), due = it.date?.slice(0, 10);
  const nowMin = new Date().getHours() * 60 + new Date().getMinutes();
  const n = Math.max(3, Math.min(7, due && due > t ? daysBetween(t, due) + 1 : 3));
  const col = (d) => {
    const from = d === t ? Math.ceil((nowMin + 5) / 15) * 15 : DAY_FROM;
    const evs = dayEntries(d).timed.filter((e) => e.start.slice(0, 10) === d && minOf(e.end) > from).sort((a, b) => a.start.localeCompare(b.start));
    const gaps = gapsOn(d, from).filter(([a, b]) => b - a >= need);
    const rows = [
      ...evs.map((e) => ({ m: minOf(e.start), html: `<div class="nc tri-ev" style="--c:${e.type === 'ext' && e.color ? esc(e.color) : colorOf(e.area)}"><i class="nc-dot"></i><span class="nc-tm">${esc(fmtTime(e.start.slice(11, 16)).replace(':00', ''))}</span><span class="nc-t">${esc(e.title)}</span></div>` })),
      ...gaps.map(([a, b]) => ({ m: a, html: `<button type="button" class="tri-gap" data-act="triageAt" data-w="${atMin(d, a)}"><span>${esc(fmtTime(atMin(d, a).slice(11, 16)))}–${esc(fmtTime(atMin(d, b).slice(11, 16)))} free</span><b>+</b></button>` })),
    ].sort((x, y) => x.m - y.m);
    const dd = new Date(d + 'T12:00:00');
    return `<div class="tri-day ${d === due ? 'due' : ''}"><h4><span class="ncd-n">${dd.getDate()}</span><small>${esc(d === t ? 'Today' : dd.toLocaleDateString(undefined, { weekday: 'short' }))}${d === due ? ' · due' : ''}</small></h4><div class="tri-dl">${rows.map((r) => r.html).join('') || '<p class="muted small">Nothing fits</p>'}</div></div>`;
  };
  return `<div class="tri-sched">${Array.from({ length: n }, (_, i) => col(addDays(t, i))).join('')}</div>`;
}
async function triageKey(k) {
  const it = byId(S.triage.q[S.triage.i]);
  if (!it) return;
  if (k === 't') { const w = slotToday(it); if (!w) return; await scheduleAt(it, w); }
  else if (k === 'n') { const w = slotLater(it); if (!w) return; await scheduleAt(it, w); }
  else if (k === 'p') { S.triage.pick = true; return render(); }
  else if (k === 'd') { await toggleDone(it); }
  else if (k === 'x') { await toggleDone(it); await patch(it.id, { data: { ...byId(it.id).data, dropped_on: today() } }); toast('Dropped'); }
  else return;
  S.triage.pick = false;
  S.triage.i++;
  render();
}
// Fill a free gap: a new event at its start, or drop in an unplanned task that fits.
function openGap(a, b) {
  const len = Math.round((new Date(b) - new Date(a)) / 60000);
  const g = taskGroups();
  const cands = [...g.overdue, ...g.today, ...g.risk, ...g.soon].filter((t) => unplanned(t) && taskMin(t) <= len).slice(0, 8);
  sheetForm.innerHTML = `
    <div class="sheet-h kind"><b>${esc(fmtTime(a.slice(11, 16)))}–${esc(fmtTime(b.slice(11, 16)))} free</b><button value="cancel" class="x" aria-label="Close">×</button></div>
    <button type="button" class="btn wide" data-act="gapNew" data-a="${a}" data-len="${Math.min(len, 60)}">New event at ${esc(fmtTime(a.slice(11, 16)))}</button>
    ${cands.length ? `<p class="field-l">Or give one of these the time</p><div class="list">${cands.map((t) => `<div class="row" data-id="${t.id}"><div class="main"><div class="t">${esc(t.title)}</div><div class="s">${taskMin(t)} min${t.date ? ' · due ' + esc(fmtDate(t.date)) : ''}</div></div><button type="button" class="btn sm" data-act="gapTask" data-a="${a}">Put it here</button></div>`).join('')}</div>` : `<p class="small muted">Nothing unplanned fits in ${len} min.</p>`}`;
  showSheet();
}
// Tasks: one list with area chips (the areas used to be separate tabs).
function viewTasksPage() {
  const cat = S.cat && S.cat !== 'all' ? S.cat : 'all';
  const areas = areaList().filter((a) => !a.query && a.key !== 'goals');
  const chips = `<div class="achips">${[['all', 'All'], ...areas.map((a) => [a.key, a.label])].map(([k, l]) => `<button class="${cat === k ? 'on' : ''}" data-act="setCat" data-c="${esc(k)}" ${k !== 'all' ? `style="--c:${colorOf(k)}"` : ''}>${k !== 'all' ? '<i></i>' : ''}${esc(l)}</button>`).join('')}${cat !== 'all' ? `<a class="achip-open" href="#/${areaHref(cat)}">Open ${esc(areaLabel(cat))} ›</a>` : ''}</div>`;
  return `<div class="tasksv"><div class="ncal-h"><h2 class="ncal-t">Tasks</h2></div>${S.triage ? '' : nextUpStrip('tasks') + chips}${tasksPanel(true)}</div>`;
}
// More: everything that used to sit on the home screen (areas, places, settings).
function viewMore() {
  return `<div class="morev"><div class="ncal-h"><h2 class="ncal-t">More</h2></div>${homeTiles()}<div class="more-links"><a class="btn ghost" href="#/places">Places</a><button class="btn ghost" data-act="settings">Settings</button></div></div>`;
}
function homeTiles() {
  const t = today();
  const st = {
    gym: pageSummary('gym', 'today'),
    food: (() => { const c = calToday(t); return `${Math.max(0, c.target - c.kcal)} kcal left`; })(),
    jobs: pageSummary('jobs', 'events'),
    school: pageSummary('school', 'due'),
    projects: pageSummary('projects', 'all'),
    social: pageSummary('social', 'tasks'),
    goals: `${of('goal').filter((g) => !done(g)).length} active`,
  };
  return `<nav class="areas-nav">${HOME_AREAS.map((a) => `<a class="an" href="#/${a}" style="--c:${colorOf(a)}"><span class="an-i">${icon(tagCfg(a).icon || a, 18)}</span><span class="an-t">${esc(areaLabel(a))}</span><span class="an-s">${esc(st[a] || '')}</span></a>`).join('')}</nav>`;
}

const VIEWS = { home: viewHome, gym: viewGym, food: viewFood, jobs: viewJobs, school: viewSchool, projects: viewProjects, social: viewSocial, goals: viewGoals, places: viewPlaces, calendar: viewCalendar, week: viewWeek, tasks: viewTasksPage, more: viewMore };
function render() {
  const wkPrev = (() => { const sc = $('.wkt-s') || $('.wk-s'); return sc ? { ws: sc.dataset.ws, top: sc.scrollTop, left: sc.scrollLeft } : null; })();
  const parts = location.hash.split('?')[0].split('/').slice(1).map(decodeURIComponent);
  let [tab = '', sub] = parts;
  if (tab === 't') { S.tagPath = parts.slice(1).join('/'); sub = null; }
  else if (tab === 'e') { S.entryId = parts[1]; sub = null; }
  else if (tab === 'day' || tab === 'today' || tab === 'home') tab = 'home';
  else if (!VIEWS[tab]) tab = 'calendar';
  if (tab !== S.tab || (tab === 't' && S.lastTag !== S.tagPath)) { S.forceSession = null; S.filter = null; window.scrollTo(0, 0); }
  S.lastTag = S.tagPath;
  if (tab === 'places' && S.tab !== 'places') setTimeout(refreshPlaceTimes, 0);
  if (TREE[tab] && !sub && Date.now() - PT.at > 120000) setTimeout(refreshPlaceTimes, 0);
  S.tab = tab;
  S.sub = sub || null;
  S.day ||= today();
  const home = tab === 'home';
  const calTab = ['calendar', 'week', 'home', 'tasks', 'more'].includes(tab);
  document.body.dataset.cal = calTab ? '1' : '';
  document.querySelectorAll('#vseg [data-v]').forEach((a) => a.classList.toggle('on', a.dataset.v === tab));
  $('#more-btn')?.classList.toggle('on', tab === 'more' || (!calTab && tab !== 'e'));
  const area = tab === 't' ? tagTop(S.tagPath || '') : tab === 'e' ? areaOf(byId(S.entryId)) : tab === 'week' ? 'calendar' : tab;
  document.body.dataset.area = home ? 'home' : BUILTIN.has(area) ? area : 'custom';
  document.body.dataset.tab = tab;
  document.body.style.setProperty('--area', home ? '' : colorOf(area));
  if (home) document.body.style.removeProperty('--area');
  const up = tab === 't' && S.tagPath.includes('/') ? S.tagPath.split('/').slice(0, -1).join('/') : tab === 'e' && tagCfg(area).tile ? area : TREE[tab] && sub ? tab : null;
  const back = $('#back');
  back.hidden = calTab;
  back.href = up ? '#/' + areaHref(up) : '#/';
  back.textContent = '‹ ' + (up ? areaLabel(up) : 'Home');
  const dd = new Date(S.day + 'T12:00:00');
  $('#today-label').innerHTML = calTab ? '' : tab === 'e' && byId(S.entryId) ? esc(F(byId(S.entryId)).label) : '';
  const leafName = TREE[tab] && sub ? TREE[tab].find(([k]) => k === sub)?.[1] : null;
  const label = leafName ? leafName : tab === 'tasks' ? 'Tasks' : tab === 't' ? areaLabel(S.tagPath) : tab === 'e' ? byId(S.entryId)?.title || '' : tab === 'calendar' ? 'Month' : tab === 'week' ? 'Week' : areaLabel(tab);
  const ic = tab === 'week' ? 'calendar' : tab === 't' ? tagCfg(tagTop(S.tagPath)).icon || 'tag' : tab === 'e' ? (PICK.flatMap(([, k]) => k).find(([k]) => k === fk(byId(S.entryId) || {}))?.[1] || 'thing') : tagCfg(tab).icon || (tab === 'tasks' ? 'task' : tab);
  $('#title').innerHTML = calTab ? '' : `<span class="h-i">${icon(ic, 26)}</span>${esc(label)}`;
  document.title = tab === 'calendar' ? 'Life' : `${home ? 'Day' : tab === 'more' ? 'More' : label} · Life`;
  $('#tasks-btn')?.classList.toggle('on', tab === 'tasks');
  const qin = $('#qin');
  if (qin) qin.placeholder = tab === 'e' && byId(S.entryId) ? `Add to ${byId(S.entryId).title}…` : pageTag() ? `Add to ${areaLabel(pageTag())}…` : `Add to ${S.day === today() ? 'today' : dd.toLocaleDateString(undefined, { weekday: 'long' })}…`;
  const nav = calTab || ['places', 'e'].includes(tab) ? '' : weekNav();
  const treePage = TREE[tab] && !sub ? areaHome(tab) : tab === 'projects' && sub === 'tasks' || tab === 'social' && sub === 'tasks' ? areaTaskPage(tab) : null;
  view.innerHTML = (treePage && !sub ? '' : nav) + (treePage ?? (tab === 't' ? viewTag(S.tagPath) : tab === 'e' ? viewEntry(S.entryId) : VIEWS[tab]()));
  fades(view);
  mountWidgets(view);
  if (tab === 'week') wkScroll(wkPrev);
}
function fabForm() {
  const map = {
    home: 'task', tasks: 'task', gym: 'task', calendar: 'task', week: 'task', places: 'place', projects: 'task', social: 'friend', goals: 'goal',
    food: { today: 'food', cook: 'meal', meals: 'meal', have: 'pantry', buy: 'shop' },
    jobs: { pipeline: 'application', events: 'interview', startups: 'startup', people: 'person', playbook: 'person' },
    school: { due: 'assignment', classes: 'course', week: 'class' },
  }[S.tab];
  if (!map) return null;
  return typeof map === 'string' ? map : map[S.sub] || Object.values(map)[0];
}

// ---------- moving things ----------
async function moveTo(payload, ymd) {
  const [type, id, key] = payload.split(':');
  const it = byId(id);
  if (!it) return;
  const at = ymd.length > 10 ? ymd : null; // dropped on a free block: a full date-time
  if (type === 'occ') {
    const ov = it.data.occ?.[key] || {};
    const cur = ov.start || key + it.date.slice(10);
    const next = at || ymd + cur.slice(10);
    if (cur === next) return;
    await setOcc(it, key, { start: next });
    toast(`Moved to ${fmtDate(next)}`, { label: 'Undo', fn: async () => { await setOcc(it, key, ov.start ? { start: ov.start } : { start: null }); render(); } });
  } else {
    const nd = at || ymd + (it.date && isTimed(it.date) ? it.date.slice(10) : '');
    await patch(id, { date: nd }); // the server re-dates its prep tasks
    toast(`Moved to ${fmtDate(nd)}`, { label: 'Undo', fn: async () => { await patch(id, { date: it.date }); render(); } });
  }
  render();
}
// Press-and-hold (touch) or click-and-drag (mouse) a row, drop it on a day in the week bar.
let drag = null, suppressClick = false;
document.addEventListener('pointerdown', (e) => {
  const rowEl = e.target.closest('[data-drag]');
  if (!rowEl || e.button > 0 || e.target.closest('button, input, select, textarea, .btn')) return;
  const x0 = e.clientX, y0 = e.clientY, touch = e.pointerType !== 'mouse';
  const timer = touch ? setTimeout(() => begin(e.clientX, e.clientY), 380) : null;
  const move = (ev) => {
    const dist = Math.hypot(ev.clientX - x0, ev.clientY - y0);
    if (!drag) {
      if (touch && dist > 8) end();
      else if (!touch && dist > 6) begin(ev.clientX, ev.clientY);
      return;
    }
    drag.ghost.style.transform = `translate(${ev.clientX - drag.dx}px, ${ev.clientY - drag.dy}px)`;
    const over = document.elementFromPoint(ev.clientX, ev.clientY)?.closest('.wd[data-d], .ncd[data-d], .free-b[data-a], .wk-col[data-d], .wk-dh[data-d]');
    document.querySelectorAll('.wd.drop, .ncd.drop, .free-b.drop, .wk-col.drop, .wk-dh.drop').forEach((w) => w !== over && w.classList.remove('drop'));
    if (over) over.classList.add('drop');
    drag.over = over ? over.dataset.d || over.dataset.a : null;
    const sc = drag.src.closest('.wk-s, .wkt-s');
    if (over?.dataset.m != null && over.classList.contains('wkm-c')) drag.over = atMin(over.dataset.d, Number(over.dataset.m));
    if (over?.classList.contains('wk-col')) {
      const m = wkMinAt(over, ev.clientY - drag.dy + 4);
      drag.over = atMin(over.dataset.d, m);
      over.style.setProperty('--dy', ((m / 60 - (S.wkFrom || 0)) * WK_H).toFixed(1) + 'px');
      over.dataset.dt = fmtTime(drag.over.slice(11, 16));
    }
    if (sc) {
      const r = sc.getBoundingClientRect();
      if (ev.clientY < r.top + 50) sc.scrollTop -= 12; else if (ev.clientY > r.bottom - 50) sc.scrollTop += 12;
      if (ev.clientX < r.left + 60) sc.scrollLeft -= 12; else if (ev.clientX > r.right - 30) sc.scrollLeft += 12;
    } else if (ev.clientY < 90) window.scrollBy(0, -14); else if (ev.clientY > innerHeight - 90) window.scrollBy(0, 14);
  };
  const up = async () => {
    const d = drag;
    end();
    if (d) {
      suppressClick = true;
      setTimeout(() => (suppressClick = false), 50);
      if (d.over) { try { await moveTo(d.payload, d.over); } catch (err) { toast('Error: ' + err.message); } }
    }
  };
  function begin(x, y) {
    clearTimeout(timer);
    const r = rowEl.getBoundingClientRect();
    const ghost = rowEl.cloneNode(true);
    ghost.className += ' drag-ghost';
    ghost.style.width = r.width + 'px';
    if (rowEl.classList.contains('wb')) { ghost.style.top = ghost.style.left = '0'; ghost.style.height = r.height + 'px'; }
    document.body.appendChild(ghost);
    drag = { payload: rowEl.dataset.drag, ghost, dx: x - r.left, dy: y - r.top, over: null, src: rowEl };
    ghost.style.transform = `translate(${r.left}px, ${r.top}px)`;
    rowEl.classList.add('drag-src');
    document.body.classList.add('dragging');
    navigator.vibrate?.(12);
  }
  function end() {
    clearTimeout(timer);
    document.removeEventListener('pointermove', move);
    document.removeEventListener('pointerup', up);
    document.removeEventListener('pointercancel', up);
    if (drag) { drag.ghost.remove(); drag.src.classList.remove('drag-src'); document.body.classList.remove('dragging'); document.querySelectorAll('.wd.drop, .ncd.drop, .free-b.drop, .wk-col.drop, .wk-dh.drop').forEach((w) => w.classList.remove('drop')); }
    drag = null;
  }
  document.addEventListener('pointermove', move);
  document.addEventListener('pointerup', up);
  document.addEventListener('pointercancel', up);
});
document.addEventListener('touchmove', (e) => { if (drag) e.preventDefault(); }, { passive: false });
document.addEventListener('click', (e) => { if (suppressClick) { e.stopPropagation(); e.preventDefault(); } }, true);
document.addEventListener('contextmenu', (e) => { if (e.target.closest('[data-drag]') && e.pointerType !== 'mouse') e.preventDefault(); });

// Hanging task chips: tap toggles done, press and hold (or right-click) opens the task.
let hangHeld = false;
document.addEventListener('pointerdown', (e) => {
  const h = e.target.closest('.hang[data-tid]');
  if (!h) return;
  const x0 = e.clientX, y0 = e.clientY;
  const open = () => { hangHeld = true; navigator.vibrate?.(10); const t = byId(h.dataset.tid); if (t) openSheet(fk(t), t); setTimeout(() => { hangHeld = false; }, 600); };
  const timer = setTimeout(open, 450);
  const stop = (ev) => { if (ev.type !== 'pointermove' || Math.hypot(ev.clientX - x0, ev.clientY - y0) > 8) { clearTimeout(timer); off(); } };
  const off = () => ['pointerup', 'pointercancel', 'pointermove'].forEach((t) => document.removeEventListener(t, stop));
  ['pointerup', 'pointercancel', 'pointermove'].forEach((t) => document.addEventListener(t, stop));
});
document.addEventListener('contextmenu', (e) => { const h = e.target.closest('.hang[data-tid]'); if (!h) return; e.preventDefault(); if (hangHeld) return; const t = byId(h.dataset.tid); if (t) openSheet(fk(t), t); });

// ---------- events ----------
async function gymSetDay(day, val) {
  const o = gymOcc(day);
  if (o) {
    if (!o.recurring) { if (val === null || val.skip) await remove(o.e.id); else await patch(o.e.id, { date: `${day}T${val.time}`, data: { location: val.place } }); return; }
    if (val === null) return setOcc(o.e, o.key, null);
    if (val.skip) return setOcc(o.e, o.key, { skip: true });
    return setOcc(o.e, o.key, { start: `${day}T${val.time}`, location: val.place !== o.e.data.location ? val.place : null });
  }
  const ev = gymEventFor(day);
  if (val === null) { if (ev?.data.occ?.[day]) await setOcc(ev, day, null); return; }
  if (val.skip) return;
  const planId = planEntry()?.id;
  await create({ type: 'event', form: 'gym', title: 'Gym', date: `${day}T${val.time}`, minutes: ev?.minutes || 55, tags: ['gym'], data: { location: val.place }, links: planId ? [{ type: 'about', to: planId }] : [] });
}

document.addEventListener('click', async (e) => {
  const el = e.target.closest('[data-act]');
  if (!el) return;
  const act = el.dataset.act;
  const rowEl = el.closest('[data-id]');
  const it = rowEl && byId(rowEl.dataset.id);
  const occKey = el.closest('[data-occ]')?.dataset.occ || null;
  try {
    if (act === 'settings') { e.preventDefault(); openSettings(); }
    else if (act === 'fab') { const q = $('#qin'); if (q?.value.trim()) q.form.requestSubmit(); else openPicker({ date: S.day }); }
    else if (act === 'pickDay') { e.preventDefault(); S.day = el.dataset.d; if (el.dataset.home || S.tab === 'calendar') location.hash = '#/day'; render(); }
    else if (act === 'vnav') { if (el.dataset.v === 'calendar') S.calMonth = (S.day || today()).slice(0, 7); }
    else if (act === 'goWeek') { e.preventDefault(); S.day = el.dataset.d; location.hash = '#/week'; }
    else if (act === 'dayShift') { S.day = addDays(S.day || today(), Number(el.dataset.n)); render(); }
    else if (act === 'sessTimer' && it) {
      if (it.data.started) {
        const m = Math.max(1, Math.round((new Date() - new Date(it.data.started)) / 60000));
        const n = await patch(it.id, { status: 'done', data: { started: null, actual: (Number(it.data.actual) || 0) + m } });
        toast(`${minText(n.data.actual)} of ${minText(n.minutes || 60)} planned`);
      } else await patch(it.id, { data: { started: localIso(new Date()) } });
      render();
    }
    else if (act === 'wkShift') { S.day = addDays(S.day || today(), Number(el.dataset.n)); render(); }
    else if (act === 'wknav') { S.day = Number(el.dataset.n) > 0 ? addDays(weekStart(S.day), 7) : addDays(weekStart(S.day), -1); render(); }
    else if (act === 'tpToggle') { e.preventDefault(); const t = el.dataset.t, cur = tpGet(); tpSet(cur.includes(t) ? cur.filter((x) => x !== t && !x.startsWith(t + '/')) : [...cur.filter((x) => !t.startsWith(x + '/')), t]); }
    else if (act === 'fillGap') { openGap(el.dataset.a, el.dataset.b); }
    else if (act === 'gapNew') { sheet.close(); openSheet('event', null, { date: el.dataset.a, minutes: Number(el.dataset.len) }); }
    else if (act === 'gapTask' && it) { sheet.close(); await scheduleAt(it, el.dataset.a); render(); }
    else if (act === 'placeTimes') { refreshPlaceTimes(true); }
    else if (act === 'wkToday') { S.day = today(); render(); }
    else if (act === 'wkmAdd') { if (e.target.closest('.nc')) return; const a = atMin(el.dataset.d, Number(el.dataset.m)); openGap(a, addMinutes(a, 60)); }
    else if (act === 'wkAdd') { if (e.target !== el) return; const m = wkMinAt(el, e.clientY - 20); const a = atMin(el.dataset.d, Math.floor(m / 30) * 30); openGap(a, addMinutes(a, 60)); }
    else if (act === 'nuToggle') { S.nuClosed = !S.nuClosed; try { localStorage.setItem('life.nuClosed', S.nuClosed ? '1' : '0'); } catch {} render(); }
    else if (act === 'calToday') { S.calMonth = today().slice(0, 7); render(); }
    else if (act === 'calAdd') { openPicker({ date: el.dataset.d }); }
    else if (act === 'triage') { S.triage = { q: triageQueue(), i: 0 }; if (S.tab !== 'tasks') location.hash = '#/tasks'; else render(); }
    else if (act === 'triageEnd') { S.triage = null; render(); }
    else if (act === 'triageKey') { await triageKey(el.dataset.k); }
    else if (act === 'triageAt') { const it = byId(S.triage?.q[S.triage.i]); if (it) { await scheduleAt(it, el.dataset.w); S.triage.pick = false; S.triage.i++; render(); } }
    else if (act === 'schedOne' && it) { S.triage = { q: [it.id], i: 0 }; if (S.tab !== 'tasks') location.hash = '#/tasks'; else render(); }
    else if (act === 'setView') { S.view = el.dataset.v; try { localStorage.setItem('life-view', S.view); } catch {} render(); }
    else if (act === 'setCat') { S.cat = el.dataset.c; render(); }
    else if (act === 'go') { e.preventDefault(); location.hash = el.dataset.href; }
    else if (act === 'month') { e.preventDefault(); S.calMonth = S.day.slice(0, 7); location.hash = S.tab === 'calendar' ? '#/day' : '#/'; }
    else if (act === 'pick') { const k = el.dataset.k; if (sheet.open) sheet.close(); openForm(k, k === 'class' && S.tab === 'e' ? { parent: S.entryId } : S.pickPreset?.date && !['thing', 'meal', 'course', 'project', 'place', 'goal', 'shop', 'friend', 'startup', 'person', 'pantry'].includes(k) ? { date: S.pickPreset.date } : {}); S.pickPreset = null; }
    else if (act === 'qkind') { S.qKind = el.dataset.k || null; document.querySelectorAll('#qchips .qchip').forEach((c) => c.classList.toggle('on', (c.dataset.k ?? '-') === (S.qKind || ''))); renderQuickPreview(); $('#qin')?.focus(); }
    else if (act === 'sessAdd') {
      e.preventDefault();
      el.closest('details').open = true;
      const rows = sheetForm.querySelectorAll('.sessrow');
      const last = rows[rows.length - 1];
      const start = last ? `${addDays(last.querySelector('input').value, 1)}T${last.querySelectorAll('input')[1].value || '15:00'}` : `${addDays(today(), 1)}T15:00`;
      $('#sessions').insertAdjacentHTML('beforeend', sessEditRow({ id: 'new-' + Math.random().toString(36).slice(2, 8), date: start, minutes: 60 }));
    }
    else if (act === 'sessDel') el.closest('.sessrow').remove();
    else if (act === 'occToggle' && it) { const o = it.data.occ?.[occKey]; await setOcc(it, occKey, { done: o?.done ? null : true }); render(); }
    else if (act === 'occSkip') { const { id, occKey: k } = S.sheet; S.sheet = null; sheet.close(); const ev = byId(id); await setOcc(ev, k, { skip: true }); toast(`Skipped ${fmtDate(k)}`, { label: 'Undo', fn: async () => { await setOcc(ev, k, { skip: null }); render(); } }); render(); }
    else if (act === 'extEvent') { e.preventDefault(); openExtEvent(S.events[Number(el.closest('[data-ev]').dataset.ev)]); }
    else if (act === 'extPrep') { const x = S.extEv; sheet.close(); openSheet('event', null, { title: x.title, date: x.allDay ? x.start.slice(0, 10) : x.start.slice(0, 16), data: { external: true, location: x.location || null } }); }
    else if (act === 'extSkip') {
      const x = S.extEv, pat = `${x.title} @${x.start.slice(0, 10)}`;
      await saveSetting('hidden_events', [...new Set([...(S.settings.hidden_events || []), pat])]);
      S.evRange = null; sheet.close(); toast(`Skipped ${x.title} on ${fmtDate(x.start.slice(0, 10))}`); render();
    }
    else if (act === 'extHide') {
      const pat = $('#hide-pat').value.trim();
      if (!pat) return;
      await saveSetting('hidden_events', [...new Set([...(S.settings.hidden_events || []), pat])]);
      S.evRange = null;
      sheet.close();
      toast(`Hiding events with "${pat}"`);
      render();
    }
    else if (act === 'closeSheet') sheet.close();
    else if (act === 'moreNotes') { if (!String(getSelection())) el.classList.toggle('open'); }
    else if (act === 'editPlace') openPlace(it && fk(it) === 'place' ? it : null);
    else if (act === 'savePlace') await savePlace();
    else if (act === 'delPlace') { if (!confirm('Remove this place?')) return; await remove($('#pl-id').value); sheet.close(); render(); }
    else if (act === 'busesNear') { e.preventDefault(); loadBusesNear(); }
    else if (act === 'mapPlace' && it) { e.preventDefault(); S.mapPlace = it.id; render(); window.scrollTo({ top: 0, behavior: 'smooth' }); }
    else if (act === 'editLift' && it) { S.day = it.date; location.hash = '#/gym/today'; }
    else if (act === 'unhide') { await saveSetting('hidden_events', (S.settings.hidden_events || []).filter((h) => h !== el.dataset.h)); S.evRange = null; openSettings(); render(); }
    else if (act === 'ltToggle') {
      const r = el.closest('.ltask'), t = byId(r.dataset.tid);
      const nd = !done(t);
      await patch(t.id, { status: nd ? 'done' : 'todo' });
      r.classList.toggle('done', nd); el.classList.toggle('on', nd);
    }
    else if (act === 'ltDel') { const r = el.closest('.ltask'); await remove(r.dataset.tid); r.remove(); }
    else if (act === 'unlinkL') { const r = el.closest('[data-lid]'); await unlink(r.dataset.lid); r.remove(); }
    else if (act === 'lkRel') { S.lk.rel = el.dataset.k; el.parentElement.querySelectorAll('.qchip').forEach((c) => { c.classList.toggle('on', c === el); c.setAttribute('aria-checked', c === el); }); lkRedraw(false); $('#lq')?.focus({ preventScroll: true }); }
    else if (act === 'lkPick') await lkPick(el.dataset.tid, el.dataset.occ || null);
    else if (act === 'lkNew') await lkNew(S.lk.q);
    else if (act === 'lkDel') { const r = el.closest('.lrow'); if (r.dataset.pi != null) S.lk.pending.splice(Number(r.dataset.pi), 1); else await unlink(r.dataset.lid); lkRedraw(); }
    else if (act === 'lkToggle') { const t = byId(el.closest('.lrow').dataset.tid); if (t) { await toggleDone(t); lkRedraw(); } }
    else if (act === 'then') S.then = el.dataset.then;
    else if (act === 'hang') {
      if (hangHeld) { hangHeld = false; return; }
      const t = byId(el.dataset.tid);
      if (!t) return;
      const was = done(t);
      await toggleDone(t);
      render();
      if (!repeatsAfter(t)) toast(`${was ? 'Not done' : 'Done'}: ${t.title}`, { label: 'Undo', fn: async () => { await toggleDone(byId(t.id)); render(); } });
    }
    else if (act === 'schedule') { const t = byId(el.dataset.eid); if (t) scheduleTask(t); }
    else if (act === 'links') { const x = byId(el.dataset.eid); if (x) openLinks(x, el.dataset.occ || null); }
    else if (act === 'pushOn') await enablePush();
    else if (act === 'pushTest') { const r = await api('push/test', { method: 'POST' }); toast(r.devices ? `Sent to ${r.devices} device${r.devices > 1 ? 's' : ''}` : 'No devices yet. Turn notifications on first.'); }
    else if (act === 'calnav') { const [y, m] = S.calMonth.split('-').map(Number); const d = new Date(y, m - 1 + Number(el.dataset.n), 1); S.calMonth = `${d.getFullYear()}-${pad(d.getMonth() + 1)}`; render(); }
    else if (act === 'exercise') { e.preventDefault(); openExercise(el.dataset.name); }
    else if (act === 'saveExNote') { await saveSetting('exnotes', { ...(S.settings.exnotes || {}), [el.dataset.name]: $('#exnote').value.trim() }); toast('Note saved'); render(); }
    else if (act === 'edit' && it) { e.preventDefault(); openSheet(fk(it), it, {}, it.rrule ? occKey : null); }
    else if (act === 'editId') { e.preventDefault(); const x = byId(el.dataset.eid); if (sheet.open) sheet.close(); if (x) openSheet(fk(x), x); }
    else if (act === 'open' && it) location.hash = '#/e/' + it.id;
    else if (act === 'addChild') { const p = byId(el.dataset.eid); openSheet(fk(p) === 'course' ? 'assignment' : 'task', null, { parent: p.id, tags: p.tags, ...(fk(p) === 'person' ? { title: `DM ${p.title}`, date: today() } : {}) }); }
    else if (act === 'recipe' && it) openRecipe(it);
    else if (act === 'toggle' && it) { await toggleDone(it); render(); }
    else if (act === 'del' && it) { if (confirm('Delete?')) { await remove(it.id); render(); } }
    else if (act === 'usedUp' && it) { await patch(it.id, { status: 'out' }); render(); }
    else if (act === 'rebuy' && it) { await create({ type: 'task', form: 'shop', title: it.title, status: 'need', notes: it.notes, data: { qty: it.data.qty, where: it.data.where, priority: 'now', shelf: it.data.added && it.date ? daysBetween(it.data.added, it.date) : null } }); await remove(it.id); toast('Added to shopping list'); render(); }
    else if (act === 'buyMissing' && it) await buyMissing(it);
    else if (act === 'toCart') {
      const m = byId(el.dataset.mid);
      const picked = [...sheetForm.querySelectorAll('.ing input:checked')].map((x) => m.data.ingredients[Number(x.dataset.n)]);
      if (!picked.length) return toast('Nothing checked');
      sheet.close();
      await buyMissing(m, picked);
    }
    else if (act === 'cooked') { const m = byId(el.dataset.mid); await patch(m.id, { data: { cooked: (m.data.cooked || 0) + 1, last_cooked: today() } }); sheet.close(); toast(m.data.cooked ? 'Logged' : `Learned: ${m.title}`, m.data.kcal ? { label: 'Log a serving', fn: async () => { await logFood({ meal: m.id }); render(); } } : null); render(); }
    else if (act === 'eatMeal') { const m = byId(el.dataset.mid); const made = await logFood({ meal: m.id, servings: Number(el.dataset.n) }); sheet.close(); toast(`Logged ${made.data.kcal} kcal`, { label: 'Undo', fn: async () => { await remove(made.id); render(); } }); render(); }
    else if (act === 'qfood') { const q = S.quickFoods[Number(el.dataset.i)]; const made = await logFood(q.meal ? { meal: q.meal, title: q.t, kcal: q.k, protein: q.p, carbs: q.c, fat: q.f } : { title: q.t, kcal: q.k, protein: q.p, carbs: q.c, fat: q.f }); toast(`Logged ${q.t.split(' (')[0]}`, { label: 'Undo', fn: async () => { await remove(made.id); render(); } }); render(); }
    else if (act === 'qd') {
      const di = sheetForm._date, v = el.dataset.v, base = di.value || today();
      di.value = v === 'today' ? today() : v === 'tomorrow' ? addDays(today(), 1) : v === 'clear' ? '' : addDays(base, Number(v));
      if (v === 'clear' && sheetForm._time) sheetForm._time.value = '';
    }
    else if (act === 'qt') {
      const ti = sheetForm._time, di = sheetForm._date;
      if (!di.value) di.value = S.day || today();
      const nt = addMinutes(`${di.value}T${ti.value || localIso(new Date()).slice(11, 16)}`, Number(el.dataset.v));
      di.value = nt.slice(0, 10); ti.value = nt.slice(11, 16);
    }
    else if (act === 'gymMove') { await gymSetDay(S.day, { time: $('#gm-time').value || '17:00', place: $('#gm-place').value || null }); toast('Saved for this day'); render(); }
    else if (act === 'gymSkip') { const day = S.day; await gymSetDay(day, { skip: true }); toast(`Skipped ${fmtDate(day)}`, { label: 'Undo', fn: async () => { await gymSetDay(day, null); render(); } }); render(); }
    else if (act === 'gymReset') { await gymSetDay(S.day, null); render(); }
    else if (act === 'newGym') { const ev = of('gym').find((g) => g.rrule); openSheet('gym', null, { title: 'Gym', date: `${today()}T17:00`, minutes: ev?.minutes || 55, rrule: 'FREQ=WEEKLY', data: { location: ev?.data.location }, tags: ['gym'] }); }
    else if (act === 'goalBump' && it) { e.stopPropagation(); await patch(it.id, { data: { progress: (Number(it.data.progress) || 0) + 1 } }); render(); }
    else if (act === 'setCuisine') { S.cuisine = el.dataset.c; render(); }
    else if (act === 'checkin' && it) {
      const f = fk(it) === 'friend' ? it : parentOf(it, 'about', 'friend') || it;
      const c = checkinOf(f);
      await patch(f.id, { data: { last: today(), log: [...(f.data.log || []), { d: today(), t: el.dataset.type }].slice(-120) } });
      if (c) await patch(c.id, { date: nextAfterDone(c, today()), data: { last: today(), log: [...(c.data.log || []), { d: today() }].slice(-120) } });
      else if (f.data.every) await patch(f.id, { date: addDays(today(), EVERY_DAYS[f.data.every] || 7) });
      toast(el.dataset.type === 'hangout' ? `Logged time with ${f.title}` : `Checked in with ${f.title}`);
      render();
    }
    else if (act === 'force') { e.preventDefault(); S.forceSession = el.dataset.s; render(); }
    else if (act === 'filter') { e.preventDefault(); S.filter = el.dataset.f; render(); }
    else if (act === 'copy') { await navigator.clipboard.writeText(PLAYBOOK.templates[el.dataset.i][1]); toast('Copied'); }
    else if (act === 'copyFeed') { await navigator.clipboard.writeText(S.settings.feed_url); toast('Copied'); }
    else if (act === 'addCal') {
      const name = $('#cal-name').value.trim(), url = $('#cal-url').value.trim(), color = $('#cal-color').value;
      if (!name || !url) return toast('Name and URL needed');
      await saveSetting('calendars', [...(S.settings.calendars || []), { name, url, color }]);
      await fetchCals();
      openSettings();
      toast(S.eventErrors.length ? S.eventErrors[0] : `Added ${name}`);
      render();
    }
    else if (act === 'addSpecial') {
      const title = $('#sp-title').value.trim(), date = $('#sp-date').value;
      if (!title || !date) return toast('Give it a name and a date');
      await saveSetting('special_days', [...(S.settings.special_days || []), { title, date, repeat: $('#sp-repeat').value, kind: $('#sp-kind').value }]);
      S.spVer = (S.spVer || 0) + 1; openSettings(); render();
    }
    else if (act === 'delSpecial') { const c = [...(S.settings.special_days || [])]; c.splice(Number(el.dataset.i), 1); await saveSetting('special_days', c); S.spVer = (S.spVer || 0) + 1; openSettings(); render(); }
    else if (act === 'delCal') { const c = [...(S.settings.calendars || [])]; c.splice(Number(el.dataset.i), 1); await saveSetting('calendars', c); await fetchCals(); openSettings(); render(); }
    else if (act === 'tagTile') { const t = el.closest('[data-tag]').dataset.tag; await saveTag(t, { ...tagCfg(t), tile: el.checked }); render(); }
    else if (act === 'useTpl') { const t = byId(el.dataset.tid); sheet.close(); openSheet(t.data.form || 'event', null, { title: t.data.title || '', minutes: t.data.minutes, tags: t.data.tags, notes: t.data.notes, prep: t.data.before || [], tpl: t.id, date: S.day }); }
    else if (act === 'editTpl') { sheet.close(); openTemplate(el.dataset.tid ? byId(el.dataset.tid) : null); }
    else if (act === 'saveTpl') await saveTemplate();
    else if (act === 'delTpl') { if (!confirm('Delete this template?')) return; await remove($('#tp-id').value); sheet.close(); }
    else if (act === 'asTemplate') { const x = byId(S.sheet?.id); if (!x) return; const t = await create({ type: 'thing', form: 'template', title: x.title, tags: [], data: templateFrom(x) }); sheet.close(); openTemplate(t); }
    else if (act === 'newView') {
      const name = $('#new-view').value.trim(), q = $('#new-view-q').value.trim();
      if (!name || !q) return toast('Name and search needed');
      const path = normTag(name.toLowerCase());
      await saveTag(path, { label: name, query: q, color: '#5d6fd6', icon: 'tag', tile: true, order: 30 });
      sheet.close();
      location.hash = '#/t/' + encodeURIComponent(path);
    }
    else if (act === 'newArea') {
      const name = $('#new-area').value.trim();
      if (!name) return;
      const path = normTag(name.toLowerCase());
      const palette = ['#b0563b', '#2f7f86', '#8c6b2f', '#5d6fd6', '#b04f86', '#4f8a3d'];
      await saveTag(path, { label: name, color: palette[Object.keys(S.tags).length % palette.length], icon: 'tag', tile: true, order: 20 });
      sheet.close();
      location.hash = '#/t/' + encodeURIComponent(path);
    }
    else if (act === 'tagSettings') { e.preventDefault(); if (sheet.open) sheet.close(); openTagSettings(el.dataset.tag); }
    else if (act === 'saveTag') {
      const path = $('#tg-path').value, to = $('#tg-rename') ? normTag($('#tg-rename').value) : path;
      const col = $('#tg-color');
      const cfg = { ...tagCfg(path), label: $('#tg-label').value.trim() || undefined, tile: $('#tg-tile').checked };
      if ($('#tg-query')) cfg.query = $('#tg-query').value.trim() || undefined;
      if (!col.dataset.keep || col.value !== '#8a7f70') cfg.color = col.dataset.keep && col.value === '#8a7f70' ? cfg.color : col.value;
      let p = path;
      if (to && to !== path) { await api('tags/rename', { method: 'POST', body: { from: path, to } }); p = to; await refresh(); }
      await saveTag(p, cfg);
      sheet.close();
      if (S.tab === 't') location.hash = '#/t/' + p.split('/').map(encodeURIComponent).join('/');
      render();
    }
    else if (act === 'delTag') { const path = $('#tg-path').value; if (!confirm(`Remove #${path} from everything? Entries stay.`)) return; await api('tags/' + path.split('/').map(encodeURIComponent).join('/'), { method: 'DELETE' }); sheet.close(); await refresh(); location.hash = '#/'; }
    else if (act === 'newToken') { const r = await api('tokens', { method: 'POST', body: { scope: 'api', label: 'made in app' } }); const o = $('#tok-out'); o.hidden = false; o.textContent = r.token; toast('Copy it now; it will not be shown again'); }
    else if (act === 'export') {
      const data = await api('export');
      const a = document.createElement('a');
      a.href = URL.createObjectURL(new Blob([JSON.stringify(data, null, 1)], { type: 'application/json' }));
      a.download = `life-backup-${today()}.json`;
      a.click();
    }
    else if (act === 'logout') { try { localStorage.removeItem('life-token'); } catch {} location.href = '/auth/logout'; }
  } catch (err) { toast('Error: ' + err.message); }
});

async function buyMissing(m, picked) {
  const missing = picked || mealStatus(m).missing;
  const existing = new Set(of('shop').filter((s) => s.status !== 'bought').map((s) => norm(s.title)));
  let n = 0;
  for (const raw of missing) { const i = raw.replace(/\?$/, ''); if (!existing.has(norm(i))) { await create({ type: 'task', form: 'shop', title: i, status: 'need', data: { priority: 'now', store: storeFor(i), for: m.title }, links: [{ type: 'about', to: m.id }] }); n++; } }
  toast(n ? `Added ${n} to shopping list` : 'Already on your list');
  render();
}

document.addEventListener('change', async (e) => {
  if (e.target.dataset.act === 'taskCheck') {
    const it = byId(e.target.closest('[data-id]').dataset.id);
    try { await patch(it.id, { status: e.target.checked ? 'done' : 'todo' }); render(); } catch (err) { toast('Error: ' + err.message); }
    return;
  }
  if (e.target.dataset.act === 'imAt') {
    const p = byId(e.target.value);
    if (!p) return;
    S.settings.here = { lat: p.data.lat, lon: p.data.lon, at: Date.now(), place: p.title };
    await saveSetting('here', S.settings.here).catch(() => {});
    POS = null; PT.err = null;
    refreshPlaceTimes();
    return;
  }
  if (e.target.dataset.act !== 'status') return;
  const it = byId(e.target.closest('[data-id]').dataset.id);
  try { await setStatus(it, e.target.value); render(); } catch (err) { toast('Error: ' + err.message); }
});

document.addEventListener('submit', async (e) => {
  const f = e.target;
  const act = f.dataset.act;
  if (!act) return;
  e.preventDefault();
  const fd = new FormData(f);
  try {
    if (act === 'login') {
      TOKEN = fd.get('token').trim();
      try { localStorage.setItem('life-token', TOKEN); } catch {}
      return boot();
    }
    if (act === 'quick') {
      const raw = String(fd.get('title') || '').trim();
      if (!raw) return;
      let made;
      if (S.tab === 'e' && byId(S.entryId) && !S.qKind) {
        const p = byId(S.entryId);
        const q = parseDock(raw);
        // Typed on an entry page: a part of a thing (about a person), or a task before an event (its next occurrence when it repeats).
        const rel = p.type === 'thing' ? (fk(p) === 'person' ? 'about' : 'part-of') : 'before';
        const occ = p.rrule && p.type === 'event' ? nextOcc(p)?.key || null : null;
        const due = q.date || (rel === 'before' && q.type === 'task' ? newTaskDate(p, 'before', occ) : null);
        made = await create({ type: q.type, form: q.form, title: q.title, status: q.status, date: due, minutes: q.minutes, rrule: q.rrule, data: q.data, tags: [...new Set([...q.tags, ...p.tags])], links: [{ type: rel, to: p.id, occ }] });
      } else made = await quickAdd(raw);
      S.qKind = null;
      f.reset();
      renderDockChips();
      renderQuickPreview();
      render();
      toast(`Added ${F(made).label.toLowerCase()}${made.date && made.type !== 'log' ? ' · ' + fmtDate(made.date) : made.type === 'log' && made.data.kcal != null ? ' · ' + made.data.kcal + ' kcal' : ''}`, { label: 'Edit', fn: () => openSheet(fk(made), byId(made.id)) });
      return;
    }
    if (act === 'triagePick') {
      const it = byId(S.triage?.q[S.triage.i]);
      const w = String(fd.get('w') || '');
      if (it && w) { await scheduleAt(it, w.slice(0, 16)); S.triage.pick = false; S.triage.i++; render(); }
      return;
    }
    if (act === 'logFood') {
      const raw = String(fd.get('t') || '').trim();
      if (!raw) return;
      const p = parseQuick(raw.match(/\d/) && !/kcal|cal/i.test(raw) ? raw.replace(/\s(\d{2,4})(?=\s|$)/, ' $1 kcal') : raw, { ...quickCtx(), form: 'food' });
      const q = parseDock(`ate ${p.title}${p.data.kcal != null ? ' ' + p.data.kcal + ' kcal' : ''}`);
      const pick = (k) => p.data[k] ?? q.data[k] ?? null;
      const made = await logFood({ title: q.title, kcal: pick('kcal'), protein: pick('protein'), carbs: pick('carbs'), fat: pick('fat'), meal: q.parent?.id });
      f.reset();
      toast(`Logged ${made.title}${made.data.kcal != null ? ' · ' + made.data.kcal + ' kcal' : ''}`, { label: 'Undo', fn: async () => { await remove(made.id); render(); } });
    }
    if (act === 'logLift') {
      const session = f.dataset.session;
      const sets = {};
      let notes = null;
      for (const [k, v] of fd) { if (k === '_notes') notes = v || null; else if (v) sets[k] = v; }
      const existing = of('lift').find((l) => l.date === S.day && l.data.session === session);
      if (existing) await patch(existing.id, { data: { sets }, notes });
      else await create({ type: 'log', form: 'lift', title: sesName(session), date: S.day, tags: ['gym'], notes, data: { session, sets }, links: gymOcc(S.day) ? [{ type: 'about', to: gymOcc(S.day).e.id }] : [] });
      S.forceSession = null;
      toast('Logged. Nice.');
    }
    if (act === 'weigh') {
      const existing = of('weigh').find((w) => w.date === today());
      const lbs = Number(fd.get('lbs'));
      if (existing) await patch(existing.id, { title: `${lbs} lb`, data: { lbs } });
      else await create({ type: 'log', form: 'weigh', title: `${lbs} lb`, date: today(), tags: ['gym'], data: { lbs } });
    }
    if (act === 'profile') await saveSetting('profile', Object.fromEntries([...fd].filter(([, v]) => v !== '')));
    if (act === 'targets') await saveSetting('targets', { ...(S.settings.targets || {}), ...Object.fromEntries([...fd].map(([k, v]) => [k, Number(v)])) });
    render();
  } catch (err) { toast('Error: ' + err.message); }
});

// chart tooltip
const tip = $('#tip');
function showTip(e) {
  const t = e.target.closest?.('[data-tip]');
  if (!t) { tip.hidden = true; return; }
  tip.textContent = t.dataset.tip;
  tip.hidden = false;
  const r = t.getBoundingClientRect();
  tip.style.left = Math.min(window.innerWidth - 140, Math.max(8, r.left + r.width / 2 - 60)) + 'px';
  tip.style.top = r.top + window.scrollY - 34 + 'px';
}
document.addEventListener('pointerover', showTip);
document.addEventListener('pointerdown', showTip);

window.addEventListener('hashchange', render);
setInterval(() => { if (['home', 'week'].includes(S.tab) && S.day === today() && !sheet.open && document.activeElement?.id !== 'qin') render(); }, 60000);
let wasWide = window.matchMedia('(min-width: 720px)').matches;
window.addEventListener('resize', () => { const w = window.matchMedia('(min-width: 720px)').matches; if (w !== wasWide) { wasWide = w; render(); } });
document.addEventListener('input', (e) => { if (e.target.id === 'qin') renderQuickPreview(); if (e.target.id === 'lq') { S.lk.q = e.target.value; lkRedraw(false); } });
document.addEventListener('keydown', (e) => {
  if (e.target.id !== 'lq' || e.key !== 'Enter') return;
  e.preventDefault();
  const q = S.lk.q.trim().toLowerCase();
  if (!q) return;
  const hit = lkPool().find((i) => i.title.toLowerCase() === q && !(i.rrule && i.type === 'event'));
  (hit ? lkPick(hit.id, null) : lkNew(S.lk.q)).catch((err) => toast('Error: ' + err.message));
});
sheetForm.addEventListener('change', (e) => {
  if (e.target.name === '_scope' && S.lk && S.sheet?.occKey) { S.lk.occ = e.target.value === 'one' ? S.sheet.occKey : null; lkRedraw(); }
});
document.addEventListener('visibilitychange', () => { if (!document.hidden && S.loaded) refresh().catch(() => {}); });

async function refresh() {
  const all = await api('all');
  S.items = all.entries;
  S.links = all.links;
  S.tags = all.tags;
  S.forms = all.forms || FORMS;
  S.settings = all.settings;
  S.spVer = (S.spVer || 0) + 1;
  S.loaded = true;
  reindex();
  const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
  if (tz && S.settings.tz !== tz) saveSetting('tz', tz).catch(() => {});
  if (document.activeElement?.id !== 'qin') render();
  await fetchCals();
  if (S.tab === 'home' || S.tab === 'calendar' || S.tab === 'week') render();
}
document.addEventListener('focusin', (e) => { if (e.target.id === 'qin') { $('#dock').classList.add('open'); renderDockChips(); } });
document.addEventListener('focusout', (e) => { if (e.target.id === 'qin') setTimeout(() => { if (!$('#dock').contains(document.activeElement) && !$('#qin').value) $('#dock').classList.remove('open'); }, 150); });
async function boot() {
  watchPosition();
  try { await refresh(); } catch (e) { if (e.message !== 'unauthorized') view.innerHTML = `<p class="warn pad">Couldn't load: ${esc(e.message)}</p>`; }
}
if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js');
boot();

// Keys: C starts catch-up; while it runs, T/N/P/D/X answer the card and Esc stops.
addEventListener('keydown', (e) => {
  if (e.metaKey || e.ctrlKey || e.altKey || /INPUT|TEXTAREA|SELECT/.test(document.activeElement?.tagName || '') || document.querySelector('dialog[open]')) return;
  const k = e.key.toLowerCase();
  if (S.triage) {
    if (k === 'escape') { S.triage = null; render(); }
    else if ('tnpdx'.includes(k) && k.length === 1) { e.preventDefault(); triageKey(k); }
  } else if (k === 'c' && (S.tab === 'home' || S.tab === 'tasks') && triageQueue().length) { S.triage = { q: triageQueue(), i: 0 }; if (S.tab !== 'tasks') location.hash = '#/tasks'; else render(); }
});

// The week's now-line moves with the clock, minute by minute.
setInterval(() => {
  const d = new Date(), m = d.getHours() * 60 + d.getMinutes();
  document.querySelectorAll('.wkt-c .wk-now').forEach((el) => { el.style.top = (((m - (S.wkFrom || 0) * 60) / 60) * WK_H).toFixed(1) + 'px'; });
}, 30000);
