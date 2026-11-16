import ICAL from '/vendor/ical.min.js';
import { KINDS, DONE, FOLLOWUP, SHELF, DEFAULT_GYM, DEFAULT_TARGETS, PLAYBOOK, PICK, REMIND, PREP_LEAD, EVERY_DAYS } from '/data.js';

// ---------- state ----------
const S = { items: [], settings: {}, events: [], eventErrors: [], tab: 'home', sub: null, ics: [], evRange: null, day: null, view: 'day', cat: 'all', calMonth: null };
try { S.view = localStorage.getItem('life-view') || 'list'; } catch { S.view = 'list'; }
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
function dateChip(it) {
  if (!it.date) return '';
  const n = daysBetween(today(), it.date);
  const open = !DONE.has(it.status);
  const cls = open && n < 0 ? 'late' : open && n <= 1 ? 'soon' : '';
  return `<span class="chip ${cls}">${esc(fmtDate(it.date))}</span>`;
}

// ---------- api ----------
async function api(path, opts = {}) {
  const r = await fetch('/api/' + path, {
    ...opts,
    headers: { authorization: 'Bearer ' + TOKEN, 'content-type': 'application/json', ...(opts.headers || {}) },
    body: opts.body && typeof opts.body !== 'string' ? JSON.stringify(opts.body) : opts.body,
  });
  if (r.status === 401) { showLogin(); throw new Error('unauthorized'); }
  if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || r.statusText);
  return r.headers.get('content-type')?.includes('json') ? r.json() : r.text();
}
const byId = (id) => S.items.find((i) => i.id === id);
const ofKind = (...k) => S.items.filter((i) => k.includes(i.kind));

async function create(it) {
  const made = await api('items', { method: 'POST', body: it });
  S.items.push(made);
  return made;
}
async function patch(id, p) {
  const n = await api('items/' + id, { method: 'PATCH', body: p });
  S.items[S.items.findIndex((i) => i.id === id)] = n;
  return n;
}
async function remove(id) {
  await api('items/' + id, { method: 'DELETE' });
  S.items = S.items.filter((i) => i.id !== id);
}
async function saveSetting(key, value) {
  await api('settings/' + key, { method: 'PUT', body: value });
  S.settings[key] = value;
}
const gym = () => ({ ...DEFAULT_GYM, ...(S.settings.gym || {}), sessions: DEFAULT_GYM.sessions, rules: DEFAULT_GYM.rules, cardio: DEFAULT_GYM.cardio, intro: DEFAULT_GYM.intro, names: DEFAULT_GYM.names, short: DEFAULT_GYM.short, order: DEFAULT_GYM.order, first: DEFAULT_GYM.first });
const sesName = (k) => gym().names[k] || k;
const sesAbout = (k) => DEFAULT_GYM.about?.[k] || '';

function toast(msg, action) {
  const t = $('#toast');
  t.innerHTML = esc(msg) + (action ? ` <button type="button" class="toast-a">${esc(action.label)}</button>` : '');
  if (action) t.querySelector('button').onclick = () => { t.hidden = true; action.fn(); };
  t.hidden = false;
  clearTimeout(toast.t);
  toast.t = setTimeout(() => (t.hidden = true), action ? 4500 : 2200);
}

// ---------- status changes with follow-up dates ----------
async function setStatus(it, status) {
  const p = { status, data: { [`${status}_on`]: today() } };
  const fu = FOLLOWUP[it.kind]?.[status];
  if (fu != null) p.date = addDays(today(), fu);
  if (it.kind === 'app' && status === 'applied' && !it.data.applied) p.data.applied = today();
  if (it.kind === 'shop' && status === 'bought') {
    await remove(it.id);
    if (it.data.where !== 'gear') {
      await create({ kind: 'pantry', title: it.title, status: 'in', date: it.data.shelf ? addDays(today(), Number(it.data.shelf)) : null, data: { qty: it.data.qty, where: it.data.where, added: today() } });
      toast(`${it.title} moved to On hand`);
    } else toast(`Got ${it.title}`);
    return;
  }
  await patch(it.id, p);
  if (fu != null) toast(`Follow-up set for ${fmtDate(p.date)}`);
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
    try { out.push(...expand(comp, from, to).filter((e) => !hiddenEv(e.title)).map((e) => ({ ...e, cal: c.name, color: c.color }))); }
    catch (e) { S.eventErrors.push(`${c.name}: ${e.message}`); }
  }
  // Calendars pushed in by Apps Script (e.g. the CA work calendar).
  for (const [k, v] of Object.entries(S.settings)) {
    if (!k.startsWith('pushcal:') || !v?.events) continue;
    const name = k.slice(8);
    const color = (S.settings.calendars || []).find((c) => c.name === name)?.color || '#0f9d8a';
    for (const e of v.events) if (e.start.slice(0, 10) <= toYmd && (e.end || e.start).slice(0, 10) >= fromYmd && !hiddenEv(e.title)) out.push({ ...e, cal: name, color });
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
const localIso = (d) => `${localYmd(d)}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
function eventsOn(ymd) {
  return S.events.filter((e) => (e.allDay ? e.start <= ymd && (e.end ? e.end > ymd : e.start === ymd) : e.start.slice(0, 10) === ymd));
}

// ---------- shared renderers ----------
function subline(it) {
  const d = it.data || {};
  const bits = [];
  if (it.kind === 'app') bits.push(d.role);
  if (it.kind === 'jobevent') bits.push(d.type);
  if (it.kind === 'person') bits.push([d.role, d.company].filter(Boolean).join(' @ '));
  if (it.kind === 'startup') bits.push(d.contact);
  if (it.kind === 'assignment') bits.push(d.class);
  if (it.kind === 'project') bits.push(d.next);
  if (it.kind === 'pantry') bits.push(d.qty, d.where);
  if (it.kind === 'shop') bits.push(d.qty, d.priority && d.priority !== 'now' && d.priority);
  if (d.location && !['pantry', 'shop'].includes(it.kind)) bits.push(d.location);
  if (it.kind === 'friend') bits.push(d.last ? `talked ${daysBetween(d.last, today()) === 0 ? 'today' : daysBetween(d.last, today()) + 'd ago'}` : 'not logged yet');
  if (it.kind === 'task' && d.area && d.area !== 'life') bits.push(d.area);
  return bits.filter(Boolean).map(esc).join(' · ');
}
function row(it, { showKind = false } = {}) {
  const k = KINDS[it.kind];
  const done = DONE.has(it.status);
  const check = k.check ? `<button class="check ${done ? 'on' : ''}" data-act="toggle" aria-label="Mark done">${done ? CHECK : ''}</button>` : '';
  const pill = k.statuses && !k.check
    ? `<select class="pill st-${esc(it.status)}" data-act="status">${k.statuses.map((s) => `<option ${s === it.status ? 'selected' : ''}>${s}</option>`).join('')}</select>`
    : '';
  const ss = it.data?.sessions || [];
  const lt = KINDS[it.kind].prep ? linkedTasks(it.id) : [];
  const parent = it.kind === 'task' && it.data?.before ? byId(it.data.before) : null;
  const prog = [ss.length && `<span class="chip">${ss.filter((x) => x.done).length}/${ss.length} sessions</span>`, lt.length && `<span class="chip">${lt.filter((x) => DONE.has(x.status)).length}/${lt.length} before</span>`, parent && `<span class="chip">for ${esc(parent.title)}</span>`].filter(Boolean).join(' ');
  const sub = [showKind ? `<span class="kind">${esc(k.label)}</span>` : '', dateChip(it), subline(it), prog].filter(Boolean).join(' ');
  const note = it.data?.notes ? `<div class="note">${esc(String(it.data.notes).split('\n')[0].slice(0, 110))}</div>` : '';
  const fbtn = it.kind === 'friend' ? `<button class="btn sm ghost" data-act="checkin" data-type="text">Checked in</button>` : '';
  return `<div class="row ${done ? 'done' : ''}" data-id="${it.id}" ${k.date ? `data-drag="item:${it.id}"` : ''}>${check}<div class="main" data-act="edit"><div class="t">${esc(it.title)}</div>${sub ? `<div class="s">${sub}</div>` : ''}${note}</div>${pill}${fbtn}</div>`;
}
const section = (title, body, extra = '') => (body ? `<section><h2>${title}${extra}</h2>${body}</section>` : '');
const list = (items, o) => (items.length ? `<div class="list">${items.map((i) => row(i, o)).join('')}</div>` : '');
const empty = (msg) => `<p class="muted empty">${msg}</p>`;
function subtabs(tabs) {
  return `<div class="seg">${tabs.map(([k, l]) => `<a href="#/${S.tab}/${k}" class="${S.sub === k ? 'on' : ''}">${l}</a>`).join('')}</div>`;
}
const sortDate = (a, b) => (a.date || '9999').localeCompare(b.date || '9999');

// ---------- views ----------
const AGENDA_KINDS = ['task', 'event', 'app', 'jobevent', 'startup', 'person', 'assignment', 'project', 'friend'];

const AREAS = { gym: 'Gym', food: 'Food', jobs: 'Jobs', school: 'School', social: 'Social', goals: 'Goals', places: 'Places', calendar: 'Calendar' };
const ICON = {
  gym: '<path d="M6 7v10M18 7v10M3 9.5v5M21 9.5v5M6 12h12"/>',
  food: '<path d="M4 3v7a3 3 0 0 0 3 3v8M10 3v7a3 3 0 0 1-3 3M7 3v6M17 21V3c-2 0-4 2-4 6v5h4"/>',
  jobs: '<rect x="3" y="7" width="18" height="13" rx="2"/><path d="M9 7V5a2 2 0 0 1 2-2h2a2 2 0 0 1 2 2v2M3 13h18"/>',
  school: '<path d="M2 4h6a4 4 0 0 1 4 4v13a3 3 0 0 0-3-3H2zM22 4h-6a4 4 0 0 0-4 4v13a3 3 0 0 1 3-3h7z"/>',
  calendar: '<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M16 3v4M8 3v4M3 10h18"/>',
  play: '<path d="M8 5v14l11-7z" fill="currentColor" stroke="none"/>',
  note: '<path d="M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9zM14 3v6h6M8 13h8M8 17h5"/>',
  doc: '<path d="M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9zM14 3v6h6M8 13h8M8 17h5"/>',
  check: '<circle cx="12" cy="12" r="9"/><path d="M8.5 12.2l2.4 2.4 4.6-5"/>',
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
};
const CHECK = '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>';
const icon = (k, size = 22) => `<svg viewBox="0 0 24 24" width="${size}" height="${size}" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICON[k]}</svg>`;

function gymOn(ymd) {
  const g = gym();
  const ov = g.overrides?.[ymd];
  if (ov?.skip) return null;
  const c = dowOf(ymd);
  if (ov?.time) return { title: 'Lift', time: ov.time, place: ov.place || (g.places && g.places[c]) || g.place, moved: true };
  if (ymd < g.start) return null;
  if (g.lift_days.includes(c)) return { title: 'Lift', time: (g.times && g.times[c]) || g.time, place: (g.places && g.places[c]) || g.place };
  if (g.cardio_days.includes(c)) return { title: 'Incline walk', time: g.time };
  return null;
}
const CAL_KINDS = [...AGENDA_KINDS, 'pantry'];
const itemsOn = (ymd) => ofKind(...CAL_KINDS).filter((i) => i.date && i.date.slice(0, 10) === ymd && (i.kind !== 'pantry' || i.status === 'in'));

function tile(area, value, sub, wide = false) {
  return `<a class="tile a-${area}" href="#/${area}"><span class="tile-top"><span class="tile-i">${icon(area, 20)}</span><span class="tile-k">${AREAS[area]}</span></span><span class="tile-v">${value}</span><span class="tile-s">${sub}</span></a>`;
}

// ----- planner (home) -----
const AREA_OF = { friend: 'social', pantry: 'food', shop: 'food', meal: 'food', app: 'jobs', jobevent: 'jobs', startup: 'jobs', person: 'jobs', assignment: 'school', class: 'school', project: 'school', event: 'events' };
function areaOf(it) {
  if (!it) return 'other';
  if (it.kind === 'task') {
    if (it.data.area && it.data.area !== 'life') return it.data.area;
    return it.data.before ? areaOf(byId(it.data.before)) : 'other';
  }
  return AREA_OF[it.kind] || 'other';
}
const AREA_COLOR = { gym: 'var(--gym)', food: 'var(--food)', jobs: 'var(--jobs)', school: 'var(--school)', social: 'var(--social)', events: 'var(--cal)', other: 'var(--ink-2)' };
const places = () => S.settings.places || [];
const placeOf = (name) => name && places().find((p) => p.name.toLowerCase() === String(name).toLowerCase().trim());
const DOWS = ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA'];
// Is a place open at a local time? null when we don't know its hours.
function openAt(loc, local) {
  const p = placeOf(loc);
  const h = p?.hours?.[DOWS[new Date(local.slice(0, 10) + 'T12:00:00').getDay()]];
  if (!p?.hours || h === undefined || h === null) return null;
  if (h === false) return false;
  const t = Number(local.slice(11, 13)) + Number(local.slice(14, 16)) / 60;
  return t >= h[0] && t < h[1];
}
 const hoursText = (h) => (h === undefined || h === null ? 'hours unknown' : h ? `${fmtTime(pad(Math.floor(h[0])) + ':' + pad(Math.round((h[0] % 1) * 60)))}–${fmtTime(pad(Math.floor(h[1]) % 24) + ':' + pad(Math.round((h[1] % 1) * 60)))}` : 'closed');
function mapsUrl(p, dir = true) {
  const q = encodeURIComponent(p.address || p.name);
  const home = placeOf('Home');
  const mode = p.mode === 'bus' ? 'r' : p.mode === 'drive' ? 'd' : 'w';
  return /iPhone|iPad|Macintosh/.test(navigator.userAgent)
    ? `https://maps.apple.com/?${dir ? `${home?.address ? `saddr=${encodeURIComponent(home.address)}&` : ''}daddr=${q}&dirflg=${mode}` : `q=${q}`}`
    : `https://www.google.com/maps/${dir ? `dir/?api=1&${home?.address ? `origin=${encodeURIComponent(home.address)}&` : ''}destination=${q}&travelmode=${p.mode === 'bus' ? 'transit' : p.mode === 'drive' ? 'driving' : 'walking'}` : `search/?api=1&query=${q}`}`;
}
function leaveBy(start, loc) {
  const p = placeOf(loc);
  return p?.travel ? addMinutes(start, -Number(p.travel)) : null;
}
function sessionsOn(ymd) {
  const out = [];
  for (const it of S.items) for (const s of it.data?.sessions || []) if (s.start?.slice(0, 10) === ymd) out.push({ it, s });
  return out;
}
// Same rule as the server's prepAt: when the "before you go" tasks are due.
function prepDay(it) {
  if (!it.date) return null;
  const pl = it.data?.prep_lead || 'night';
  if (pl === 'night') return addDays(it.date, -1);
  if (pl === 'morning') return it.date.slice(0, 10);
  const moment = it.date.length > 10 ? it.date.slice(0, 16) : `${it.date}T09:00`;
  return addMinutes(moment, -Number(pl)).slice(0, 10);
}
function addMinutes(local, m) {
  const d = new Date(local.slice(0, 16));
  d.setMinutes(d.getMinutes() + m);
  return localIso(d);
}
const hiddenEv = (title) => (S.settings.hidden_events || []).some((h) => h && title.toLowerCase().includes(h.toLowerCase()));
const linkedTasks = (id) => ofKind('task').filter((t) => t.data.before === id);
function sessionFor(ymd) {
  const lg = ofKind('lift').find((l) => l.date === ymd && gym().order.includes(l.data.session));
  if (lg) return lg.data.session;
  const t = today();
  if (ymd < t) return null;
  const order = gym().order;
  const loggedToday = ofKind('lift').some((l) => l.date === t && order.includes(l.data.session));
  let n = 0;
  for (let d = loggedToday ? addDays(t, 1) : t; d < ymd; d = addDays(d, 1)) if (gymOn(d)) n++;
  return order[(order.indexOf(nextSession()) + n + (loggedToday ? 1 : 0)) % order.length];
}
const durOf = (it) => (it.data.minutes ? Number(it.data.minutes) : ({ event: 90, jobevent: 60, person: 30 }[it.kind] ?? 0));

