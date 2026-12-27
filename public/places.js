// Places: info items tagged "places", with fields address, lat, lon, hours ("7-23,7-23,7-23,7-23,7-23,9-18,closed", Mon to Sun) and aliases.
// The Places page maps them, says how long each takes to reach from where you are (walking, or one MTD bus),
// and shows live buses at the stops near you. An event whose location names a place gets a "leave by" on Today.
import { PALETTE, S, $, esc, api, toast, createItem, patchItem, deleteItem, fmtTime, nowLocal, ask } from '/ui.js';
import { addMin, hasTag } from '/core.js';

export const places = () => S.items.filter((x) => x.kind === 'info' && hasTag(x, 'places'));
const home = () => places().find((p) => p.title.toLowerCase() === 'home');
const ll = (p) => (p && isFinite(p.fields?.lat) && isFinite(p.fields?.lon) ? { lat: Number(p.fields.lat), lon: Number(p.fields.lon) } : null);
const meters = (a, b) => { const r = Math.PI / 180, x = (b.lon - a.lon) * r * Math.cos(((a.lat + b.lat) / 2) * r), y = (b.lat - a.lat) * r; return Math.sqrt(x * x + y * y) * 6371000; };
const walkMin = (m) => Math.ceil((m * 1.25) / 75);

// The place a free-text location means: its name, an alias, a word of it ("1306 Everitt" -> Everitt), or its street address.
export function placeFor(loc) {
  const s = String(loc || '').trim().toLowerCase();
  if (!s) return null;
  const words = ` ${s.replace(/[^a-z0-9]+/g, ' ')} `;
  const norm = (n) => String(n).trim().toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
  return places().find((p) => norm(p.title) === norm(s)) || places().find((p) => {
    const names = [p.title, ...String(p.fields?.aliases || '').split(',')].map(norm).filter((n) => n.length >= 3);
    const street = String(p.fields?.address || '').split(',')[0].trim().toLowerCase();
    return names.some((n) => words.includes(` ${n} `)) || (street.length > 5 && s.includes(street));
  }) || null;
}

// ---------- hours ----------
const DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const dayIdx = (d = new Date()) => (d.getDay() + 6) % 7;
const hoursOf = (p) => { const h = String(p.fields?.hours || '').split(','); return h.length === 7 ? h.map((s) => s.trim().toLowerCase()) : null; };
const fmtH = (n) => { const h = Math.floor(n), m = Math.round((n % 1) * 60); return fmtTime(`${String(h % 24).padStart(2, '0')}:${String(m).padStart(2, '0')}`); };
function openNow(p) {
  const h = hoursOf(p)?.[dayIdx()];
  if (!h) return null;
  if (h === 'closed') return { open: false, text: 'closed today' };
  const m = h.match(/^(\d{1,2}(?:\.\d+)?)\s*-\s*(\d{1,2}(?:\.\d+)?)$/);
  if (!m) return null;
  const now = new Date(), t = now.getHours() + now.getMinutes() / 60, a = Number(m[1]), b = Number(m[2]);
  const open = b > a ? t >= a && t < b : t >= a || t < b;
  return { open, text: open ? `open until ${fmtH(b)}` : `opens ${fmtH(a)}` };
}

// ---------- where you are ----------
let POS = (() => { try { const c = JSON.parse(localStorage.getItem('life-pos') || 'null'); return c?.lat ? c : null; } catch { return null; } })();
let shared = 0;
function keep(p) {
  POS = { lat: p.coords.latitude, lon: p.coords.longitude, at: Date.now() };
  try { localStorage.setItem('life-pos', JSON.stringify(POS)); } catch {}
  // Shared through your account, so a laptop (where location often fails) can use the phone's.
  if (Date.now() - shared > 120000) { shared = Date.now(); api('settings/here', { method: 'PUT', body: JSON.stringify(POS) }).then(() => (S.settings.here = POS)).catch(() => {}); }
  return POS;
}
function here() {
  if (POS && Date.now() - POS.at < 15 * 60000) return { ...POS, src: 'this device' };
  const h = S.settings.here;
  if (h?.lat && Date.now() - h.at < 30 * 60000) return { ...h, src: 'your other device' };
  return null;
}
async function granted() { try { return (await navigator.permissions?.query({ name: 'geolocation' }))?.state === 'granted'; } catch { return false; } }
function locate(ask) {
  return new Promise(async (ok) => {
    if (!navigator.geolocation || (!ask && !(await granted()))) return ok(here());
    navigator.geolocation.getCurrentPosition((p) => ok({ ...keep(p), src: 'this device' }), () => ok(here()), { maximumAge: 30000, timeout: 8000 });
  });
}
const origin = (pos) => (pos ? { lat: pos.lat, lon: pos.lon, name: 'you', src: pos.src } : ll(home()) ? { ...ll(home()), name: 'Home' } : null);