function dayEntries(ymd) {
  const timed = [], anytime = [], allday = [];
  const linked = new Set(ofKind('event').filter((i) => i.data.external && i.date).map((i) => i.title + '|' + i.date.slice(0, 10)));
  for (const e of eventsOn(ymd)) {
    if (linked.has(e.title + '|' + ymd)) continue;
    if (e.allDay) { allday.push(e); continue; }
    const st = e.start.slice(0, 16);
    timed.push({ type: 'ext', e, start: st, end: e.end && e.end.length > 10 ? e.end.slice(0, 16) : addMinutes(st, 60), title: e.title, area: 'events', color: e.color, loc: e.location });
  }
  const g = gymOn(ymd);
  const lifts = ofKind('lift').filter((l) => l.date === ymd);
  if (g) {
    const st = `${ymd}T${g.time}`;
    const ses = sessionFor(ymd);
    timed.push({ type: 'gym', start: st, end: addMinutes(st, gym().minutes || 55), title: lifts.length ? lifts.map((l) => l.title).join(', ') : `Gym${ses ? ' · ' + sesName(ses) : ''}`, area: 'gym', loc: g.place, done: lifts.length > 0 });
  }
  for (const { it, s } of sessionsOn(ymd)) timed.push({ type: 'sess', it, s, start: s.start, end: addMinutes(s.start, s.minutes || 60), title: `Work on ${it.title}`, area: areaOf(it), done: s.done, loc: it.data.location });
  // Check-ins repeat on their cadence: shown on every day they fall on, done if logged that day.
  for (const f of ofKind('friend')) {
    if (!f.date) continue;
    const every = EVERY_DAYS[f.data.every] || 7;
    const t = today();
    const logged = (f.data.log || []).some((l) => l.d === ymd);
    const due = f.date.slice(0, 10);
    const onCadence = ymd >= due && daysBetween(due, ymd) % every === 0;
    const overdueToday = ymd === t && due < t;
    if (!(logged || onCadence || overdueToday)) continue;
    const title = `${f.data.action || 'Check in with'} ${f.title}`;
    if (f.data.time) {
      const st = `${ymd}T${f.data.time}`;
      timed.push({ type: 'item', it: f, start: st, end: addMinutes(st, 15), title, area: 'social', done: logged });
    } else anytime.push({ it: f, area: 'social' });
  }
  for (const it of itemsOn(ymd)) {
    if (it.kind === 'friend') continue;
    if (it.date.length > 10) {
      const dur = durOf(it);
      timed.push({ type: 'item', it, start: it.date.slice(0, 16), end: addMinutes(it.date, dur), title: it.title, area: areaOf(it), done: DONE.has(it.status), loc: it.data.location, deadline: dur === 0 });
    } else anytime.push({ it, area: areaOf(it) });
  }
  return { timed, anytime, allday };
}

const SCALE = 1.15, MINH = 58, GAP = 6;
function layout(entries, ymd) {
  const toMin = (l) => daysBetween(ymd, l) * 1440 + Number(l.slice(11, 13)) * 60 + Number(l.slice(14, 16));
  const list = entries.map((e) => ({ ...e, s: toMin(e.start), e2: Math.max(toMin(e.end), toMin(e.start)) })).sort((a, b) => a.s - b.s || b.e2 - a.e2);
  const clusters = [];
  let cur = null;
  for (const e of list) {
    if (!cur || (e.s - cur.s0) * SCALE >= cur.bottom) {
      cur = { s0: e.s, bottom: 0, endMin: e.s, cols: [], items: [] };
      clusters.push(cur);
    }
    e.top = (e.s - cur.s0) * SCALE;
    e.h = Math.max((e.e2 - e.s) * SCALE, MINH);
    const samePlace = (a, b) => !a.loc || !b.loc || a.loc.trim().toLowerCase() === b.loc.trim().toLowerCase();
    let c = cur.cols.findIndex((col) => col.bottom <= e.top + GAP + 0.5 && !(col.last && col.last.e2 >= e.s && !samePlace(col.last, e)));
    if (c < 0) { c = cur.cols.length; cur.cols.push({ bottom: 0, last: null }); }
    cur.cols[c] = { bottom: e.top + e.h + GAP, last: e };
    e.col = c;
    cur.items.push(e);
    cur.bottom = Math.max(cur.bottom, e.top + e.h + GAP);
    cur.endMin = Math.max(cur.endMin, e.e2);
  }
  // Let each block stretch right across columns that are free while it's on screen.
  for (const c of clusters) {
    const n = c.cols.length;
    for (const e of c.items) {
      e.span = 1;
      for (let k = e.col + 1; k < n; k++) {
        if (c.items.some((o) => o.col === k && o.top < e.top + e.h && e.top < o.top + o.h)) break;
        e.span++;
      }
    }
  }
  return clusters;
}
const clock = (l) => { const h = Number(l.slice(11, 13)), m = l.slice(14, 16); return `${h % 12 || 12}${m !== '00' ? ':' + m : ''}`; };
const ampm = (l) => (Number(l.slice(11, 13)) >= 12 ? 'pm' : 'am');
function block(e, n) {
  const narrow = e.span < n;
  const tiny = n >= 3 && e.span === 1;
  const color = e.type === 'ext' && e.color ? esc(e.color) : AREA_COLOR[e.area] || 'var(--ink-2)';
  const lb = e.loc && !e.done ? leaveBy(e.start, e.loc) : null;
  const time = e.deadline ? `due ${fmtTime(e.start.slice(11, 16))}` : `${fmtTime(e.start.slice(11, 16))}–${fmtTime(e.end.slice(11, 16))}`;
  const closed = e.loc && openAt(e.loc, e.start) === false;
  const meta = [time, !narrow && e.loc && esc(e.loc), closed ? '<em class="closed">closed then</em>' : lb && `leave ${fmtTime(lb.slice(11, 16))}`].filter(Boolean).join(' · ');
  let attrs = '', check = '', extra = '';
  if (e.type === 'item') {
    attrs = `data-id="${e.it.id}" data-act="edit"`;
    if (e.it.kind === 'friend') check = `<button class="bchk" data-act="checkin" data-type="call" aria-label="Done"></button>`;
    else if (KINDS[e.it.kind].check && !tiny) check = `<button class="bchk ${e.done ? 'on' : ''}" data-act="toggle" aria-label="Done">${e.done ? CHECK : ''}</button>`;
    const lt = KINDS[e.it.kind].prep ? linkedTasks(e.it.id) : [];
    if (lt.length && !narrow) extra = `<div class="bchips">${lt.map((t) => `<span class="${DONE.has(t.status) ? 'did' : ''}">${esc(t.title)}</span>`).join('')}</div>`;
  } else if (e.type === 'sess') {
    attrs = `data-id="${e.it.id}" data-sid="${e.s.id}" data-act="edit"`;
    if (!tiny) check = `<button class="bchk ${e.done ? 'on' : ''}" data-act="sessToggle" aria-label="Done">${e.done ? CHECK : ''}</button>`;
  } else if (e.type === 'ext') attrs = `data-ev="${S.events.indexOf(e.e)}" data-act="extEvent"`;
  else if (e.type === 'gym') attrs = `data-act="go" data-href="#/gym"`;
  const style = `top:${e.top}px;height:${e.h - GAP}px;left:calc(${e.col} * (100% + ${GAP}px) / ${n});width:calc(${e.span} * (100% + ${GAP}px) / ${n} - ${GAP}px);--bc:${color}`;
  return `<div class="blk ${e.done ? 'done' : ''} ${narrow ? 'narrow' : ''} ${tiny ? 'tiny' : ''} ${e.deadline ? 'deadline' : ''}" style="${style}" ${attrs}>${check}<b>${esc(e.title)}</b><span>${meta}</span>${extra}</div>`;
}
const nowLine = (top) => `<div class="now-line" style="top:${top}px"><span>${fmtTime(localIso(new Date()).slice(11, 16))}</span></div>`;
function planner(timed, ymd) {
  if (!timed.length) return '';
  const cl = layout(timed, ymd);
  const isToday = ymd === today();
  const nowMin = new Date().getHours() * 60 + new Date().getMinutes();
  let placed = !isToday;
  let html = '';
  if (!placed && nowMin < cl[0].s0) { html += `<div class="now-wrap">${nowLine(0)}</div>`; placed = true; }
  cl.forEach((c, i) => {
    if (i > 0) {
      const gap = c.s0 - cl[i - 1].endMin;
      const inGap = !placed && nowMin >= cl[i - 1].endMin && nowMin < c.s0;
      if (gap >= 30) html += `<div class="free ${inGap ? 'has-now' : ''}"><span>Free · ${gap >= 60 ? Math.floor(gap / 60) + 'h' + (gap % 60 ? ' ' + (gap % 60) + 'm' : '') : gap + 'm'}</span>${inGap ? nowLine(-1) : ''}</div>`;
      else if (inGap) html += `<div class="now-wrap">${nowLine(0)}</div>`;
      if (inGap) placed = true;
    }
    const n = c.cols.length;
    const tops = [];
    for (const e of c.items) if (!tops.length || e.top - tops[tops.length - 1].top >= 38) tops.push(e);
    let nl = '';
    if (!placed && nowMin >= c.s0 && nowMin <= c.endMin) {
      // Inside a cluster: interpolate within the block the time falls in (blocks can be taller than their duration).
      const hit = c.items.filter((e) => nowMin >= e.s && nowMin <= e.e2).sort((a, b) => b.s - a.s)[0];
      const top = hit ? hit.top + ((nowMin - hit.s) / Math.max(1, hit.e2 - hit.s)) * (hit.h - GAP) : (nowMin - c.s0) * SCALE;
      nl = nowLine(Math.min(top, c.bottom - GAP)); placed = true;
    }
    html += `<div class="pl-cl" style="height:${c.bottom}px">${nl}${tops.map((e) => `<div class="pl-tm" style="top:${e.top}px">${clock(e.start)}<small>${ampm(e.start)}</small></div>`).join('')}${c.items.map((e) => block(e, n)).join('')}</div>`;
  });
  if (!placed) html += `<div class="now-wrap">${nowLine(0)}</div>`;
  return `<div class="planner">${html}</div>`;
}

// Vertical stream: one card per thing, time down the left.
function streamRow(e) {
  const lb = e.loc && !e.done ? leaveBy(e.start, e.loc) : null;
  const closed = e.loc && openAt(e.loc, e.start) === false;
  const when = e.deadline ? `due ${fmtTime(e.start.slice(11, 16))}` : `${fmtTime(e.start.slice(11, 16))}–${fmtTime(e.end.slice(11, 16))}`;
  const meta = [when, e.loc && esc(e.loc), closed ? '<span class="chip late">closed then</span>' : lb && `leave ${fmtTime(lb.slice(11, 16))}`].filter(Boolean).join(' · ');
  const color = e.type === 'ext' && e.color ? esc(e.color) : AREA_COLOR[e.area];
  if (e.type === 'item') {
    if (e.it.kind === 'friend') return `<div class="row" data-id="${e.it.id}" data-drag="item:${e.it.id}"><span class="dot" style="background:${color}"></span><div class="main" data-act="edit"><div class="t">${esc(e.title)}</div><div class="s">${meta}</div></div><button class="btn sm ghost" data-act="checkin" data-type="call">Done</button></div>`;
    const k = KINDS[e.it.kind];
    const chk = k.check ? `<button class="check ${e.done ? 'on' : ''}" data-act="toggle" aria-label="Done">${e.done ? CHECK : ''}</button>` : `<span class="dot" style="background:${color}"></span>`;
    const lt = k.prep ? linkedTasks(e.it.id) : [];
    const extra = lt.length ? ` · <span class="chip">${lt.filter((x) => DONE.has(x.status)).length}/${lt.length} before</span>` : '';
    const note = e.it.data?.notes ? `<div class="note">${esc(String(e.it.data.notes).split('\n')[0].slice(0, 110))}</div>` : '';
    return `<div class="row ${e.done ? 'done' : ''}" data-id="${e.it.id}" data-drag="item:${e.it.id}">${chk}<div class="main" data-act="edit"><div class="t">${esc(e.title)}</div><div class="s"><span class="kind">${esc(k.label)}</span> ${meta}${extra}</div>${note}</div></div>`;
  }
  if (e.type === 'sess') return `<div class="row ${e.done ? 'done' : ''}" data-id="${e.it.id}" data-sid="${e.s.id}" data-drag="sess:${e.it.id}:${e.s.id}"><button class="check ${e.done ? 'on' : ''}" data-act="sessToggle" aria-label="Done">${e.done ? CHECK : ''}</button><div class="main" data-act="edit"><div class="t">${esc(e.title)}</div><div class="s"><span class="kind">Session</span> ${meta}</div></div></div>`;
  if (e.type === 'ext') return `<div class="row ev" data-ev="${S.events.indexOf(e.e)}"><span class="dot" style="background:${color}"></span><div class="main" data-act="extEvent"><div class="t">${esc(e.title)}</div><div class="s">${meta}${e.e.cal ? ' · ' + esc(e.e.cal) : ''}</div></div></div>`;
  return `<div class="row ev ${e.done ? 'done' : ''}" data-act="go" data-href="#/gym" data-drag="gym:${e.start.slice(0, 10)}"><span class="dot" style="background:var(--gym)"></span><div class="main"><div class="t">${esc(e.title)}</div><div class="s">${meta}</div></div></div>`;
}
function stream(timed) {
  if (!timed.length) return '';
  const sorted = [...timed].sort((a, b) => a.start.localeCompare(b.start));
  const now = localIso(new Date());
  const showNow = sorted[0].start.slice(0, 10) === today();
  let done = !showNow;
  const nowRow = () => { done = true; return `<div class="tl-now"><span>${fmtTime(now.slice(11, 16))}</span></div>`; };
  // If "now" falls inside an event, the red line goes inside that card instead of between cards.
  const inside = (e) => showNow && !e.deadline && e.start <= now && now < e.end;
  if (sorted.some(inside)) done = true;
  let labeled = false;
  const card = (e) => {
    if (!inside(e)) return streamRow(e);
    const label = !labeled; labeled = true;
    const span = new Date(e.end) - new Date(e.start);
    const pct = Math.max(4, Math.min(96, ((new Date(now) - new Date(e.start)) / span) * 100));
    return `<div class="now-in" style="--p:${pct.toFixed(1)}%">${streamRow(e)}<div class="now-in-line">${label ? `<span>${fmtTime(now.slice(11, 16))}</span>` : ''}</div></div>`;
  };
  return `<div class="tl">${sorted.map((e) => `${!done && e.start > now ? nowRow() : ''}<div class="tl-row"><div class="tl-t">${clock(e.start)}<small>${ampm(e.start)}</small></div><div class="tl-c">${card(e)}</div></div>`).join('')}${!done ? nowRow() : ''}</div>`;
}

function weekBar() {
  const ws = weekStart(S.day), t = today();
  return `<div class="wk"><button class="wk-nav" data-act="wknav" data-n="-7" aria-label="Previous week">‹</button>${Array.from({ length: 7 }, (_, i) => {
    const d = addDays(ws, i);
    const n = itemsOn(d).filter((x) => !DONE.has(x.status)).length + eventsOn(d).length + sessionsOn(d).filter(({ s }) => !s.done).length;
    return `<button class="wd ${d === S.day ? 'on' : ''} ${d === t ? 'is-today' : ''}" data-act="pickDay" data-d="${d}"><small>${new Date(d + 'T12:00:00').toLocaleDateString(undefined, { weekday: 'short' })}</small><b>${Number(d.slice(8))}</b><i class="${n ? 'has' : ''}"></i></button>`;
  }).join('')}<button class="wk-nav" data-act="wknav" data-n="7" aria-label="Next week">›</button></div>`;
}
const CATS = [['all', 'All'], ['gym', 'Gym'], ['food', 'Food'], ['jobs', 'Jobs'], ['school', 'School'], ['social', 'Social']];
function prepCard(fromDay) {
  const lim = addDays(fromDay, 3);
  const parents = S.items.filter((i) => i.date && !DONE.has(i.status) && i.date.slice(0, 10) >= fromDay && i.date.slice(0, 10) <= lim && linkedTasks(i.id).some((x) => !DONE.has(x.status))).sort(sortDate);
  if (!parents.length) return '';
  return parents.map((p) => `<div class="prep">
      <div class="prep-h" data-id="${p.id}" data-act="edit"><span>${icon('bag', 17)}<b>${esc(p.title)}</b></span><span class="chip soon">${esc(fmtDate(p.date))}</span></div>
      ${linkedTasks(p.id).map((x) => `<label class="pitem ${DONE.has(x.status) ? 'done' : ''}" data-id="${x.id}"><input type="checkbox" data-act="taskCheck" ${DONE.has(x.status) ? 'checked' : ''}><span>${esc(x.title)}</span></label>`).join('')}
    </div>`).join('');
}

function viewHome() {
  const d = S.day;
  ensureEvents(addDays(weekStart(d), -1), addDays(weekStart(d), 15));
  const wideNow = window.matchMedia('(min-width: 720px)').matches;
  const cur = !wideNow && S.view === 'overview' ? 'overview' : 'list';
  const views = [['list', 'Day'], ['overview', 'Overview']];
  const viewSeg = wideNow ? '' : `<div class="vseg">${views.map(([v, l]) => `<button class="${cur === v ? 'on' : ''}" data-act="setView" data-v="${v}">${l}</button>`).join('')}</div>`;
  const errs = S.eventErrors.map((e) => `<p class="warn small">${esc(e)}</p>`).join('');
  const wide = window.matchMedia('(min-width: 720px)').matches;
  if (S.view === 'overview' && !wide) return `${weekBar()}${viewSeg}${overview(d)}${errs}`;

  const cat = S.cat || 'all';
  const { timed, anytime, allday } = dayEntries(d);
  const keep = (a) => cat === 'all' || a === cat;
  const tm = timed.filter((e) => keep(e.area));
  const an = anytime.filter((e) => keep(e.area));
  const t = today();
  const overdue = d === t ? ofKind(...AGENDA_KINDS).filter((i) => i.date && i.date.slice(0, 10) < t && !DONE.has(i.status) && keep(areaOf(i)) && !(i.kind === 'task' && i.data.before)).sort(sortDate) : [];
  const someday = d === t && cat === 'all' ? ofKind('task').filter((i) => !i.date && !DONE.has(i.status)) : [];
  const cats = `<div class="cats">${CATS.map(([k, l]) => `<button class="${cat === k ? 'on' : ''}" data-act="setCat" data-c="${k}">${k !== 'all' ? `<i style="background:${AREA_COLOR[k]}"></i>` : ''}${l}</button>`).join('')}</div>`;
  const pills = cat === 'all' && allday.length ? `<div class="pills">${allday.map((e) => `<button class="pill-ev" data-ev="${S.events.indexOf(e)}" data-act="extEvent" style="--bc:${esc(e.color || 'var(--cal)')}">${esc(e.title)}</button>`).join('')}</div>` : '';
  const sectionLink = cat !== 'all' ? `<a class="open-sec" href="#/${cat}">Open ${AREAS[cat]} ›</a>` : '';
  const prep = cat === 'all' ? prepCard(d) : '';
  const body = stream(tm);
  const dayHtml = `${cats}${pills}${wide ? '' : prep}
    ${body || (an.length || overdue.length ? '' : `<p class="empty center">Nothing ${d === t ? 'today' : 'on this day'}</p>`)}
    ${section('<span class="late-t">Overdue</span>', list(overdue, { showKind: true }))}
    ${section('Anytime', list(an.map((x) => x.it), { showKind: true }))}
    ${section('Someday', list(someday))}
    ${sectionLink}${errs}`;
  if (wide) return `${weekBar()}<div class="home-wide"><div class="hw-day">${viewSeg}${dayHtml}</div><aside class="hw-side">${overview(d)}</aside></div>`;
  return `${weekBar()}${viewSeg}${dayHtml}`;
}