// ---------- getting there ----------
const PT = { at: 0, by: {}, from: null };
async function travelTimes(ask) {
  const o = origin(await locate(ask));
  if (!o) return (PT.from = null);
  const now = nowLocal();
  const by = {};
  await Promise.all(places().map(async (p) => {
    const d = ll(p);
    if (!d || p === home() && o.name === 'Home') return;
    const m = meters(o, d), walk = walkMin(m);
    if (m < 120) return (by[p.id] = { mode: 'here' });
    by[p.id] = walk <= 12 ? { mode: 'walk', minutes: walk, walk } : await api(`transit/go?from=${o.lat},${o.lon}&to=${d.lat},${d.lon}&depart=${now}`).catch(() => ({ mode: 'walk', minutes: walk, walk }));
  }));
  Object.assign(PT, { at: Date.now(), by, from: o });
}
const timeText = (t) => !t ? '' : t.mode === 'here' ? 'you\'re here' : t.mode === 'bus' ? `${t.minutes} min · ${esc(t.route)} at ${fmtTime(t.depart.slice(11, 16))} (walk ${t.walk} min instead)` : `${t.minutes} min walk`;

// Leave-by for an event at a place: from where you are (if it's in the next 4 hours and Life knows), else Home.
const TRIPS = (() => { try { return JSON.parse(localStorage.getItem('life-trips') || '{}'); } catch { return {}; } })();
const busy = new Set();
let redraw = null;
export function leaveFor(o) {
  const p = placeFor(o.x.fields?.location), d = ll(p);
  if (!d || p === home() || o.allDay) return '';
  const now = nowLocal();
  if (o.start < now || o.start > addMin(now, 36 * 60)) return '';
  const pos = o.start <= addMin(now, 240) ? here() : null;
  const from = origin(pos);
  if (!from || meters(from, d) < 120) return '';
  const key = `${from.lat.toFixed(3)},${from.lon.toFixed(3)}>${d.lat},${d.lon}|${o.start}`;
  const hit = TRIPS[key];
  if ((!hit || (o.start <= addMin(now, 75) && Date.now() - hit.at > 120000)) && !busy.has(key)) {
    busy.add(key);
    api(`transit/plan?from=${from.lat},${from.lon}&to=${d.lat},${d.lon}&arrive=${o.start}&now=${now}`)
      .catch(() => ({ mode: 'walk', walk: walkMin(meters(from, d)), leave: addMin(o.start, -walkMin(meters(from, d))) }))
      .then((r) => {
        TRIPS[key] = { ...r, at: Date.now() };
        for (const k in TRIPS) if (k.split('|')[1] < now) delete TRIPS[k];
        try { localStorage.setItem('life-trips', JSON.stringify(TRIPS)); } catch {}
        clearTimeout(redraw); redraw = setTimeout(() => window.dispatchEvent(new Event('life:changed')), 300);
      })
      .finally(() => busy.delete(key));
  }
  if (!hit?.leave) return '';
  const how = hit.mode === 'bus' ? `${esc(hit.route)} ${fmtTime(hit.depart.slice(11, 16))} at ${esc(hit.from)}` : `walk ${hit.walk} min`;
  return `<span class="leave" title="From ${from.name === 'you' ? 'where you are' : 'Home'}">leave ${fmtTime(hit.leave.slice(11, 16))} · ${how}</span>`;
}