function overview(d) {
  const t = today();
  const logged = ofKind('lift').some((l) => l.date === d);
  const ws = weekStart(d);
  const weekLifts = new Set(ofKind('lift').filter((l) => l.date >= ws && l.date <= addDays(ws, 6)).map((l) => l.date)).size;
  const streak = (() => { let n = 0; for (let x = ofKind('lift').some((l) => l.date === t) ? t : addDays(t, -1); ofKind('lift').some((l) => l.date === x); x = addDays(x, -1)) n++; return n; })();
  const ses = sessionFor(d);
  const g = gymOn(d);
  const ring = (frac, label) => `<div class="ring"><svg viewBox="0 0 36 36"><circle cx="18" cy="18" r="15" class="rt"/>${frac > 0 ? `<circle cx="18" cy="18" r="15" class="rv" stroke-dasharray="${(frac * 94.2).toFixed(1)} 94.2" transform="rotate(-90 18 18)"/>` : ''}</svg><b>${label}</b></div>`;
  const ready = ofKind('meal').filter((m) => !mealStatus(m).missing.length).length;
  const soon = ofKind('pantry').filter((i) => i.status === 'in' && i.date && daysBetween(d, i.date) <= 3).sort(sortDate);
  const st = ['applied', 'oa', 'interview', 'offer'];
  const counts = st.map((s) => ofKind('app').filter((a) => a.status === s).length + (s === 'oa' || s === 'interview' ? 0 : 0));
  const maxc = Math.max(1, ...counts);
  const jobsUp = ofKind('jobevent').filter((e) => e.status !== 'done' && e.date >= d).sort(sortDate);
  const due = ofKind('assignment').filter((a) => a.status !== 'done' && a.date && a.date.slice(0, 10) >= d && a.date.slice(0, 10) <= addDays(d, 7)).sort(sortDate);
  const { timed, anytime } = dayEntries(d);
  const count = timed.length + anytime.length;
  const hero = d === t ? nextUp() : '';
  const heroAlt = !hero ? `<div class="nextup" style="--c:var(--ink)"><span class="nu-k">${esc(fmtDate(d))}</span><span class="nu-t">${count ? `${count} thing${count > 1 ? 's' : ''}` : 'Nothing planned'}</span><span class="nu-s">${timed.length ? esc(timed.sort((a, b) => a.start.localeCompare(b.start))[0].title) + ' first' : ''}</span></div>` : '';
  const goals = ofKind('goal').filter((g) => g.status !== 'done').slice(0, 4);
  const goalStrip = goals.length ? `<a class="gstrip" href="#/goals">${goals.map((g) => { const p = goalProgress(g); return `<span class="gs"><span class="gs-t">${esc(g.title)}</span><span class="gbar"><span style="width:${p.pct}%"></span></span></span>`; }).join('')}</a>` : `<a class="gstrip empty-g" href="#/goals">Set goals ›</a>`;
  return `${hero || heroAlt}
    ${goalStrip}
    <div class="bento">
      <a class="bx" href="#/gym"><span class="bk"><i style="background:var(--gym)"></i>Gym</span>${ring(weekLifts / 7, logged ? 'Done' : g && ses ? gym().short[ses] : 'Rest')}<span class="bs">${weekLifts}/7 this week${streak ? ` · ${streak}-day streak` : ''}</span></a>
      <a class="bx" href="#/food"><span class="bk"><i style="background:var(--food)"></i>Food</span><span class="bv">${ready} ready</span><span class="bs">${soon.length ? 'use soon' : `${ofKind('shop').filter((i) => i.status !== 'bought').length} to buy`}</span><span class="bchips2">${soon.slice(0, 3).map((i) => `<span>${esc(i.title)} · ${Math.max(0, daysBetween(d, i.date))}d</span>`).join('')}</span></a>
      <a class="bx" href="#/jobs"><span class="bk"><i style="background:var(--jobs)"></i>Jobs</span><span class="bars">${counts.map((c, i) => `<span style="height:${Math.max(6, (c / maxc) * 100)}%;opacity:${1 - i * 0.18}"></span>`).join('')}</span><span class="bs">${counts[0]} applied · ${counts[1]} OA · ${counts[2]} interview</span>${jobsUp[0] ? `<span class="bs strong">${esc(jobsUp[0].data.type || 'Interview')}: ${esc(jobsUp[0].title)} ${esc(fmtDate(jobsUp[0].date))}</span>` : ''}</a>
      <a class="bx" href="#/social"><span class="bk"><i style="background:var(--social)"></i>Social</span><span class="bv">${hangoutsSince(ws)}/${({ ...DEFAULT_TARGETS, ...(S.settings.targets || {}) }).hangouts}</span><span class="bs">hangouts this week${ofKind('friend').filter((f) => f.date && f.date <= d).length ? ` · ${ofKind('friend').filter((f) => f.date && f.date <= d).length} to check in` : ''}</span></a>
      <a class="bx" href="#/school"><span class="bk"><i style="background:var(--school)"></i>School</span><span class="bv">${due.length} due</span><span class="bs">${due.slice(0, 2).map((a) => `${esc(a.title)} ${esc(fmtDate(a.date).split(' ')[0])}`).join(' · ') || 'next 7 days'}</span></a>
    </div>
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
  const attrs = (e) => (e.type === 'ext' ? `data-ev="${S.events.indexOf(e.e)}" data-act="extEvent"` : e.type === 'gym' ? `data-act="go" data-href="#/gym"` : `data-id="${e.it.id}" data-act="edit"`);
  const lb = (e) => { const l = e.loc ? leaveBy(e.start, e.loc) : null; return l ? ` · leave ${fmtTime(l.slice(11, 16))}` : ''; };
  if (group.length === 1) {
    return `<div class="nextup" ${attrs(first)} style="--c:${first.type === 'ext' && first.color ? first.color : AREA_COLOR[first.area]}"><span class="nu-k">Next up · ${esc(relTime(first.start))}</span><span class="nu-t">${esc(first.title)}</span><span class="nu-s">${esc(fmtDate(first.start))}${first.loc ? ' · ' + esc(first.loc) : ''}${lb(first)}</span></div>`;
  }
  const same = group.every((g) => g.start === first.start);
  return `<div class="nextup multi"><span class="nu-k">Next up · ${esc(relTime(first.start))} · ${group.length} ${same ? 'at once' : 'overlapping'}</span>
    ${group.map((g) => `<div class="nu-item" ${attrs(g)}><i style="background:${g.type === 'ext' && g.color ? g.color : AREA_COLOR[g.area]}"></i><span class="nu-it">${esc(g.title)}</span><span class="nu-is">${esc(fmtTime(g.start.slice(11, 16)))}${g.end > g.start ? '–' + esc(fmtTime(g.end.slice(11, 16))) : ''}${g.loc ? ' · ' + esc(g.loc) : ''}${lb(g)}</span></div>`).join('')}</div>`;
}

function viewCalendar() {
  const t = today();
  S.calMonth ||= S.day.slice(0, 7);
  const [y, m] = S.calMonth.split('-').map(Number);
  const gridStart = weekStart(`${S.calMonth}-01`);
  const days = Array.from({ length: 42 }, (_, i) => addDays(gridStart, i));
  ensureEvents(days[0], days[41]);
  const label = new Date(y, m - 1, 1).toLocaleDateString(undefined, { month: 'long', year: 'numeric' });
  const cells = days.map((d) => {
    const its = itemsOn(d).filter((i) => !DONE.has(i.status));
    const dots = [
      (eventsOn(d).length || its.some((i) => i.kind === 'event')) && 'var(--cal)',
      (its.some((i) => areaOf(i) === 'school') || sessionsOn(d).some(({ s }) => !s.done)) && 'var(--school)',
      its.some((i) => areaOf(i) === 'jobs') && 'var(--jobs)',
      its.some((i) => ['food', 'other'].includes(areaOf(i))) && 'var(--ink-3)',
    ].filter(Boolean).map((c) => `<i style="background:${c}"></i>`).join('');
    const cls = [d.slice(0, 7) !== S.calMonth && 'other', d === t && 'today', d === S.day && 'sel'].filter(Boolean).join(' ');
    return `<button class="cday ${cls}" data-act="pickDay" data-d="${d}" data-home="1"><span>${Number(d.slice(8))}</span><span class="dots">${dots}</span></button>`;
  }).join('');
  return `
    <div class="cal">
      <div class="cal-h"><button class="icon-btn" data-act="calnav" data-n="-1" aria-label="Previous month">‹</button><b>${esc(label)}</b><button class="icon-btn" data-act="calnav" data-n="1" aria-label="Next month">›</button></div>
      <div class="cal-w">${['M', 'T', 'W', 'T', 'F', 'S', 'S'].map((x) => `<span>${x}</span>`).join('')}</div>
      <div class="cal-g">${cells}</div>
    </div>`;
}

function openExtEvent(e) {
  if (!e) return;
  sheetForm.innerHTML = `
    <div class="sheet-h"><b>${esc(e.title)}</b><button value="cancel" class="x" aria-label="Close">×</button></div>
    <p class="small muted">${esc(fmtDate(e.start))}${e.location ? ' · ' + esc(e.location) : ''}${e.cal ? ' · ' + esc(e.cal) : ''}</p>
    <button type="button" class="btn wide" data-act="extPrep">Before-you-go list</button>
    <label>Hide events containing<input id="hide-pat" value="${esc(e.title)}"></label>
    <button type="button" class="btn ghost wide" data-act="extHide">Hide</button>`;
  S.extEv = e;
  showSheet();
}

// ----- dock (quick add) -----
const QCHIPS = [['', 'Auto'], ['task', 'Task'], ['event', 'Event'], ['assignment', 'Due'], ['jobevent', 'Interview'], ['shop', 'Grocery'], ['person', 'Person']];
function renderDockChips() {
  const c = $('#qchips');
  if (c) c.innerHTML = QCHIPS.map(([k, l]) => `<button type="button" class="qchip ${(S.qKind || '') === k ? 'on' : ''}" data-act="qkind" data-k="${k}">${l}</button>`).join('');
}

const WD = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];
const MON = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);
function parseQuick(raw, forceKind) {
  let s = ` ${raw} `;
  let date = null, time = null, m;
  const cut = (x) => { s = s.replace(x, ' '); };
  if ((m = s.match(/\s(?:at\s+|@\s*)?(\d{1,2})(?::(\d{2}))?\s*(am|pm|a|p)(?=\s)/i))) {
    let h = Number(m[1]) % 12; if (/p/i.test(m[3])) h += 12;
    time = `${pad(h)}:${pad(Number(m[2] || 0))}`; cut(m[0]);
  } else if ((m = s.match(/\s(?:at\s+|@\s*)?([01]?\d|2[0-3]):([0-5]\d)(?=\s)/))) { time = `${pad(Number(m[1]))}:${m[2]}`; cut(m[0]); }
  else if ((m = s.match(/\s(?:at\s+)?noon(?=\s)/i))) { time = '12:00'; cut(m[0]); }
  else if ((m = s.match(/\s(?:at\s+)?midnight(?=\s)/i))) { time = '23:59'; cut(m[0]); }
  if ((m = s.match(/\stonight(?=\s)/i))) { date = today(); time ||= '20:00'; cut(m[0]); }
  const pre = '(?:due\\s+|on\\s+|by\\s+|this\\s+)?';
  if (date) {}
  else if ((m = s.match(new RegExp(`\\s${pre}(today|tod)(?=\\s)`, 'i')))) { date = today(); cut(m[0]); }
  else if ((m = s.match(new RegExp(`\\s${pre}(tomorrow|tmrw|tmr)(?=\\s)`, 'i')))) { date = addDays(today(), 1); cut(m[0]); }
  else if ((m = s.match(/\sin\s+(\d+)\s+(days?|weeks?)(?=\s)/i))) { date = addDays(today(), Number(m[1]) * (/w/i.test(m[2]) ? 7 : 1)); cut(m[0]); }
  else if ((m = s.match(new RegExp(`\\s${pre}(next\\s+)?(sun|mon|tues?|wed|thu|thur|thurs|fri|sat)(day|nesday|sday|urday|rsday)?(?=\\s)`, 'i')))) {
    const target = WD.indexOf(m[2].slice(0, 3).toLowerCase());
    let n = (target - new Date().getDay() + 7) % 7;
    if (n === 0 && !(time && time > localIso(new Date()).slice(11))) n = 7;
    date = addDays(today(), n); cut(m[0]);
  } else if ((m = s.match(new RegExp(`\\s${pre}(${MON.join('|')})[a-z]*\\.?\\s+(\\d{1,2})(?:st|nd|rd|th)?(?=\\s)`, 'i')))) {
    const y = new Date().getFullYear();
    date = `${y}-${pad(MON.indexOf(m[1].toLowerCase()) + 1)}-${pad(Number(m[2]))}`;
    if (date < today()) date = `${y + 1}${date.slice(4)}`;
    cut(m[0]);
  } else if ((m = s.match(new RegExp(`\\s${pre}(\\d{1,2})/(\\d{1,2})(?=\\s)`)))) {
    const y = new Date().getFullYear();
    date = `${y}-${pad(Number(m[1]))}-${pad(Number(m[2]))}`;
    if (date < today()) date = `${y + 1}${date.slice(4)}`;
    cut(m[0]);
  }
  if (time && !date) date = time > localIso(new Date()).slice(11) ? today() : addDays(today(), 1);
  let title = s.replace(/\s+/g, ' ').trim();
  let kind = 'task', status = null, prep = [];
  const data = {};
  const clsHit = ofKind('class').map((c) => {
    const code = c.title.match(/([A-Z]+)\s*(\d{3})/i);
    if (!code) return null;
    const re = new RegExp(`\\b(?:${code[1]}\\s*)?${code[2]}\\b`, 'i');
    return re.test(title) ? { c, re } : null;
  }).find(Boolean);
  if ((m = title.match(/\b(OA|online assessment|hackerrank|codesignal|phone screen|recruiter call|technical interview|behavioral interview|final round|superday|interview)\b/i))) {
    kind = 'jobevent';
    const w = m[1].toLowerCase();
    data.type = /^oa$|online|hackerrank|codesignal/.test(w) ? 'OA' : /phone/.test(w) ? 'Phone screen' : /recruiter/.test(w) ? 'Recruiter call' : /behav/.test(w) ? 'Behavioral' : /final|super/.test(w) ? 'Final round' : 'Technical';
    title = title.replace(m[0], ' ').replace(/^\s*(for|with|at|@)\s+/i, '').replace(/\s+(for|with|at)\s*$/i, '').replace(/\s+/g, ' ').trim() || m[1];
  } else if ((m = title.match(/^(?:coffee chat|coffee|chat|call|meet)\s+with\s+(.+)/i))) { kind = 'person'; title = m[1]; status = date ? 'scheduled' : 'to-reach'; }
  else if ((m = title.match(/^(apply|applied)\s+(?:to|for|at)\s+(.+)/i))) { kind = 'app'; title = m[2]; status = /ed$/i.test(m[1]) ? 'applied' : 'wishlist'; }
  else if (clsHit || /\b(hw|homework|mp|lab|exam|midterm|final exam|quiz|pset|problem set|essay|reading)\b/i.test(title) || /\bdue\b/i.test(raw)) {
    kind = 'assignment';
    if (clsHit) { data.class = clsHit.c.title; title = title.replace(clsHit.re, ' ').replace(/\s+/g, ' ').trim() || title; }
    title = title.replace(/\bdue\b/ig, '').replace(/\s+/g, ' ').trim();
  } else if (/\b(party|dinner|lunch|brunch|birthday|bday|hangout|meetup|concert|game|wedding|trip|flight|visit|movie|date|potluck)\b/i.test(title)) kind = 'event';
  else if (!date && (m = title.match(/^(buy|get|grab|pick up)\s+(.+)/i)) && !/\b(for|gift|present)\b/i.test(title)) { kind = 'shop'; title = m[2]; data.priority = 'now'; }
  if (forceKind) {
    kind = forceKind;
    if (kind !== 'assignment') delete data.class;
    if (kind !== 'jobevent') delete data.type;
    if (kind === 'shop') data.priority = 'now';
    status = null;
  }
  if (KINDS[kind].prep && (m = title.match(/\s*(?:[-—,;:]\s*)?\b(?:bring|need to get|get|buy|pick up)\s+(.+)$/i)) && m.index > 0) {
    prep = m[1].split(/\s*(?:,|\band\b|&)\s*/).filter(Boolean).map((t) => ({ t }));
    title = title.slice(0, m.index).trim();
  }
  if (prep.length) { data.prep = prep; data.prep_lead = 'night'; }
  status ||= KINDS[kind].statuses?.[0] || null;
  if (kind === 'person' && date && !forceKind) status = 'scheduled';
  title = title.replace(/\b(hw|mp|oa|cs|ece|math|stat)\b/gi, (w) => w.toUpperCase());
  return { kind, title: cap(title || raw.trim()), date: date ? date + (time ? 'T' + time : '') : null, status, data };
}
function renderQuickPreview() {
  const inp = $('#qin'), box = $('#qprev');
  if (!inp || !box) return;
  if (!inp.value.trim()) { box.innerHTML = ''; return; }
  const p = parseQuick(inp.value, S.qKind);
  const pick = PICK.find(([k]) => k === p.kind);
  box.innerHTML = [
    `<span class="chip strong">${pick ? icon(pick[1], 13) + ' ' : ''}${esc(KINDS[p.kind].label)}</span>`,
    `<span class="qtitle">${esc(p.title)}</span>`,
    p.data.class && `<span class="chip">${esc(p.data.class)}</span>`,
    p.data.type && `<span class="chip">${esc(p.data.type)}</span>`,
    p.date && `<span class="chip soon">${esc(fmtDate(p.date))}</span>`,
    p.data.prep && `<span class="chip">before: ${esc(p.data.prep.map((x) => x.t).join(', '))}</span>`,
  ].filter(Boolean).join(' ');
}

// ----- gym -----
function nextSession() {
  const order = gym().order;
  const lifts = ofKind('lift').filter((l) => order.includes(l.data.session)).sort(sortDate);
  const last = lifts.at(-1);
  if (!last) return gym().first || order[0];
  if (last.date === today()) return last.data.session;
  return order[(order.indexOf(last.data.session) + 1) % order.length];
}
function lastFor(name) {
  const l = ofKind('lift').filter((x) => x.data.sets?.[name] && x.date < today()).sort(sortDate).at(-1);
  return l ? `${l.data.sets[name]} (${fmtDate(l.date)})` : null;
}
function profileTargets() {
  const p = S.settings.profile || {};
  const w = latestWeight() || Number(p.weight);
  const inches = Number(p.ft || 0) * 12 + Number(p.inch || 0);
  if (!w || !inches || !p.age || !p.sex) return null;
  const kg = w * 0.4536, cm = inches * 2.54;
  const bmr = 10 * kg + 6.25 * cm - 5 * Number(p.age) + (p.sex === 'male' ? 5 : -161);
  const tdee = bmr * 1.45;
  const pace = Number(p.pace || 2);
  const floor = p.sex === 'male' ? 1500 : 1200;
  const kcal = Math.max(floor, Math.round((tdee - pace * 500) / 50) * 50);
  const protein = Math.round((Number(p.goal) || w - 30) * 0.8 / 5) * 5;
  return { tdee: Math.round(tdee / 50) * 50, kcal, protein, pace, floored: kcal === floor, weeks: Math.ceil(Math.max(0, w - (Number(p.goal) || w - 30)) / pace) };
}
const weighs = () => ofKind('weigh').filter((w) => w.data.lbs).sort(sortDate);
const latestWeight = () => Number(weighs().at(-1)?.data.lbs) || null;

function weightChart() {
  const ws = weighs();
  if (ws.length < 2) return '';
  const goal = Number(S.settings.profile?.goal) || null;
  const vals = ws.map((w) => Number(w.data.lbs));
  const lo = Math.min(...vals, goal ?? Infinity) - 2, hi = Math.max(...vals) + 2;
  const t0 = new Date(ws[0].date + 'T12:00:00').getTime(), t1 = new Date(ws.at(-1).date + 'T12:00:00').getTime();
  const W = 320, H = 140, L = 34, R = 8, T = 10, B = 22;
  const x = (d) => L + ((new Date(d + 'T12:00:00').getTime() - t0) / Math.max(1, t1 - t0)) * (W - L - R);
  const y = (v) => T + (1 - (v - lo) / (hi - lo)) * (H - T - B);
  const pts = ws.map((w) => `${x(w.date).toFixed(1)},${y(Number(w.data.lbs)).toFixed(1)}`).join(' ');
  const ticks = [lo + 2, (lo + hi) / 2, hi - 2].map((v) => Math.round(v));
  const grid = ticks.map((v) => `<line x1="${L}" x2="${W - R}" y1="${y(v)}" y2="${y(v)}" class="grid"/><text x="${L - 6}" y="${y(v) + 3}" class="axis" text-anchor="end">${v}</text>`).join('');
  const goalLine = goal ? `<line x1="${L}" x2="${W - R}" y1="${y(goal)}" y2="${y(goal)}" class="goal"/><text x="${W - R}" y="${y(goal) - 4}" class="axis" text-anchor="end">goal ${goal}</text>` : '';
  const dots = ws.map((w) => `<circle cx="${x(w.date)}" cy="${y(Number(w.data.lbs))}" r="4" class="pt"/><circle cx="${x(w.date)}" cy="${y(Number(w.data.lbs))}" r="14" class="hit" data-tip="${esc(fmtDate(w.date))}: ${esc(w.data.lbs)} lb"/>`).join('');
  return `<svg viewBox="0 0 ${W} ${H}" class="chart" role="img" aria-label="Weight over time">
    ${grid}${goalLine}
    <text x="${L}" y="${H - 6}" class="axis">${esc(fmtDate(ws[0].date))}</text>
    <text x="${W - R}" y="${H - 6}" class="axis" text-anchor="end">${esc(fmtDate(ws.at(-1).date))}</text>
    <polyline points="${pts}" class="line"/>${dots}
  </svg>`;
}

function viewGym() {
  const g = gym();
  const t = S.day || today();
  const dow = dowOf(t);
  const logToday = ofKind('lift').filter((l) => l.date === t);
  S.sub ||= 'today';
  const tabs = subtabs([['today', t === today() ? 'Today' : fmtDate(t)], ['body', 'Weight & food'], ['plan', 'Plan'], ['log', 'History']]);

  if (S.sub === 'today') {
    const isLift = !!gymOn(t), isCardio = false;
    const loggedLift = logToday.find((l) => gym().order.includes(l.data.session));
    const forced = S.forceSession || (loggedLift && !isLift ? loggedLift.data.session : null);
    const sess = forced || sessionFor(t) || nextSession();
    let card;
    if (isLift || gym().order.includes(forced)) {
      const exs = g.sessions[sess];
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
        <input name="_notes" placeholder="Notes (how it felt, what to change)" value="${esc(doneLift?.data.notes || '')}">
        <button class="btn wide">${doneLift ? 'Update log' : 'Log workout'}</button></form></section>`;
    } else {
      card = `<section class="callout"><b>Rest day</b><p>Recovery is when you actually get stronger. Walk around campus, hit your steps, prep food for the week if you haven't.</p></section>`;
    }
    const firstTime = !ofKind('lift').some((l) => l.data.session === sess);
    const intro = firstTime ? `<section class="callout"><b>First ${esc(sesName(sess).toLowerCase())} day: baseline.</b>
      <p>For each exercise, start at the lightest setting and do 10 reps. If you could easily have done 5+ more, go up one step and try again. Log the weight where 10–12 reps feels like a 7 out of 10. Tap any exercise for a video, and write down seat/pin settings in its notes.</p>
      <a class="vchip" href="https://youtu.be/${g.intro.video}" target="_blank" rel="noopener">${icon('play', 12)} ${esc(g.intro.title)}</a></section>` : '';
    const ws = weekStart(t);
    const strip = Array.from({ length: 7 }, (_, i) => {
      const d = addDays(ws, i), code = dowOf(d);
      const plan = g.lift_days.includes(code) ? 'Lift' : 'Rest';
      const did = ofKind('lift').some((l) => l.date === d);
      return `<div class="day ${d === t ? 'now' : ''} ${did ? 'did' : ''}" data-act="pickDay" data-d="${d}"><div class="small muted">${new Date(d + 'T12:00:00').toLocaleDateString(undefined, { weekday: 'narrow' })}</div><div>${did ? CHECK : plan === 'Rest' ? '·' : '<i class="pdot"></i>'}</div></div>`;
    }).join('');
    const gd = gymOn(t), ov = g.overrides?.[t];
    const gymCtl = `<div class="gymctl">${ov?.skip ? `<span>Skipped ${esc(fmtDate(t))}</span><button class="btn sm ghost" data-act="gymReset">Undo</button>` : `<input id="gm-time" type="time" value="${esc(gd?.time || g.time)}" aria-label="Time"><select id="gm-place" aria-label="Place">${places().filter((p) => p.name !== 'Home' && !p.store).map((p) => `<option ${p.name === (gd?.place || g.place) ? 'selected' : ''}>${esc(p.name)}</option>`).join('')}</select><button class="btn sm" data-act="gymMove">${gd ? 'Move' : 'Add'}</button>${gd ? `<button class="btn sm ghost" data-act="gymSkip">Skip</button>` : ''}${ov ? `<button class="btn sm ghost" data-act="gymReset">Reset</button>` : ''}`}</div>`;
    return `${tabs}<div class="week">${strip}</div>${gymCtl}${intro}${card}
      <p class="small muted center">Switch: ${gym().order.map((k) => `<a href="#" data-act="force" data-s="${k}">${esc(sesName(k))}</a>`).join(' · ')}</p>`;
  }

  if (S.sub === 'body') {
    const tg = profileTargets();
    const ws = weighs();
    const first = Number(ws[0]?.data.lbs), last = latestWeight();
    let rate = '';
    if (ws.length >= 2) {
      const days = daysBetween(ws[0].date, ws.at(-1).date) || 1;
      rate = `${(((first - last) / days) * 7).toFixed(1)}/wk`;
    }
    const p = S.settings.profile || {};
    return `${tabs}
      <section><h2>Weigh-in</h2>
        <form data-act="weigh" class="inline"><input name="lbs" type="number" step="0.1" inputmode="decimal" placeholder="lb" required><button class="btn">Log</button></form>
        ${ws.length ? `<div class="stats"><div><b>${last}</b><span>now</span></div><div><b>${(first - last).toFixed(1)}</b><span>lost</span></div><div><b>${rate || '–'}</b><span>pace</span></div></div>` : ''}
        ${weightChart()}
        ${ws.length ? `<details class="more"><summary>All weigh-ins</summary><div class="list">${ws.slice().reverse().map((w) => `<div class="row" data-id="${w.id}"><div class="main" data-act="editWeigh"><div class="t">${esc(w.data.lbs)} lb</div><div class="s">${esc(fmtDate(w.date))}</div></div></div>`).join('')}</div></details>` : ''}
      </section>
      <section><h2>Daily targets</h2>
        ${tg ? `<div class="stats"><div><b>${tg.kcal}</b><span>kcal / day</span></div><div><b>${tg.protein} g</b><span>protein</span></div><div><b>8–10k</b><span>steps</span></div></div>
        <p class="small muted">${tg.pace} lb/week · maintenance ~${tg.tdee} kcal · goal in ~${tg.weeks} weeks${tg.floored ? ' · capped at the minimum' : ''}</p>` : ''}
        <form data-act="profile" class="grid2">
          <label>Height (ft)<input name="ft" type="number" value="${esc(p.ft || '')}"></label>
          <label>(in)<input name="inch" type="number" value="${esc(p.inch || '')}"></label>
          <label>Age<input name="age" type="number" value="${esc(p.age || '')}"></label>
          <label>Sex (for the BMR formula)<select name="sex"><option value=""></option><option ${p.sex === 'male' ? 'selected' : ''}>male</option><option ${p.sex === 'female' ? 'selected' : ''}>female</option></select></label>
          <label>Start weight<input name="weight" type="number" value="${esc(p.weight || '')}"></label>
          <label>Goal weight<input name="goal" type="number" value="${esc(p.goal || '')}"></label>
          <label>Pace<select name="pace">${[1, 1.5, 2, 2.5, 3].map((v) => `<option value="${v}" ${Number(p.pace || 2) === v ? 'selected' : ''}>${v} lb / week</option>`).join('')}</select></label>
          <button class="btn wide">Save</button>
        </form>
      </section>`;
  }

  if (S.sub === 'plan') {
    const days = ['MO', 'TU', 'WE', 'TH', 'FR', 'SA', 'SU'];
    const dayBoxes = (name, sel) => days.map((d) => `<label class="dbox"><input type="checkbox" name="${name}" value="${d}" ${sel.includes(d) ? 'checked' : ''}>${d[0] + d[1].toLowerCase()}</label>`).join('');
    return `${tabs}
      <section><h2>Start here</h2><a class="vchip big" href="https://youtu.be/${g.intro.video}" target="_blank" rel="noopener">${icon('play', 14)} ${esc(g.intro.title)}</a></section>
      <section><h2>How this works</h2><ul class="rules">${g.rules.map((r) => `<li>${esc(r)}</li>`).join('')}</ul></section>
      ${gym().order.map((s) => `<section><h2>${esc(sesName(s))} <span class="muted">· ${esc(sesAbout(s))}</span></h2><div class="list">${g.sessions[s].map((e) => `<div class="row"><div class="main" data-act="exercise" data-name="${esc(e.name)}"><div class="t">${esc(e.name)} <span class="muted">${esc(e.sets)}</span></div><div class="s">${esc(e.cue)}</div></div><span class="vchip">${icon('play', 12)}</span></div>`).join('')}</div></section>`).join('')}
      <section><h2>Cardio</h2><p>${esc(g.cardio)}</p></section>
      <section><h2>Schedule</h2>
        <form data-act="schedule" class="sched">
          <div class="small muted">Gym days</div><div class="days">${dayBoxes('lift', g.lift_days)}</div>
          <div class="grid2"><label>Weekdays<input type="time" name="time" value="${esc(g.time)}"></label><label>Weekends<input type="time" name="wkend" value="${esc(g.times?.SA || g.time)}"></label></div>
          <div class="grid2"><label>Where<input name="place" value="${esc(g.place || '')}" list="placelist2"><datalist id="placelist2">${places().map((p) => `<option value="${esc(p.name)}">`).join('')}</datalist></label></div>
          <button class="btn wide">Save schedule</button>
        </form>
      </section>`;
  }

  const logs = ofKind('lift').sort(sortDate).reverse().slice(0, 40);
  return `${tabs}${section('History', logs.length ? `<div class="list">${logs.map((l) => `<div class="row" data-id="${l.id}"><div class="main" data-act="editLift"><div class="t">${l.data.session === 'cardio' ? 'Cardio' : esc(sesName(l.data.session))} <span class="muted">${esc(fmtDate(l.date))}</span></div><div class="s">${Object.entries(l.data.sets || {}).filter(([, v]) => v).map(([k, v]) => `${esc(k)}: ${esc(v)}`).join(' · ')}${l.data.notes ? ' — ' + esc(l.data.notes) : ''}</div></div><button class="x" data-act="del" aria-label="Delete">×</button></div>`).join('')}</div>` : empty('No workouts logged yet. Your first one is the hardest.'))}`;
}

// ----- food -----
const norm = (s) => s.toLowerCase().replace(/\(.*?\)/g, '').replace(/[^a-z ]/g, ' ').replace(/\s+/g, ' ').trim();
function have(ing) {
  const n = norm(ing.replace(/\?$/, ''));
  return ofKind('pantry').some((p) => {
    if (p.status !== 'in') return false;
    const q = norm(p.title);
    return q.includes(n) || n.includes(q);
  });
}
function mealStatus(m) {
  const ings = m.data.ingredients || [];
  const req = ings.filter((i) => !i.trim().endsWith('?'));
  const missing = req.filter((i) => !have(i));
  return { ings, missing };
}

function viewFood() {
  S.sub ||= 'cook';
  const tabs = subtabs([['cook', 'Can make'], ['have', 'On hand'], ['buy', 'Shopping'], ['meals', 'Meals']]);
  const t = today();
  if (S.sub === 'cook') {
    const cz = S.cuisine || 'all';
    const meals = ofKind('meal').filter((m) => cz === 'all' || m.data.cuisine === cz).map((m) => ({ m, ...mealStatus(m) })).sort((a, b) => a.missing.length - b.missing.length);
    const czChips = `<div class="cats">${['all', 'indian', 'mexican', 'italian', 'american', 'asian'].filter((c) => c === 'all' || ofKind('meal').some((m) => m.data.cuisine === c)).map((c) => `<button class="${cz === c ? 'on' : ''}" data-act="setCuisine" data-c="${c}">${c === 'all' ? 'All' : cap(c)}</button>`).join('')}</div>`;
    const picks = weeklyPicks();
    const learn = picks.length ? `<section><h2>Learn this week</h2><div class="learn">${picks.map((m) => `<div class="lcard" data-id="${m.id}" data-act="recipe"><b>${esc(m.title)}</b><span>${[m.data.minutes && m.data.minutes + ' min', m.data.protein && m.data.protein + 'g protein'].filter(Boolean).join(' · ')}</span>${m.data.cooked ? '<span class="lok">learned</span>' : ''}</div>`).join('')}</div></section>` : '';
    return `${tabs}${learn}${czChips}${meals.length ? `<div class="list">${meals.map(({ m, ings, missing }) => `
      <div class="row meal" data-id="${m.id}"><div class="main" data-act="recipe">
        <div class="t">${esc(m.title)} ${missing.length ? `<span class="chip">${missing.length} missing</span>` : '<span class="chip ok">ready</span>'}</div>
        <div class="s">${ings.map((i) => `<span class="${have(i) ? 'have' : i.endsWith('?') ? 'opt' : 'miss'}">${esc(i.replace(/\?$/, ''))}</span>`).join(', ')}</div>
        <div class="s">${[m.data.minutes && m.data.minutes + ' min', m.data.kcal && '~' + m.data.kcal + ' kcal', m.data.protein && '~' + m.data.protein + 'g protein'].filter(Boolean).join(' · ')}</div>
      </div>${missing.length ? `<button class="btn sm" data-act="buyMissing">+ cart</button>` : ''}</div>`).join('')}</div>` : empty('No meals yet.')}`;
  }
  if (S.sub === 'have') {
    const p = ofKind('pantry').sort(sortDate);
    const inn = p.filter((i) => i.status === 'in');
    const rows = inn.map((i) => {
      const n = i.date ? daysBetween(t, i.date) : null;
      const left = n == null ? '' : n < 0 ? `<span class="chip late">expired</span>` : n <= 2 ? `<span class="chip soon">${n === 0 ? 'today' : n + 'd left'}</span>` : `<span class="chip">${n > 60 ? 'months' : n + 'd left'}</span>`;
      return `<div class="row" data-id="${i.id}"><div class="main" data-act="edit"><div class="t">${esc(i.title)} ${left}</div><div class="s">${subline(i)}</div></div><button class="btn sm ghost" data-act="usedUp">used up</button></div>`;
    }).join('');
    const out = p.filter((i) => i.status === 'out');
    return `${tabs}${inn.length ? `<div class="list">${rows}</div>` : empty('Nothing tracked yet.')}
      ${out.length ? section('Used up', `<div class="list">${out.map((i) => `<div class="row done" data-id="${i.id}"><div class="main"><div class="t">${esc(i.title)}</div></div><button class="btn sm" data-act="rebuy">rebuy</button><button class="x" data-act="del">×</button></div>`).join('')}</div>`) : ''}`;
  }
  if (S.sub === 'buy') {
    const all = ofKind('shop').filter((i) => i.status !== 'bought');
    const need = all.filter((i) => (i.data.priority || 'now') !== 'later');
    const later = all.filter((i) => i.data.priority === 'later');
    const stores = [...new Set([...places().filter((p) => p.store).map((p) => p.name), ...need.map((i) => i.data.store || '')])];
    const byStore = stores.map((st) => [st, need.filter((i) => (i.data.store || '') === st).sort((x, y) => ['now', 'soon', 'later'].indexOf(x.data.priority || 'now') - ['now', 'soon', 'later'].indexOf(y.data.priority || 'now'))]).filter(([, its]) => its.length);
    return `${tabs}${byStore.length ? byStore.map(([st, its]) => section(st ? esc(st) + (placeOf(st)?.travel ? ` <span class="muted">· ${placeOf(st).travel} min</span>` : '') : 'Any store', list(its))).join('') : empty('List is empty.')}${later.length ? `<details class="later"><summary>Later · ${later.length}</summary>${list(later)}</details>` : ''}`;
  }
  return `${tabs}${list(ofKind('meal').sort((a, b) => a.title.localeCompare(b.title))) || empty('No meals.')}`;
}

// Two untried recipes per week, stable for the week, Indian ones first.
function weeklyPicks() {
  const ws = weekStart(today());
  const stored = S.settings.weekly_meals;
  if (stored?.week === ws) return stored.ids.map(byId).filter(Boolean);
  const untried = ofKind('meal').filter((m) => !m.data.cooked && m.data.learn !== false);
  const favs = ['indian', 'mexican', 'italian'];
  const wk = Math.floor(new Date(ws + 'T12:00:00').getTime() / (7 * 864e5));
  const order = [favs[wk % 3], favs[(wk + 1) % 3], favs[(wk + 2) % 3]];
  const ids = [];
  for (const c of order) { const m = untried.find((x) => x.data.cuisine === c && !ids.includes(x.id)); if (m && ids.length < 2) ids.push(m.id); }
  for (const m of untried) if (ids.length < 2 && !ids.includes(m.id)) ids.push(m.id);
  if (ids.length) saveSetting('weekly_meals', { week: ws, ids }).catch(() => {});
  return ids.map(byId);
}