// ---------- the page ----------
let map = null, buses = null;
const loadLeaflet = () => window.L ? Promise.resolve(window.L) : new Promise((ok, no) => {
  const css = document.createElement('link'); css.rel = 'stylesheet'; css.href = '/vendor/leaflet/leaflet.css'; document.head.append(css);
  const s = document.createElement('script'); s.src = '/vendor/leaflet/leaflet.js'; s.onload = () => ok(window.L); s.onerror = () => no(new Error('could not load the map')); document.head.append(s);
});
function directions(p) {
  const q = encodeURIComponent(p.fields?.address || p.title);
  const mode = /iPhone|iPad|Macintosh/.test(navigator.userAgent);
  return mode ? `https://maps.apple.com/?daddr=${q}&dirflg=w` : `https://www.google.com/maps/dir/?api=1&destination=${q}&travelmode=transit`;
}
export function placesPage(root) {
  const ps = places().sort((a, b) => (a === home() ? -1 : b === home() ? 1 : a.title.localeCompare(b.title)));
  const from = PT.from ? (PT.from.name === 'you' ? `from where you are <span class="muted small">(${esc(PT.from.src)})</span>` : 'from Home') : '';
  const row = (p) => {
    const o = openNow(p), t = PT.by[p.id];
    return `<div class="trow place" data-pid="${p.id}"><span class="pdot" style="--pc:${esc(p.fields?.color || 'var(--accent)')}"></span><span class="grow"><span class="pl-name"><b>${esc(p.title)}</b>${o ? `<span class="chip ${o.open ? 'ok' : 'late'}">${esc(o.text)}</span>` : ''}</span>
      <span class="sub muted small">${[t ? timeText(t) : '', esc(p.fields?.address || '')].filter(Boolean).join(' · ') || (ll(p) ? '' : 'No address yet')}</span></span>
      ${p !== home() ? `<a class="btn sm ghost" href="${directions(p)}" target="_blank" rel="noopener">Directions</a>` : ''}<button class="btn sm ghost" data-act="pl-edit" data-id="${p.id}">Edit</button></div>`;
  };
  const bus = !buses ? '<p class="muted small">Live departures at the three stops closest to you.</p>' : buses.loading && !buses.stops ? '<p class="muted small">Looking…</p>' : buses.error ? `<p class="muted small">${esc(buses.error)}</p>`
    : buses.stops.length ? buses.stops.map(stopCard).join('') + `<p class="muted small bus-at">Updated ${fmtTime(new Date(buses.at).toTimeString().slice(0, 5))}</p>` : '<p class="muted small">No stops within a 15 minute walk.</p>';
  root.innerHTML = `<div class="page places">
    <header class="ph"><h1>Places</h1><div class="row-btns"><button class="btn sm ghost" data-act="pl-locate">Use my location</button><button class="btn sm primary" data-act="pl-edit">+ Place</button></div></header>
    <div class="plmap" id="plmap">${ps.some(ll) || buses?.stops?.length ? '' : '<p class="muted">Add a place with an address and it shows up here. Name one "Home" to time trips from there when Life doesn\'t know where you are.</p>'}</div>
    <div class="pl-cols">
      <section class="panel"><h2>Getting there</h2>${from ? `<p class="muted small">Times ${from}.</p>` : ''}${ps.map(row).join('') || '<p class="muted small">No places yet.</p>'}</section>
      <section class="panel buses"><h2>Buses near you</h2>${bus}<div class="row-btns"><button class="btn sm ghost" data-act="pl-buses">${buses?.loading ? 'Looking…' : buses?.stops ? 'Refresh' : 'Show buses'}</button></div></section>
    </div></div>`;
  drawMap(ps);
  if (!PT.at || Date.now() - PT.at > 120000) travelTimes(false).then(() => PT.from && window.dispatchEvent(new Event('life:changed')));
}
async function drawMap(ps) {
  const pts = ps.filter(ll);
  const el = document.getElementById('plmap');
  if ((!pts.length && !buses?.stops?.length) || !el) return;
  const L = await loadLeaflet().catch(() => null);
  if (!L || !el.isConnected) return;
  map = L.map(el, { scrollWheelZoom: false, attributionControl: true });
  L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, attribution: '© OpenStreetMap' }).addTo(map);
  const accent = getComputedStyle(document.documentElement).getPropertyValue('--accent').trim() || '#7047eb';
  const marks = pts.map((p) => L.circleMarker([ll(p).lat, ll(p).lon], { radius: 7, color: '#fff', weight: 2, fillColor: p.fields?.color || accent, fillOpacity: 1 }).addTo(map).bindTooltip(esc(p.title), { direction: 'top', offset: [0, -6] }).on('click', () => document.querySelector(`[data-pid="${p.id}"]`)?.scrollIntoView({ behavior: 'smooth', block: 'center' })));
  const me = here();
  if (me) marks.push(L.circleMarker([me.lat, me.lon], { radius: 6, color: '#fff', weight: 2, fillColor: '#1a73e8', fillOpacity: 1 }).addTo(map).bindTooltip('You'));
  for (const st of buses?.stops || []) marks.push(L.circleMarker([st.lat, st.lon], { radius: 5, color: '#fff', weight: 2, fillColor: '#444', fillOpacity: 1 }).addTo(map).bindTooltip(esc(st.name)));
  map.fitBounds(L.featureGroup(marks).getBounds().pad(0.25), { maxZoom: 16 });
}
// One stop: its departures grouped by route and direction, soonest first, so each line reads "22 Illini to Lincoln Square: 3, 13, 28 min".
function stopCard(st) {
  const groups = new Map();
  for (const d of st.departures) {
    const k = d.route + '|' + d.headsign;
    if (!groups.has(k)) groups.set(k, { ...d, times: [] });
    groups.get(k).times.push(d);
  }
  const mins = (d) => (d.mins <= 0 ? 'now' : d.mins);
  const line = (g) => {
    const [num, ...name] = String(g.route).split(' ');
    const head = String(g.headsign || ''), dir = { N: 'North', S: 'South', E: 'East', W: 'West' }[(head.match(new RegExp('^' + num + '([NSEW])', 'i')) || [])[1]?.toUpperCase()];
    let to = head.replace(new RegExp('^' + num + '\\S*\\s*', 'i'), '');
    const nm = name.join(' ');
    if (nm && to.toLowerCase().startsWith(nm.toLowerCase())) to = to.slice(nm.length).trim();
    const title = to || nm || head, sub = [to ? nm : '', dir ? dir + 'bound' : ''].filter(Boolean).join(' · ');
    const first = g.times[0], miss = first.mins > 0 && first.mins < st.walk;
    return `<div class="dep${miss ? ' miss' : ''}"><span class="route" style="background:${esc(g.color || 'var(--ink)')};color:${esc(g.text || '#fff')}">${esc(num)}</span>
      <span class="grow"><span class="to">${esc(title)}</span>${sub ? `<span class="muted small">${esc(sub)}</span>` : ''}</span>
      <span class="when">${first.live ? '<i class="live" title="Live"></i>' : ''}<b>${mins(first)}</b>${g.times.slice(1, 3).map((d) => `<span class="muted">${mins(d)}</span>`).join('')}<span class="muted small">min</span></span></div>`;
  };
  return `<div class="stop"><div class="stop-h"><b>${esc(st.name)}</b><span class="muted small">${st.walk} min walk</span></div>${groups.size ? [...groups.values()].map(line).join('') : '<div class="muted small">Nothing in the next hour.</div>'}</div>`;
}

let busTimer = null;
async function showBuses(quiet) {
  if (!quiet) { buses = { ...buses, loading: true, error: null }; window.dispatchEvent(new Event('life:changed')); }
  const o = origin(await locate(!quiet));
  if (!o) buses = { error: "Life doesn't know where you are, and you have no Home place with an address." };
  else try { buses = { stops: await api(`transit/near?lat=${o.lat}&lon=${o.lon}&n=3`), at: Date.now() }; } catch (e) { buses = { error: /MTD_API_KEY/.test(e.message) ? 'Bus times need the MTD key on the server.' : e.message }; }
  window.dispatchEvent(new Event('life:changed'));
  // Keep them fresh while the page is open; MTD's own cache is 30 seconds.
  clearInterval(busTimer);
  if (buses.stops) busTimer = setInterval(() => {
    if (!document.querySelector('.page.places')) { clearInterval(busTimer); busTimer = null; return; }
    if (!document.hidden && !document.querySelector('#sheet[open], dialog[open]')) showBuses(true);
  }, 60000);
}

// ---------- add / edit ----------
function placeSheet(p) {
  const d = document.getElementById('sheet');
  const h = (p && hoursOf(p)) || Array(7).fill('');
  d.innerHTML = `<form class="sheet plsheet" data-form="place"><div class="sh-top"><span class="kind-pill">Place</span><span class="grow"></span><button type="button" class="x big" data-close aria-label="Close">×</button></div>
    <input class="title-in" name="title" value="${esc(p?.title || '')}" placeholder="Name, e.g. Home, Grainger, ARC" required>
    <div class="frow"><label>Address</label><div class="fin"><input name="address" value="${esc(p?.fields?.address || '')}" placeholder="1405 W Springfield Ave, Urbana"></div></div>
    <div class="frow"><label>Also called</label><div class="fin"><input name="aliases" value="${esc(p?.fields?.aliases || '')}" placeholder="CIF, Campus Instructional Facility"></div></div>
    <div class="frow"><label>Color</label><div class="fin wrap">${PALETTE.map((c) => `<label class="sw"><input type="radio" name="color" value="${c}" ${p?.fields?.color === c ? 'checked' : ''}><span style="--c:${c}"></span></label>`).join('')}
      <label class="picker" title="Any color"><input type="radio" name="color" id="pl-custom" value="${esc(p?.fields?.color || '')}" ${p?.fields?.color && !PALETTE.includes(p.fields.color) ? 'checked' : ''} hidden><input type="color" id="pl-pick" value="${esc(/^#[0-9a-f]{6}$/i.test(p?.fields?.color || '') ? p.fields.color : '#7047eb')}"><span>Custom</span></label></div></div>
    <div class="frow"><label>Hours</label><div class="fin hours">${DAYS.map((n, i) => `<label>${n}<input name="h${i}" value="${esc(h[i] || '')}" placeholder="7-23"></label>`).join('')}</div></div>
    <p class="muted small">Hours like 7-23 or 9.5-17, or "closed". An event whose location names this place (or one of its other names) gets a leave-by time.</p>
    <div class="row-btns">${p ? `<button type="button" class="btn sm ghost danger" data-act="pl-del" data-id="${p.id}">Remove</button>` : ''}<span class="grow"></span><button class="btn sm primary">Save</button></div>
    <input type="hidden" name="id" value="${p?.id || ''}"></form>`;
  d.onclick = (e) => { if (e.target === d || e.target.closest('[data-close]')) d.close(); };
  d.querySelector('#pl-pick').oninput = (e) => { const r = d.querySelector('#pl-custom'); r.value = e.target.value; r.checked = true; };
  if (!d.open) d.showModal();
}
export async function savePlace(form) {
  const f = new FormData(form);
  const id = f.get('id'), old = id ? S.byId.get(id) : null;
  const title = String(f.get('title') || '').trim();
  if (!title) return toast('Give it a name.');
  const address = String(f.get('address') || '').trim();
  const hours = DAYS.map((_, i) => String(f.get('h' + i) || '').trim().toLowerCase());
  const fields = { address: address || null, aliases: String(f.get('aliases') || '').trim() || null, hours: hours.some(Boolean) ? hours.join(',') : null, color: String(f.get('color') || '') || null };
  if (address && address !== old?.fields?.address) {
    try {
      const r = await (await fetch(`https://nominatim.openstreetmap.org/search?format=json&limit=1&q=${encodeURIComponent(address)}`)).json();
      if (r[0]) Object.assign(fields, { lat: Number(Number(r[0].lat).toFixed(6)), lon: Number(Number(r[0].lon).toFixed(6)) });
      else toast("Couldn't find that address on the map; saved it anyway.");
    } catch { toast("Couldn't look up that address right now; saved it anyway."); }
  }
  if (!address) Object.assign(fields, { lat: null, lon: null });
  if (old) await patchItem(old.id, { title, fields });
  else await createItem({ kind: 'info', title, body: address || title, tags: ['places'], fields: Object.fromEntries(Object.entries(fields).filter(([, v]) => v != null)) });
  document.getElementById('sheet').close();
  PT.at = 0;
  window.dispatchEvent(new Event('life:changed'));
}
export async function placesAction(a, b) {
  if (a === 'pl-edit') placeSheet(b.dataset.id ? S.byId.get(b.dataset.id) : null);
  else if (a === 'pl-del') { if (!(await ask('Remove this place?', 'Remove'))) return; await deleteItem(b.dataset.id); document.getElementById('sheet').close(); window.dispatchEvent(new Event('life:changed')); }
  else if (a === 'pl-locate') { await travelTimes(true); if (!here()) toast("This device didn't share its location; times are from Home."); window.dispatchEvent(new Event('life:changed')); }
  else if (a === 'pl-buses') await showBuses();
}