// ----- jobs -----
function weekCount(kind, field) {
  const ws = weekStart(today());
  return ofKind(kind).filter((i) => i.data[field] && i.data[field] >= ws).length;
}
function viewJobs() {
  S.sub ||= 'pipeline';
  const tabs = subtabs([['pipeline', 'Pipeline'], ['events', 'OAs'], ['startups', 'Startups'], ['people', 'People'], ['playbook', 'Playbook']]);
  const tg = { ...DEFAULT_TARGETS, ...(S.settings.targets || {}) };
  const pace = `<div class="stats"><div><b>${weekCount('app', 'applied')}/${tg.apps}</b><span>applied this week</span></div><div><b>${weekCount('person', 'messaged_on')}/${tg.people}</b><span>people reached</span></div><div><b>${weekCount('startup', 'sent_on')}/${tg.startups}</b><span>startup emails</span></div></div>`;

  if (S.sub === 'pipeline') {
    const apps = ofKind('app');
    const f = S.filter || 'active';
    const statuses = KINDS.app.statuses;
    const counts = Object.fromEntries(statuses.map((s) => [s, apps.filter((a) => a.status === s).length]));
    const shown = apps.filter((a) => (f === 'active' ? !DONE.has(a.status) : a.status === f)).sort((a, b) => statuses.indexOf(b.status) - statuses.indexOf(a.status) || sortDate(a, b));
    const chips = [['active', 'active', apps.filter((a) => !DONE.has(a.status)).length], ...statuses.map((s) => [s, s, counts[s]])].filter(([, , c]) => c).map(([k, l, c]) => `<a href="#" data-act="filter" data-f="${k}" class="fchip ${f === k ? 'on' : ''}">${l} ${c}</a>`).join('');
    return `${tabs}${pace}<div class="fchips">${chips}</div>${list(shown) || empty('Nothing here.')}`;
  }
  if (S.sub === 'events') {
    const ev = ofKind('jobevent').sort(sortDate);
    return `${tabs}${section('Upcoming', list(ev.filter((e) => e.status !== 'done')) || empty('None scheduled.'))}${section('Done', list(ev.filter((e) => e.status === 'done').reverse()))}`;
  }
  if (S.sub === 'startups') {
    const st = ofKind('startup').sort(sortDate);
    return `${tabs}${pace}${list(st.filter((s) => !DONE.has(s.status))) || empty('None yet.')}${section('Closed', list(st.filter((s) => DONE.has(s.status))))}`;
  }
  if (S.sub === 'people') {
    const ps = ofKind('person').sort(sortDate);
    return `${tabs}${pace}${list(ps.filter((s) => s.status !== 'thanked')) || empty('None yet.')}${section('Talked to', list(ps.filter((s) => s.status === 'thanked')))}`;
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

// ----- school -----
function viewSchool() {
  S.sub ||= 'due';
  const tabs = subtabs([['due', 'Due'], ['classes', 'Classes'], ['projects', 'Projects & OSS']]);
  if (S.sub === 'due') {
    const a = ofKind('assignment').sort(sortDate);
    return `${tabs}${list(a.filter((x) => x.status !== 'done')) || empty('Nothing due.')}${section('Done', list(a.filter((x) => x.status === 'done').reverse().slice(0, 20)))}`;
  }
  if (S.sub === 'classes') {
    const cs = ofKind('class');
    return `${tabs}<div class="list">${cs.map((c) => {
      const open = ofKind('assignment').filter((a) => a.data.class === c.title && a.status !== 'done').sort(sortDate);
      return `<div class="row" data-id="${c.id}"><div class="main" data-act="edit"><div class="t">${esc(c.title)}</div><div class="s">${open.length ? `${open.length} open · next ${esc(open[0].title)} ${dateChip(open[0])}` : 'nothing open'}</div></div><select class="pill" data-act="status">${KINDS.class.statuses.map((s) => `<option ${s === c.status ? 'selected' : ''}>${s}</option>`).join('')}</select></div>`;
    }).join('')}</div>`;
  }
  const ps = ofKind('project').sort(sortDate);
  return `${tabs}${list(ps.filter((p) => !DONE.has(p.status)))}${section('Merged / paused', list(ps.filter((p) => DONE.has(p.status))))}`;
}

// ----- social -----
const hangoutsSince = (from) => ofKind('friend').reduce((n, f) => n + (f.data.log || []).filter((l) => l.t === 'hangout' && l.d >= from).length, 0);
function viewSocial() {
  const t = today();
  const goal = { ...DEFAULT_TARGETS, ...(S.settings.targets || {}) }.hangouts;
  const fs = ofKind('friend').sort(sortDate);
  const due = fs.filter((f) => f.date && f.date <= t);
  const rest = fs.filter((f) => !f.date || f.date > t);
  const log = fs.flatMap((f) => (f.data.log || []).map((l) => ({ ...l, who: f.title }))).sort((a, b) => b.d.localeCompare(a.d)).slice(0, 12);
  const frow = (f) => `<div class="row" data-id="${f.id}"><div class="main" data-act="edit"><div class="t">${esc(f.title)}</div><div class="s">${subline(f)}${f.date ? ' · ' + dateChip(f) : ''}</div>${f.data.notes ? `<div class="note">${esc(f.data.notes.split('\n')[0].slice(0, 100))}</div>` : ''}</div><div class="fbtns"><button class="btn sm ghost" data-act="checkin" data-type="text">Texted</button><button class="btn sm" data-act="checkin" data-type="hangout">Hung out</button></div></div>`;
  return `<div class="stats"><div><b>${hangoutsSince(weekStart(t))}/${goal}</b><span>hangouts this week</span></div><div><b>${due.length}</b><span>to check in</span></div><div><b>${fs.length}</b><span>friends</span></div></div>
    ${section('Check in', due.length ? `<div class="list">${due.map(frow).join('')}</div>` : '')}
    ${section('Friends', rest.length ? `<div class="list">${rest.map(frow).join('')}</div>` : (fs.length ? '' : empty('Add the people you want to keep up with.')))}
    ${section('Recent', log.length ? `<div class="list">${log.map((l) => `<div class="row"><div class="main"><div class="t">${l.t === 'hangout' ? 'Hung out with' : 'Talked to'} ${esc(l.who)}</div><div class="s">${esc(fmtDate(l.d))}</div></div></div>`).join('')}</div>` : '')}
    <section><h2>Weekly goal</h2><form data-act="targets" class="inline"><input type="number" name="hangouts" value="${goal}" inputmode="numeric"><button class="btn">Save</button></form></section>`;
}

// ----- moving things -----
async function setGymOverride(ymd, val) {
  const g = { ...(S.settings.gym || {}) };
  const ov = { ...(g.overrides || {}) };
  if (val === null) delete ov[ymd]; else ov[ymd] = val;
  // forget overrides older than two weeks
  for (const k of Object.keys(ov)) if (k < addDays(today(), -14)) delete ov[k];
  await saveSetting('gym', { ...g, overrides: ov });
}
async function moveTo(payload, ymd) {
  const [type, id, sid] = payload.split(':');
  if (type === 'gym') {
    if (id === ymd) return;
    const from = gymOn(id);
    if (!from) return;
    await setGymOverride(id, { skip: true });
    await setGymOverride(ymd, { time: from.time, place: from.place });
    toast(`Gym moved to ${fmtDate(ymd)}`);
  } else if (type === 'sess') {
    const it = byId(id);
    await patch(id, { data: { sessions: it.data.sessions.map((x) => (x.id === sid ? { ...x, start: ymd + x.start.slice(10) } : x)) } });
    toast(`Session moved to ${fmtDate(ymd)}`);
  } else {
    const it = byId(id);
    if (!it) return;
    const nd = ymd + (it.date && it.date.length > 10 ? it.date.slice(10) : '');
    const saved = await patch(id, { date: nd });
    if (KINDS[it.kind].prep) for (const t of linkedTasks(id)) if (!DONE.has(t.status)) await patch(t.id, { date: prepDay(saved) });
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
  let timer = touch ? setTimeout(() => begin(e.clientX, e.clientY), 380) : null;
  const move = (ev) => {
    const dist = Math.hypot(ev.clientX - x0, ev.clientY - y0);
    if (!drag) {
      if (touch && dist > 8) end();
      else if (!touch && dist > 6) begin(ev.clientX, ev.clientY);
      return;
    }
    drag.ghost.style.transform = `translate(${ev.clientX - drag.dx}px, ${ev.clientY - drag.dy}px)`;
    const over = document.elementFromPoint(ev.clientX, ev.clientY)?.closest('.wd[data-d]');
    document.querySelectorAll('.wd.drop').forEach((w) => w !== over && w.classList.remove('drop'));
    if (over) over.classList.add('drop');
    drag.over = over?.dataset.d || null;
    if (ev.clientY < 90) window.scrollBy(0, -14); else if (ev.clientY > innerHeight - 90) window.scrollBy(0, 14);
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
    if (drag) { drag.ghost.remove(); drag.src.classList.remove('drag-src'); document.body.classList.remove('dragging'); document.querySelectorAll('.wd.drop').forEach((w) => w.classList.remove('drop')); }
    drag = null;
  }
  document.addEventListener('pointermove', move);
  document.addEventListener('pointerup', up);
  document.addEventListener('pointercancel', up);
});
document.addEventListener('touchmove', (e) => { if (drag) e.preventDefault(); }, { passive: false });
document.addEventListener('click', (e) => { if (suppressClick) { e.stopPropagation(); e.preventDefault(); } }, true);
document.addEventListener('contextmenu', (e) => { if (e.target.closest('[data-drag]') && e.pointerType !== 'mouse') e.preventDefault(); });

// ----- places -----
const DAY_ORDER = ['MO', 'TU', 'WE', 'TH', 'FR', 'SA', 'SU'];
function viewPlaces() {
  const ps = places();
  const t = localIso(new Date());
  const sel = ps[S.mapPlace ?? ps.findIndex((p) => p.lat)] || ps.find((p) => p.lat);
  const map = sel?.lat ? `<div class="map"><iframe title="Map" loading="lazy" src="https://www.openstreetmap.org/export/embed.html?bbox=${sel.lon - 0.012},${sel.lat - 0.007},${sel.lon + 0.012},${sel.lat + 0.007}&layer=mapnik&marker=${sel.lat},${sel.lon}"></iframe><span class="map-l">${esc(sel.name)}</span></div>` : '';
  return `${map}<div class="list">${ps.map((p, i) => {
    const o = openAt(p.name, t);
    const todayH = p.hours ? hoursText(p.hours[DOWS[new Date().getDay()]]) : null;
    return `<div class="row place" data-pi="${i}"><div class="main" data-act="mapPlace" data-pi="${i}"><div class="t">${esc(p.name)} ${o === true ? '<span class="chip ok">open</span>' : o === false ? '<span class="chip late">closed</span>' : ''}</div><div class="s">${[p.travel ? `${p.travel} min ${p.mode || ''}`.trim() + (p.mode === 'bus' && p.walk ? ` (${p.walk} walk)` : '') : null, todayH && `today ${todayH}`, p.store && 'store'].filter(Boolean).join(' · ')}</div></div>
      ${p.name !== 'Home' ? `<a class="btn sm" href="${mapsUrl(p)}" target="_blank" rel="noopener">Directions</a>` : ''}<button class="btn sm ghost" data-act="editPlace">Edit</button></div>`;
  }).join('')}</div>
  <button class="btn ghost wide" data-act="editPlace">+ Add place</button>`;
}
function openPlace(i) {
  const p = i != null ? places()[i] : { name: '', hours: null };
  const h = p.hours || {};
  sheetForm.innerHTML = `
    <div class="sheet-h"><b>${i != null ? esc(p.name) : 'New place'}</b><button value="cancel" class="x" aria-label="Close">×</button></div>
    <input type="hidden" id="pl-i" value="${i ?? ''}">
    <label>Name<input id="pl-name" value="${esc(p.name)}"></label>
    <label>Address<input id="pl-addr" value="${esc(p.address || '')}"></label>
    <div class="grid2"><label>Walk (min)<input id="pl-walk" type="number" inputmode="numeric" value="${esc(p.walk ?? (p.mode === 'walk' ? p.travel ?? '' : ''))}"></label>
    <label>Bus (min)<input id="pl-bus" type="number" inputmode="numeric" value="${esc(p.bus ?? (p.mode === 'bus' ? p.travel ?? '' : ''))}"></label></div>
    <label class="pl-store"><input id="pl-store" type="checkbox" ${p.store ? 'checked' : ''}>Grocery store</label>
    <h3>Hours</h3>
    <div class="hours">${DAY_ORDER.map((d) => `<label>${d[0] + d[1].toLowerCase()}<input data-day="${d}" placeholder="7-23 or closed" value="${h[d] ? h[d].join('-') : h[d] === false ? 'closed' : ''}"></label>`).join('')}</div>
    <div class="sheet-f">${i != null ? `<button type="button" class="btn ghost danger" data-act="delPlace" data-i="${i}">Remove</button>` : '<span></span>'}<button type="button" class="btn" data-act="savePlace">Save</button></div>`;
  showSheet();
}
async function savePlace() {
  const i = $('#pl-i').value;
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
  const ps = [...places()];
  const old = i !== '' ? ps[Number(i)] : {};
  const addr = $('#pl-addr').value.trim();
  const walk = Number($('#pl-walk').value) || null, bus = Number($('#pl-bus').value) || null;
  // Walk when it's 20 min or less, otherwise bus (if we know the bus time).
  const [travel, mode] = walk && (walk <= 20 || !bus) ? [walk, 'walk'] : bus ? [bus, 'bus'] : [null, null];
  const np = { ...old, name, address: addr || null, walk, bus, travel, mode, store: $('#pl-store').checked, hours: any ? hours : null };
  if (addr && addr !== old.address) {
    try {
      const r = await (await fetch(`https://nominatim.openstreetmap.org/search?format=json&limit=1&q=${encodeURIComponent(addr)}`)).json();
      if (r[0]) { np.lat = Number(r[0].lat); np.lon = Number(r[0].lon); }
    } catch {}
  }
  if (i !== '') ps[Number(i)] = np; else ps.push(np);
  await saveSetting('places', ps);
  sheet.close();
  render();
}

// ----- goals -----
function goalProgress(g) {
  const tgt = Number(g.data.target) || 0;
  const ws = weekStart(today());
  let cur = Number(g.data.progress) || 0, unit = '';
  switch (g.data.metric) {
    case 'weight lost (lb)': {
      const start = Number(S.settings.profile?.weight) || Number(weighs()[0]?.data.lbs) || 0;
      const now = latestWeight() || start;
      cur = start ? Math.max(0, Math.round((start - now) * 10) / 10) : 0; unit = ' lb'; break;
    }
    case 'gym days / week': cur = new Set(ofKind('lift').filter((l) => l.date >= ws).map((l) => l.date)).size; unit = ' this week'; break;
    case 'hangouts / week': cur = hangoutsSince(ws); unit = ' this week'; break;
    case 'applications': cur = ofKind('app').filter((a) => a.status && a.status !== 'wishlist').length; break;
    case 'new recipes / week': cur = ofKind('meal').filter((m) => m.data.last_cooked >= ws && m.data.cooked === 1).length; unit = ' this week'; break;
  }
  const pct = tgt ? Math.min(100, Math.round((cur / tgt) * 100)) : g.status === 'done' ? 100 : 0;
  return { cur, tgt, pct, unit };
}
function goalCard(g) {
  const p = goalProgress(g);
  const left = g.date ? daysBetween(today(), g.date) : null;
  return `<div class="goal ${g.status === 'done' ? 'done' : ''}" data-id="${g.id}" data-act="edit">
    <div class="goal-h"><b>${esc(g.title)}</b>${left != null ? `<span class="chip ${left < 0 ? 'late' : left <= 14 ? 'soon' : ''}">${left < 0 ? 'past due' : left === 0 ? 'today' : left + 'd left'}</span>` : ''}</div>
    <div class="gbar"><span style="width:${p.pct}%"></span></div>
    <div class="goal-s">${p.tgt ? `${p.cur} / ${p.tgt}${p.unit}` : g.status === 'done' ? 'done' : 'in progress'}${g.data.metric === 'manual' && p.tgt ? ` <button class="linkish" data-act="goalBump">+1</button>` : ''}</div>
  </div>`;
}
function viewGoals() {
  const gs = ofKind('goal');
  const active = gs.filter((g) => g.status !== 'done').sort(sortDate);
  const done = gs.filter((g) => g.status === 'done');
  return `${active.length ? `<div class="goals">${active.map(goalCard).join('')}</div>` : empty('No goals yet.')}
    ${section('Done', done.length ? `<div class="goals">${done.map(goalCard).join('')}</div>` : '')}
    <button class="btn ghost wide" data-act="newGoal">+ New goal</button>`;
}

// ---------- edit sheet ----------
const sheet = $('#sheet');
const sheetForm = $('#sheet-form');
const UNITS = ['', 'count', 'lb', 'oz', 'g', 'kg', 'pack', 'bag', 'can', 'jar', 'bottle', 'box', 'dozen', 'cup', 'tbsp', 'tsp', 'gal', 'L'];
function fieldHtml([key, label, type = 'text', opts], val) {
  const v = val ?? '';
  if (type === 'textarea') return `<label>${label}<textarea name="${key}" rows="3">${esc(v)}</textarea></label>`;
  if (type === 'select') return `<label>${label}<select name="${key}"><option value=""></option>${opts.map((o) => `<option ${o === v ? 'selected' : ''}>${o}</option>`).join('')}</select></label>`;
  if (type === 'class') return `<label>${label}<select name="${key}"><option value=""></option>${ofKind('class').map((c) => `<option ${c.title === v ? 'selected' : ''}>${esc(c.title)}</option>`).join('')}</select></label>`;
  if (type === 'loc') return `<label>${label}<input name="${key}" value="${esc(v)}" list="placelist"><datalist id="placelist">${places().map((p) => `<option value="${esc(p.name)}">`).join('')}</datalist></label>`;
  if (type === 'place') return `<label>${label}<select name="${key}"><option value=""></option>${places().map((p) => `<option ${p.name === v ? 'selected' : ''}>${esc(p.name)}</option>`).join('')}</select></label>`;
  if (type === 'qty') {
    const m = String(v).match(/^\s*([\d.\/½¼¾–-]+)\s*(.*)$/);
    const amt = m ? m[1] : '', unit = m ? m[2].trim() : String(v).trim();
    const known = UNITS.includes(unit);
    return `<div class="grid2 qty"><label>${label}<input name="${key}__n" value="${esc(amt || (!known ? unit : ''))}" inputmode="decimal" placeholder="2"></label><label>Unit<select name="${key}__u">${UNITS.map((u) => `<option ${u === unit || (!unit && u === '') ? 'selected' : ''} value="${u}">${u || '—'}</option>`).join('')}</select></label></div>`;
  }
  if (type === 'list') return `<label>${label}<textarea name="${key}" rows="2">${esc(Array.isArray(v) ? v.join(', ') : v)}</textarea></label>`;
  return `<label>${label}<input name="${key}" type="${type === 'url' ? 'url' : type}" value="${esc(v)}" ${type === 'number' ? 'inputmode="decimal" step="any"' : ''}></label>`;
}
function showSheet() {
  if (!sheet.open) sheet.showModal();
}
function sessEditRow(s) {
  const mins = [30, 45, 60, 90, 120, 180];
  return `<div class="sessrow" data-sid="${esc(s.id)}" data-done="${s.done ? 1 : ''}">
    <input type="date" value="${esc(s.start.slice(0, 10))}" aria-label="Session date">
    <input type="time" value="${esc(s.start.slice(11, 16))}" aria-label="Session start">
    <select aria-label="Length">${mins.map((n) => `<option value="${n}" ${n === Number(s.minutes || 60) ? 'selected' : ''}>${n < 60 ? n + 'm' : n / 60 + 'h'}</option>`).join('')}</select>
    <button type="button" class="x" data-act="sessDel" aria-label="Remove session">×</button>
  </div>`;
}
function openSheet(kind, it = null, preset = {}) {
  const k = KINDS[kind];
  const d = it?.data || preset.data || {};
  const date = it?.date || preset.date || '';
  S.sheetExtra = it ? null : preset.data || null;
  const prim = new Set(k.primary || []);
  const fields = k.fields.filter((f) => f[0] !== 'notes');
  const notesField = k.fields.find((f) => f[0] === 'notes');
  const primaryHtml = fields.filter((f) => prim.has(f[0])).map((f) => fieldHtml(f, d[f[0]])).join('');
  const moreFields = fields.filter((f) => !prim.has(f[0]));
  const remind = k.date && !k.noRemind && kind !== 'shop'
    ? `<label>Remind me<select name="_remind">${REMIND.map(([v, l]) => `<option value="${v}" ${String(d.remind ?? '') === v ? 'selected' : ''}>${l}</option>`).join('')}</select></label>` : '';
  const linked = it ? linkedTasks(it.id) : [];
  const attachable = ofKind('task').filter((t) => !t.data.before && !DONE.has(t.status) && t.id !== it?.id);
  const prep = k.prep ? `<div class="block">
      <div class="block-h"><b>${icon('bag', 16)} Before you go</b></div>
      <div class="ltasks">${linked.map((t) => `<div class="ltask ${DONE.has(t.status) ? 'done' : ''}" data-tid="${t.id}"><button type="button" class="check ${DONE.has(t.status) ? 'on' : ''}" data-act="ltToggle" aria-label="Done">${DONE.has(t.status) ? CHECK : ''}</button><span>${esc(t.title)}</span><button type="button" class="x" data-act="ltDel" aria-label="Remove">×</button></div>`).join('')}</div>
      <textarea name="_prep" rows="2" placeholder="Add tasks, one per line (e.g. buy gift for Sam)">${esc((d.prep || []).map((p) => p.t).join('\n'))}</textarea>
      ${attachable.length ? `<label>Or attach a task you already have<select name="_attach"><option value=""></option>${attachable.map((t) => `<option value="${t.id}">${esc(t.title)}</option>`).join('')}</select></label>` : ''}
      <label>Remind me<select name="_prep_lead">${PREP_LEAD.map(([v, l]) => `<option value="${v}" ${(d.prep_lead || 'night') === v ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
    </div>` : '';
  const sess = k.sessions ? `<div class="block">
      <div class="block-h"><b>${icon('clock', 16)} Work sessions</b><button type="button" class="linkish" data-act="sessAdd">+ Add session</button></div>
      <div id="sessions">${(d.sessions || []).map(sessEditRow).join('')}</div>
    </div>` : '';
  sheetForm.innerHTML = `
    <div class="sheet-h"><b>${it ? esc(k.label) : 'New ' + esc(k.label.toLowerCase())}</b><button value="cancel" class="x" formnovalidate aria-label="Close">×</button></div>
    <input type="hidden" name="_id" value="${it?.id || ''}">
    <input type="hidden" name="_k" value="${kind}">
    <input name="_title" class="big-title" value="${esc(it?.title || preset.title || '')}" placeholder="${esc(k.title)}" required aria-label="${esc(k.title)}">
    ${k.date ? `<div class="grid2"><label>${k.date}<input type="date" name="_date" value="${date.slice(0, 10)}"></label>${kind === 'pantry' ? `<label>Shelf-life preset<select data-act="shelf"><option value="">pick…</option>${SHELF.map(([l, n], i) => `<option value="${i}">${esc(l)} · ${n}d</option>`).join('')}</select></label>` : k.dateOnly ? '<span></span>' : `<label>Time <span class="muted">(optional)</span><input type="time" name="_time" value="${date.slice(11, 16)}"></label>`}</div>` : ''}
    ${k.date ? `<div class="qd">${[['today', 'Today'], ['tomorrow', 'Tomorrow'], ['+1', '+1 day'], ['+7', '+1 week'], ['clear', 'No date']].map(([v, l]) => `<button type="button" class="qchip" data-act="qd" data-v="${v}">${l}</button>`).join('')}${k.dateOnly ? '' : [['-30', '−30m'], ['+30', '+30m'], ['+60', '+1h']].map(([v, l]) => `<button type="button" class="qchip" data-act="qt" data-v="${v}">${l}</button>`).join('')}</div>` : ''}
    ${k.statuses && !(k.check && !it) ? `<label>Status<select name="_status">${k.statuses.map((s) => `<option ${s === (it?.status || preset.status) ? 'selected' : ''}>${s}</option>`).join('')}</select></label>` : k.statuses ? `<input type="hidden" name="_status" value="${esc(preset.status || k.statuses[0])}">` : ''}
    ${primaryHtml}
    ${(() => { const pl = placeOf(d.location); if (!pl || pl.name === 'Home') return ''; const o = date.length > 10 ? openAt(pl.name, date) : null; return `<div class="placeline">${o === false ? '<span class="chip late">closed then</span>' : o ? '<span class="chip ok">open then</span>' : ''}<a class="btn sm ghost" href="${mapsUrl(pl)}" target="_blank" rel="noopener">Directions to ${esc(pl.name)}</a></div>`; })()}
    ${prep}
    ${sess}
    ${notesField ? fieldHtml(['notes', 'Notes', 'textarea'], d.notes) : ''}
    ${moreFields.length || remind ? `<details class="more"><summary>More details</summary>${moreFields.map((f) => fieldHtml(f, d[f[0]])).join('')}${remind}</details>` : ''}
    <div class="sheet-f">
      ${it ? '<button value="delete" class="btn ghost danger" formnovalidate>Delete</button>' : '<span></span>'}
      <button value="save" class="btn">Save</button>
    </div>`;
  showSheet();
  if (!it) setTimeout(() => sheetForm._title?.focus(), 60);
}
function openPicker(preset = {}) {
  S.pickPreset = preset;
  sheetForm.innerHTML = `
    <div class="sheet-h"><b>Add</b><button value="cancel" class="x" aria-label="Close">×</button></div>
    <div class="picker">${PICK.map(([k, e]) => `<button type="button" class="pick" data-act="pick" data-k="${k}"><span class="pe">${icon(e, 24)}</span><span>${esc(KINDS[k].label)}</span></button>`).join('')}</div>`;
  showSheet();
}
sheetForm.addEventListener('change', (e) => {
  if (e.target.dataset.act === 'shelf' && e.target.value !== '') {
    const [, n, w] = SHELF[Number(e.target.value)];
    sheetForm._date.value = addDays(today(), n);
    if (sheetForm.where) sheetForm.where.value = w;
  }
});
sheet.addEventListener('close', async () => {
  const action = sheet.returnValue;
  sheet.returnValue = '';
  if (action !== 'save' && action !== 'delete') return;
  const f = new FormData(sheetForm);
  const id = f.get('_id');
  const kind = f.get('_k');
  try {
    if (action === 'delete') {
      if (!confirm('Delete this?')) return;
      for (const t of linkedTasks(id)) await remove(t.id);
      await remove(id);
    } else {
      const k = KINDS[kind];
      const prev = id ? byId(id) : null;
      const data = id ? {} : { ...(S.sheetExtra || {}) };
      for (const [key, , type] of k.fields) {
        if (type === 'qty') {
          if (!f.has(key + '__n')) continue;
          const n = String(f.get(key + '__n') || '').trim(), u = f.get(key + '__u') || '';
          data[key] = n ? `${n}${u && u !== 'count' ? ' ' + u : ''}` : u && u !== 'count' ? u : null;
          continue;
        }
        let v = f.get(key);
        if (v === null) continue;
        if (type === 'list') v = String(v || '').split(',').map((s) => s.trim()).filter(Boolean);
        else if (type === 'number') v = v === '' ? null : Number(v);
        else v = v === '' ? null : v;
        data[key] = v;
      }
      if (f.has('_remind')) data.remind = f.get('_remind') || null;
      const newPrep = k.prep ? String(f.get('_prep') || '').split('\n').map((t) => t.trim()).filter(Boolean) : [];
      const attach = k.prep ? f.get('_attach') : null;
      if (k.prep) { data.prep_lead = f.get('_prep_lead') || 'night'; data.prep = null; }
      if (k.sessions) {
        data.sessions = [...sheetForm.querySelectorAll('.sessrow')].map((r) => {
          const [di, ti, sel] = r.querySelectorAll('input, select');
          return di.value ? { id: r.dataset.sid, start: `${di.value}T${ti.value || '15:00'}`, minutes: Number(sel.value), done: !!r.dataset.done } : null;
        }).filter(Boolean).sort((a, b) => a.start.localeCompare(b.start));
      }
      const date = f.get('_date') ? f.get('_date') + (f.get('_time') ? 'T' + f.get('_time') : '') : null;
      const body = { kind, title: f.get('_title'), date, data };
      if (k.statuses) body.status = f.get('_status') || k.statuses[0];
      let saved;
      if (prev) {
        if (prev.status !== body.status) body.data[`${body.status}_on`] = today();
        saved = await patch(id, body);
      } else {
        if (kind === 'pantry') body.data.added = today();
        if (kind === 'friend' && !body.date) body.date = addDays(today(), EVERY_DAYS[body.data.every] || 7);
        delete body.data.prep;
        saved = await create(body);
        toast(`Added ${KINDS[kind].label.toLowerCase()}`);
      }
      if (k.prep && saved.date) {
        const pd = prepDay(saved);
        for (const t of newPrep) await create({ kind: 'task', title: cap(t), status: 'todo', date: pd, data: { before: saved.id } });
        if (attach) await patch(attach, { data: { before: saved.id }, date: byId(attach).date || pd });
        for (const t of linkedTasks(saved.id)) if (!DONE.has(t.status) && t.date !== pd && !newPrep.includes(t.title)) await patch(t.id, { date: pd });
      }
    }
    render();
  } catch (e) { toast('Error: ' + e.message); }
});

function openRecipe(m) {
  const ings = (m.data.ingredients || []);
  sheetForm.innerHTML = `
    <div class="sheet-h"><b>${esc(m.title)}</b><button value="cancel" class="x">×</button></div>
    <p class="small muted">${[m.data.minutes && m.data.minutes + ' min', m.data.servings && m.data.servings + ' servings', m.data.kcal && '~' + m.data.kcal + ' kcal', m.data.protein && '~' + m.data.protein + 'g protein', m.data.cooked && `cooked ${m.data.cooked}×`].filter(Boolean).join(' · ')}</p>
    <h3>Ingredients</h3>
    <div class="ing-list">${ings.map((i, n) => { const nm = i.replace(/\?$/, ''); const h = have(i); return `<label class="ing ${h ? 'have' : ''}"><input type="checkbox" data-n="${n}" ${!h && !i.endsWith('?') ? 'checked' : ''}><span>${esc(nm)}${i.endsWith('?') ? ' <span class="muted">(optional)</span>' : ''}</span>${h ? '<span class="small">have</span>' : `<span class="small muted">${esc(storeFor(nm))}</span>`}</label>`; }).join('')}</div>
    <button type="button" class="btn wide" data-act="toCart" data-mid="${m.id}">Add checked to cart</button>
    <h3>Steps</h3><ol>${String(m.data.steps || '').split('\n').filter(Boolean).map((x) => `<li>${esc(x.replace(/^\d+[.)]\s*/, ''))}</li>`).join('')}</ol>
    ${m.data.notes ? `<p class="note">${esc(m.data.notes)}</p>` : ''}
    ${/^https?:\/\//.test(m.data.source_url || '') ? `<p class="small"><a href="${esc(m.data.source_url)}" target="_blank" rel="noopener">${esc(m.data.source_name || 'Original recipe')}</a></p>` : ''}
    <div class="sheet-f"><button value="cancel" class="btn ghost" data-edit="${m.id}">Edit</button><button type="button" class="btn" data-act="cooked" data-mid="${m.id}">Cooked it</button></div>`;
  showSheet();
}
const MEAT = /chicken|turkey|fish|salmon|shrimp|tilapia|lamb|goat|paneer|tofu/i;
const storeFor = (name) => (MEAT.test(name) ? 'H Mart' : 'Schnucks');

function openExercise(name) {
  const g = gym();
  const e = Object.values(g.sessions).flat().find((x) => x.name === name);
  if (!e) return;
  const notes = (S.settings.exnotes || {})[name] || '';
  const hist = ofKind('lift').filter((l) => l.data.sets?.[name]).sort(sortDate).reverse().slice(0, 8);
  sheetForm.innerHTML = `
    <div class="sheet-h"><b>${esc(e.name)}</b><button value="cancel" class="x">×</button></div>
    <p class="small muted">${esc(e.sets)}</p>
    <div class="video"><iframe src="https://www.youtube-nocookie.com/embed/${e.video}?rel=0&playsinline=1" title="${esc(e.name)} tutorial" allow="encrypted-media; picture-in-picture; fullscreen" allowfullscreen loading="lazy"></iframe></div>
    <p class="small"><a href="https://youtu.be/${e.video}" target="_blank" rel="noopener">Open in YouTube</a> <span class="muted">· video by ${esc(e.by)}</span></p>
    <p>${esc(e.cue)}</p>
    <label>Your notes (seat height, pin settings, what felt off)<textarea id="exnote" rows="3">${esc(notes)}</textarea></label>
    <button type="button" class="btn wide" data-act="saveExNote" data-name="${esc(name)}">Save note</button>
    ${hist.length ? `<h3>History</h3><div class="list">${hist.map((l) => `<div class="row"><div class="main"><div class="t">${esc(l.data.sets[name])}</div><div class="s">${esc(fmtDate(l.date))}</div></div></div>`).join('')}</div>` : ''}`;
  showSheet();
}

// ---------- settings ----------
function openSettings() {
  const cals = S.settings.calendars || [];
  const feed = S.settings.feed_url;
  sheetForm.innerHTML = `
    <div class="sheet-h"><b>Settings</b><button value="cancel" class="x">×</button></div>
    <h3>Notifications</h3>
    <p class="small muted" id="push-status">${pushStatus()}</p>
    <div class="row-btns"><button type="button" class="btn sm" data-act="pushOn">Turn on for this device</button><button type="button" class="btn sm ghost" data-act="pushTest">Send a test</button></div>
    <h3>Apple Calendar feed</h3>
    ${feed ? `<p class="small">Subscribe once and everything with a date shows up on your phone, with alerts:</p><pre class="feed">${esc(feed)}</pre><div class="row-btns"><button type="button" class="btn sm" data-act="copyFeed">Copy URL</button><a class="btn sm ghost" href="${esc(feed.replace(/^https:/, 'webcal:'))}">Subscribe on this device</a></div>
    <p class="small muted">iPhone: Settings → Apps → Calendar → Calendar Accounts → Add Account → Other → Add Subscribed Calendar. Mac: Calendar → File → New Calendar Subscription (untick "Remove alerts").</p>` : '<p class="small muted">Not set up yet.</p>'}
    <h3>Pull in Google / Outlook calendars</h3>
    <p class="small muted">Google: calendar settings → "Secret address in iCal format". Outlook: Settings → Calendar → Shared calendars → Publish a calendar → ICS link. Paste it below.</p>
    <div class="list">${cals.map((c, i) => `<div class="row"><span class="dot" style="background:${esc(c.color)}"></span><div class="main"><div class="t">${esc(c.name)}</div><div class="s">${esc(c.url.slice(0, 48))}…</div></div><button type="button" class="x" data-act="delCal" data-i="${i}">×</button></div>`).join('')}</div>
    <div class="grid2"><input id="cal-name" placeholder="Name (e.g. School)"><input id="cal-color" type="color" value="#4f7cff"></div>
    <input id="cal-url" placeholder="https://… .ics">
    <button type="button" class="btn wide" data-act="addCal">Add calendar</button>
    <h3>Places</h3>
    <a class="btn ghost wide" href="#/places" data-act="closeSheet">Open places &amp; map</a>
    <h3>Hidden calendar events</h3>
    ${(S.settings.hidden_events || []).length ? `<div class="list">${S.settings.hidden_events.map((h) => `<div class="row"><div class="main"><div class="t">${esc(h)}</div><div class="s">titles containing this are hidden</div></div><button type="button" class="btn sm ghost" data-act="unhide" data-h="${esc(h)}">Show</button></div>`).join('')}</div>` : '<p class="small muted">None. Tap any Google/Outlook event in Life to hide it.</p>'}
    <h3>Data</h3>
    <div class="row-btns"><button type="button" class="btn sm ghost" data-act="export">Export JSON backup</button><button type="button" class="btn sm ghost danger" data-act="logout">Sign out</button></div>`;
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
  const sub = (await reg.pushManager.getSubscription()) || (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: raw }));
  await api('push/subscribe', { method: 'POST', body: sub.toJSON() });
  const st = $('#push-status');
  if (st) st.textContent = pushStatus();
  toast('Notifications on');
}

// ---------- login ----------
function showLogin() {
  view.innerHTML = `<section class="login"><h2>Sign in</h2>
    <form data-act="login"><input name="token" type="password" placeholder="token" required autocomplete="current-password"><button class="btn wide">Continue</button></form></section>`;
}

// ---------- render & routing ----------
function greeting() {
  const h = new Date().getHours();
  return h < 5 ? 'Up late' : h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening';
}
function render() {
  let [, tab = '', sub] = location.hash.split('?')[0].split('/');
  if (tab === 'today' || !AREAS[tab]) tab = 'home';
  if (tab !== S.tab) { S.forceSession = null; S.filter = null; window.scrollTo(0, 0); }
  S.tab = tab;
  S.sub = sub || null;
  S.day ||= today();
  document.body.dataset.area = tab;
  const home = tab === 'home';
  $('#back').hidden = home;
  const dd = new Date(S.day + 'T12:00:00');
  $('#today-label').innerHTML = home || tab === 'calendar' ? `${dd.toLocaleDateString(undefined, { month: 'long', year: 'numeric' })}${S.day !== today() ? ` <button class="today-btn" data-act="pickDay" data-d="${today()}">Today</button>` : ''}` : '';
  $('#title').innerHTML = home ? `<button class="title-btn" data-act="pickDay" data-d="${today()}">${dd.toLocaleDateString(undefined, { weekday: 'long' })} <em>${dd.getDate()}</em></button>` : tab === 'calendar' ? 'Month' : `<span class="h-i">${icon(tab, 26)}</span>${AREAS[tab]}`;
  document.title = home ? 'Life' : `${AREAS[tab] || 'Month'} · Life`;
  $('#cal-btn').classList.toggle('on', tab === 'calendar');
  const qin = $('#qin');
  if (qin) qin.placeholder = `Add to ${S.day === today() ? 'today' : dd.toLocaleDateString(undefined, { weekday: 'long' })}…`;
  const fn = { home: viewHome, gym: viewGym, food: viewFood, jobs: viewJobs, school: viewSchool, social: viewSocial, goals: viewGoals, places: viewPlaces, calendar: viewCalendar }[tab];
  view.innerHTML = fn();
}
function fabKind() {
  const map = {
    home: 'task', gym: 'task', calendar: 'task',
    food: { cook: 'meal', meals: 'meal', have: 'pantry', buy: 'shop' },
    jobs: { pipeline: 'app', events: 'jobevent', startups: 'startup', people: 'person', playbook: 'person' },
    school: { due: 'assignment', classes: 'class', projects: 'project' },
  }[S.tab];
  return typeof map === 'string' ? map : map[S.sub] || Object.values(map)[0];
}

// ---------- events ----------
document.addEventListener('click', async (e) => {
  const el = e.target.closest('[data-act], [data-edit], [data-buy]');
  if (!el) return;
  if (el.dataset.edit) { e.preventDefault(); sheet.close(); openSheet('meal', byId(el.dataset.edit)); return; }
  if (el.dataset.buy) { e.preventDefault(); sheet.close(); await buyMissing(byId(el.dataset.buy)); return; }
  const act = el.dataset.act;
  const rowEl = el.closest('[data-id]');
  const it = rowEl && byId(rowEl.dataset.id);
  try {
    if (act === 'settings') { e.preventDefault(); openSettings(); }
    else if (act === 'fab') openPicker({ date: S.day });
    else if (act === 'pickDay') { e.preventDefault(); S.day = el.dataset.d; if (el.dataset.home || S.tab === 'calendar') location.hash = '#/'; render(); }
    else if (act === 'wknav') { S.day = Number(el.dataset.n) > 0 ? addDays(weekStart(S.day), 7) : addDays(weekStart(S.day), -1); render(); }
    else if (act === 'setView') { S.view = el.dataset.v; try { localStorage.setItem('life-view', S.view); } catch {} render(); }
    else if (act === 'setCat') { S.cat = el.dataset.c; render(); }
    else if (act === 'go') { e.preventDefault(); location.hash = el.dataset.href; }
    else if (act === 'month') { e.preventDefault(); S.calMonth = S.day.slice(0, 7); location.hash = S.tab === 'calendar' ? '#/' : '#/calendar'; }
    else if (act === 'picker') openPicker();
    else if (act === 'pick') openSheet(el.dataset.k, null, S.pickPreset || {});
    else if (act === 'qkind') { S.qKind = el.dataset.k || null; document.querySelectorAll('.qchip').forEach((c) => c.classList.toggle('on', (c.dataset.k ?? '-') === (S.qKind || ''))); renderQuickPreview(); $('#qin')?.focus(); }
    else if (act === 'sessAdd') {
      const rows = sheetForm.querySelectorAll('.sessrow');
      const lastDate = rows.length ? rows[rows.length - 1].querySelector('input').value : null;
      const start = lastDate ? `${addDays(lastDate, 1)}T${rows[rows.length - 1].querySelectorAll('input')[1].value || '15:00'}` : `${addDays(today(), 1)}T15:00`;
      $('#sessions').insertAdjacentHTML('beforeend', sessEditRow({ id: crypto.randomUUID().slice(0, 8), start, minutes: 60 }));
      $('#sess-empty')?.remove();
    }
    else if (act === 'sessDel') el.closest('.sessrow').remove();
    else if (act === 'sessToggle' && it) {
      const sid = el.closest('[data-sid]').dataset.sid;
      await patch(it.id, { data: { sessions: it.data.sessions.map((x) => (x.id === sid ? { ...x, done: !x.done } : x)) } });
      render();
    }
    else if (act === 'extEvent') { e.preventDefault(); openExtEvent(S.events[Number(el.closest('[data-ev]').dataset.ev)]); }
    else if (act === 'extPrep') {
      const x = S.extEv;
      openSheet('event', null, { title: x.title, date: x.allDay ? x.start.slice(0, 10) : x.start.slice(0, 16), data: { external: true, location: x.location || null } });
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
    else if (act === 'editPlace') openPlace(el.closest('[data-pi]') ? Number(el.closest('[data-pi]').dataset.pi) : null);
    else if (act === 'savePlace') await savePlace();
    else if (act === 'delPlace') {
      if (!confirm('Remove this place?')) return;
      const ps = [...places()];
      ps.splice(Number(el.dataset.i), 1);
      await saveSetting('places', ps);
      sheet.close();
      render();
    }
    else if (act === 'mapPlace') { e.preventDefault(); S.mapPlace = Number(el.dataset.pi); render(); }
    else if (act === 'editLift' && it) { S.day = it.date; location.hash = '#/gym/today'; }
    else if (act === 'editWeigh' && it) {
      const v = prompt(`Weight on ${fmtDate(it.date)} (lb)`, it.data.lbs);
      if (v === null) return;
      if (v.trim() === '') { if (confirm('Delete this weigh-in?')) await remove(it.id); }
      else await patch(it.id, { title: `${Number(v)} lb`, data: { lbs: Number(v) } });
      render();
    }
    else if (act === 'unhide') {
      await saveSetting('hidden_events', (S.settings.hidden_events || []).filter((h) => h !== el.dataset.h));
      S.evRange = null;
      openSettings();
      render();
    }
    else if (act === 'ltToggle') {
      const r = el.closest('.ltask'), t = byId(r.dataset.tid);
      const done = !DONE.has(t.status);
      await patch(t.id, { status: done ? 'done' : 'todo' });
      r.classList.toggle('done', done); el.classList.toggle('on', done); el.innerHTML = done ? CHECK : '';
    }
    else if (act === 'ltDel') { const r = el.closest('.ltask'); await remove(r.dataset.tid); r.remove(); }
    else if (act === 'pushOn') await enablePush();
    else if (act === 'pushTest') { const r = await api('push/test', { method: 'POST' }); toast(r.devices ? `Sent to ${r.devices} device${r.devices > 1 ? 's' : ''}` : 'No devices yet. Turn notifications on first.'); }
    else if (act === 'calnav') {
      const [y, m] = S.calMonth.split('-').map(Number);
      const d = new Date(y, m - 1 + Number(el.dataset.n), 1);
      S.calMonth = `${d.getFullYear()}-${pad(d.getMonth() + 1)}`;
      render();
    }
    else if (act === 'exercise') { e.preventDefault(); openExercise(el.dataset.name); }
    else if (act === 'saveExNote') {
      await saveSetting('exnotes', { ...(S.settings.exnotes || {}), [el.dataset.name]: $('#exnote').value.trim() });
      toast('Note saved');
      render();
    }
    else if (act === 'edit' && it) openSheet(it.kind, it);
    else if (act === 'recipe' && it) openRecipe(it);
    else if (act === 'toggle' && it) {
      const k = KINDS[it.kind];
      await setStatus(it, DONE.has(it.status) ? k.statuses[0] : k.statuses.at(-1) === 'bought' ? 'bought' : 'done');
      render();
    }
    else if (act === 'del' && it) { if (confirm('Delete?')) { await remove(it.id); render(); } }
    else if (act === 'usedUp' && it) { await patch(it.id, { status: 'out' }); render(); }
    else if (act === 'rebuy' && it) { await create({ kind: 'shop', title: it.title, status: 'need', data: { qty: it.data.qty, where: it.data.where, priority: 'now', shelf: it.data.added && it.date ? daysBetween(it.data.added, it.date) : null } }); await remove(it.id); toast('Added to shopping list'); render(); }
    else if (act === 'buyMissing' && it) await buyMissing(it);
    else if (act === 'toCart') {
      const m = byId(el.dataset.mid);
      const picked = [...sheetForm.querySelectorAll('.ing input:checked')].map((x) => m.data.ingredients[Number(x.dataset.n)]);
      if (!picked.length) return toast('Nothing checked');
      sheet.close();
      await buyMissing(m, picked);
    }
    else if (act === 'cooked') {
      const m = byId(el.dataset.mid);
      await patch(m.id, { data: { cooked: (m.data.cooked || 0) + 1, last_cooked: today() } });
      sheet.close();
      toast(m.data.cooked ? 'Logged' : `Learned: ${m.title}`);
      render();
    }
    else if (act === 'newGoal') openSheet('goal');
    else if (act === 'qd') {
      const di = sheetForm._date, v = el.dataset.v, base = di.value || today();
      di.value = v === 'today' ? today() : v === 'tomorrow' ? addDays(today(), 1) : v === 'clear' ? '' : addDays(base, Number(v));
      if (v === 'clear' && sheetForm._time) sheetForm._time.value = '';
    }
    else if (act === 'qt') {
      const ti = sheetForm._time, di = sheetForm._date;
      if (!di.value) di.value = S.day || today();
      const cur = ti.value || localIso(new Date()).slice(11, 16);
      const nt = addMinutes(`${di.value}T${cur}`, Number(el.dataset.v));
      di.value = nt.slice(0, 10); ti.value = nt.slice(11, 16);
    }
    else if (act === 'gymMove') {
      const t = $('#gm-time').value, pl = $('#gm-place').value;
      await setGymOverride(S.day, { time: t || gym().time, place: pl || null });
      toast('Saved for this day'); render();
    }
    else if (act === 'gymSkip') { await setGymOverride(S.day, { skip: true }); toast(`Skipped ${fmtDate(S.day)}`, { label: 'Undo', fn: async () => { await setGymOverride(S.day, null); render(); } }); render(); }
    else if (act === 'gymReset') { await setGymOverride(S.day, null); render(); }
    else if (act === 'goalBump' && it) { e.stopPropagation(); await patch(it.id, { data: { progress: (Number(it.data.progress) || 0) + 1 } }); render(); }
    else if (act === 'setCuisine') { S.cuisine = el.dataset.c; render(); }
    else if (act === 'checkin' && it) {
      const every = EVERY_DAYS[it.data.every] || 7;
      await patch(it.id, { date: addDays(today(), every), data: { last: today(), log: [...(it.data.log || []), { d: today(), t: el.dataset.type }].slice(-60) } });
      toast(el.dataset.type === 'hangout' ? `Logged time with ${it.title}` : `Checked in with ${it.title}`);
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
    else if (act === 'delCal') {
      const c = [...(S.settings.calendars || [])];
      c.splice(Number(el.dataset.i), 1);
      await saveSetting('calendars', c);
      await fetchCals();
      openSettings();
      render();
    }
    else if (act === 'export') {
      const data = await api('export');
      const a = document.createElement('a');
      a.href = URL.createObjectURL(new Blob([JSON.stringify(data, null, 1)], { type: 'application/json' }));
      a.download = `life-backup-${today()}.json`;
      a.click();
    }
    else if (act === 'logout') { try { localStorage.removeItem('life-token'); } catch {} location.reload(); }
  } catch (err) { toast('Error: ' + err.message); }
});

async function buyMissing(m, list) {
  const missing = list || mealStatus(m).missing;
  const existing = new Set(ofKind('shop').filter((s) => s.status !== 'bought').map((s) => norm(s.title)));
  let n = 0;
  for (const raw of missing) { const i = raw.replace(/\?$/, ''); if (!existing.has(norm(i))) { await create({ kind: 'shop', title: i, status: 'need', data: { priority: 'now', store: storeFor(i), for: m.title } }); n++; } }
  toast(n ? `Added ${n} to shopping list` : 'Already on your list');
  render();
}

document.addEventListener('change', async (e) => {
  if (e.target.dataset.act === 'taskCheck') {
    const it = byId(e.target.closest('[data-id]').dataset.id);
    try { await patch(it.id, { status: e.target.checked ? 'done' : 'todo' }); render(); } catch (err) { toast('Error: ' + err.message); }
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
      const parsed = parseQuick(raw, S.qKind);
      if (!parsed.date && !['shop', 'pantry', 'meal', 'class', 'app', 'startup'].includes(parsed.kind)) parsed.date = S.day;
      const prepList = parsed.data.prep || [];
      delete parsed.data.prep;
      const made = await create(parsed);
      for (const p of prepList) await create({ kind: 'task', title: cap(p.t), status: 'todo', date: prepDay(made), data: { before: made.id } });
      S.qKind = null;
      f.reset();
      renderDockChips();
      renderQuickPreview();
      render();
      toast(`Added ${KINDS[made.kind].label.toLowerCase()}${made.date ? ' · ' + fmtDate(made.date) : ''}`, { label: 'Edit', fn: () => openSheet(made.kind, byId(made.id)) });
      return;
    }
    if (act === 'logLift' || act === 'logCardio') {
      const session = act === 'logCardio' ? 'cardio' : f.dataset.session;
      const sets = {};
      let notes = null;
      for (const [k, v] of fd) { if (k === '_notes') notes = v || null; else if (v) sets[k === 'what' ? 'cardio' : k] = v; }
      const existing = ofKind('lift').find((l) => l.date === S.day && l.data.session === session);
      if (existing) await patch(existing.id, { data: { sets, notes } });
      else await create({ kind: 'lift', title: session === 'cardio' ? 'Cardio' : sesName(session), date: S.day, status: 'done', data: { session, sets, notes } });
      S.forceSession = null;
      toast('Logged. Nice.');
    }
    if (act === 'weigh') {
      const existing = ofKind('weigh').find((w) => w.date === today());
      const lbs = Number(fd.get('lbs'));
      if (existing) await patch(existing.id, { data: { lbs } });
      else await create({ kind: 'weigh', title: `${lbs} lb`, date: today(), data: { lbs } });
    }
    if (act === 'profile') await saveSetting('profile', Object.fromEntries(fd));
    if (act === 'targets') await saveSetting('targets', { ...(S.settings.targets || {}), ...Object.fromEntries([...fd].map(([k, v]) => [k, Number(v)])) });
    if (act === 'schedule') {
      await saveSetting('gym', { ...(S.settings.gym || {}), lift_days: fd.getAll('lift'), cardio_days: [], time: fd.get('time') || '07:00', times: { SA: fd.get('wkend') || fd.get('time'), SU: fd.get('wkend') || fd.get('time') }, place: fd.get('place') || null, start: S.settings.gym?.start || DEFAULT_GYM.start });
      toast('Schedule saved; calendar updates within ~15 min');
    }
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
setInterval(() => { if (S.tab === 'home' && S.day === today() && !sheet.open && document.activeElement?.id !== 'qin') render(); }, 60000);
let wasWide = window.matchMedia('(min-width: 720px)').matches;
window.addEventListener('resize', () => { const w = window.matchMedia('(min-width: 720px)').matches; if (w !== wasWide) { wasWide = w; render(); } });
document.addEventListener('input', (e) => { if (e.target.id === 'qin') renderQuickPreview(); });
document.addEventListener('visibilitychange', () => { if (!document.hidden && TOKEN) refresh(); });

async function refresh() {
  const [items, settings] = await Promise.all([api('items'), api('settings')]);
  S.items = items;
  S.settings = settings;
  const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
  if (tz && settings.tz !== tz) saveSetting('tz', tz).catch(() => {});
  if (document.activeElement?.id === 'qin') { /* don't wipe what's being typed */ } else render();
  await fetchCals();
  if (S.tab === 'home' || S.tab === 'calendar') render();
}
document.addEventListener('focusin', (e) => { if (e.target.id === 'qin') { $('#dock').classList.add('open'); renderDockChips(); } });
document.addEventListener('focusout', (e) => { if (e.target.id === 'qin') setTimeout(() => { if (!$('#dock').contains(document.activeElement) && !$('#qin').value) $('#dock').classList.remove('open'); }, 150); });
async function boot() {
  if (!TOKEN) return showLogin();
  try { await refresh(); } catch (e) { if (e.message !== 'unauthorized') view.innerHTML = `<p class="warn pad">Couldn't load: ${esc(e.message)}</p>`; }
}
if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js');
boot();
