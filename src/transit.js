// CUMTD (Champaign-Urbana bus) through the MTD v3 API, which has no trip planner. Planning works from
// stop schedules: a trip that stops near the origin and later near the destination is a ride.
// Big responses (a stop's schedule is ~1 MB) are compacted once and kept in the Cache API.
const BASE = 'https://api.mtd.dev';
const WALK_M_PER_MIN = 75; // ~2.8 mph, with the 1.25 detour factor below
const DETOUR = 1.25;
const MAX_WALK_M = 700; // how far we'll walk to or from a stop
const STOPS_PER_END = 5;
const ARRIVE_EARLY = 3; // minutes of slack at the door

export async function transit(env, op, sp, settings = {}) {
  if (!env.MTD_API_KEY) throw Object.assign(new Error('MTD_API_KEY is not set'), { status: 501 });
  if (op === 'near') return near(env, +sp.lat, +sp.lon, +(sp.n || 3));
  if (op === 'departures') return departures(env, sp.stop);
  if (op === 'go') return go(env, { from: ll(sp.from), to: ll(sp.to), depart: sp.depart, breaks: settings.transit_breaks });
  if (op === 'plan') return plan(env, { from: ll(sp.from), to: ll(sp.to), arrive: sp.arrive, now: sp.now, breaks: settings.transit_breaks });
  if (op === 'search') return (await get(env, `/stops/search?query=${encodeURIComponent(sp.q || '')}`)).map((s) => ({ id: s.stopId, name: s.name + (s.subName ? ` (${s.subName})` : ''), lat: s.location.latitude, lon: s.location.longitude }));
  throw Object.assign(new Error('transit: near | departures | plan | search'), { status: 404 });
}

const ll = (s) => { const [lat, lon] = String(s || '').split(',').map(Number); if (!isFinite(lat) || !isFinite(lon)) throw Object.assign(new Error('expected lat,lon'), { status: 400 }); return { lat, lon }; };

function meters(a, b) {
  const R = 6371000, r = Math.PI / 180;
  const x = (b.lon - a.lon) * r * Math.cos(((a.lat + b.lat) / 2) * r), y = (b.lat - a.lat) * r;
  return Math.sqrt(x * x + y * y) * R;
}
const walkMin = (m) => Math.ceil((m * DETOUR) / WALK_M_PER_MIN);

async function get(env, path) {
  const res = await fetch(BASE + path, { headers: { 'X-ApiKey': env.MTD_API_KEY, 'user-agent': 'life' } });
  const body = await res.json().catch(() => ({}));
  if (res.status === 404 || body.error?.code === 'NOT_FOUND') return [];
  if (!res.ok || body.error || body.Error) throw Object.assign(new Error(`MTD ${res.status}: ${(body.error || body.Error)?.message || (body.error || body.Error)?.Message || ''}`), { status: 502 });
  return body.result ?? [];
}

// Short-lived responses (live departures) go through the Cache API.
async function cached(env, path, ttl, transform) {
  const key = new Request(`https://mtd-cache.local${path}`);
  const hit = await caches.default.match(key);
  if (hit) return hit.json();
  const val = transform(await get(env, path));
  await caches.default.put(key, new Response(JSON.stringify(val), { headers: { 'content-type': 'application/json', 'cache-control': `max-age=${ttl}` } }));
  return val;
}

// Long-lived, compacted data lives in D1 (transit_cache), read many keys per query.
async function stored(env, keys) {
  if (!keys.length) return {};
  const { results } = await env.DB.prepare(`SELECT key, val FROM transit_cache WHERE expires > ? AND key IN (${keys.map(() => '?').join(',')})`).bind(Date.now(), ...keys).all();
  return Object.fromEntries(results.map((r) => [r.key, JSON.parse(r.val)]));
}
const store = (env, key, val, ttlS) => env.DB.prepare('INSERT OR REPLACE INTO transit_cache (key, val, expires) VALUES (?,?,?)').bind(key, JSON.stringify(val), Date.now() + ttlS * 1000).run();

// All parent stops, compacted to [id, name, lat, lon].
async function allStops(env) {
  const hit = (await stored(env, ['stops']))['stops'];
  if (hit) return hit;
  const val = (await get(env, '/stops')).map((s) => [s.stopId, s.name, +s.location.latitude.toFixed(6), +s.location.longitude.toFixed(6)]);
  await store(env, 'stops', val, 86400 * 7);
  return val;
}

// A stop's whole timetable: [tripId, route label, days of week, stop sequence, dep, arr] (minutes after midnight).
async function fetchTimetable(env, stop) {
  const id = encodeURIComponent(stop);
  const groups = await get(env, `/stops/${id}/route-groups`);
  const routes = Object.fromEntries(groups.flatMap((g) => g.routes.map((x) => [x.routeId, [`${x.number} ${g.routeGroupName}`, x.dayType.daysOfWeek]])));
  const sched = await get(env, `/stops/${id}/schedule`);
  return sched.filter((x) => routes[x.routeId]).map((x) => [x.tripId, ...routes[x.routeId], x.stopSequence, hm(x.departureTime, x.departurePastMidnight), hm(x.arrivalTime, x.arrivalPastMidnight)]);
}

// Timetables for several stops, stored as chunks tt:<stop>#0, #1, ... ('$' sorts right after '#').
// Stops missing from D1 are fetched from MTD, at most `budget` per call (rate limit, subrequest cap).
async function timetables(env, stops, budget = 2) {
  const out = {}; let missing = 0;
  if (stops.length) {
    const { results } = await env.DB.prepare(`SELECT key, val FROM transit_cache WHERE expires > ? AND (${stops.map(() => '(key >= ? AND key < ?)').join(' OR ')})`)
      .bind(Date.now(), ...stops.flatMap((s) => [`tt:${s}#`, `tt:${s}$`])).all();
    for (const r of results) { const s = r.key.slice(3, r.key.lastIndexOf('#')); (out[s] ||= []).push(...JSON.parse(r.val)); }
  }
  for (const s of stops) {
    if (out[s]) continue;
    if (budget-- <= 0) { missing++; continue; }
    try { out[s] = await fetchTimetable(env, s); } catch (e) { if (/429/.test(e.message)) { budget = 0; missing++; continue; } throw e; }
    await store(env, `tt:${s}#0`, out[s], 86400 * 14);
  }
  return { out, missing };
}

async function nearest(env, p, n, maxM = MAX_WALK_M) {
  const stops = await allStops(env);
  return stops.map(([id, name, lat, lon]) => ({ id, name, lat, lon, m: meters(p, { lat, lon }) }))
    .filter((s) => s.m <= maxM).sort((a, b) => a.m - b.m).slice(0, n);
}

async function near(env, lat, lon, n) {
  const stops = await nearest(env, { lat, lon }, Math.min(n, 5), 1200);
  return Promise.all(stops.map(async (s) => ({ ...s, walk: walkMin(s.m), departures: (await departures(env, s.id)).slice(0, 6) })));
}

async function departures(env, stop) {
  if (!stop) throw Object.assign(new Error('stop required'), { status: 400 });
  return cached(env, `/stops/${encodeURIComponent(stop)}/departures`, 30, (r) => r.map((d) => ({
    route: `${d.route.shortName} ${d.route.longName}`, headsign: d.headsign, color: '#' + d.route.color, text: '#' + d.route.textColor,
    at: d.estimatedDeparture.slice(0, 16), scheduled: d.scheduledDeparture.slice(0, 16), live: d.isRealTime, mins: d.minutesTillDeparture, trip: d.trip.tripId, board: d.stopId,
  })));
}

// ---------- service days ----------
// Trip ids end in service tokens: UI / NONUI (university in session), SCH / NOSCH (Urbana schools),
// and day sets (MF, MTH, F, W, THURS, MTTF, SA, SU). The route's own day type covers weekday vs weekend.
function runs(tripId, dow, ui) {
  const s = (tripId.split('__').pop() || '').toUpperCase();
  if (/NONUI|NOUI/.test(s)) { if (ui) return false; } else if (/UI/.test(s) && !ui) return false;
  if (/NOSCH|NO_SCH/.test(s)) { if (ui) return false; } else if (/SCH/.test(s) && !ui) return false;
  const days = /MTTF/.test(s) ? [1, 2, 4, 5] : /MTH/.test(s) ? [1, 2, 3, 4] : /MF/.test(s) ? [1, 2, 3, 4, 5]
    : /THURS/.test(s) ? [4] : /WED|_W$/.test(s) ? [3] : /(UIF|UI_F|_F)(_|$)/.test(s) ? [5] : null;
  return !days || days.includes(dow);
}

const hm = (t, past) => Number(t.slice(11, 13)) * 60 + Number(t.slice(14, 16)) + (past ? 1440 : 0);

// One stop's trips on a date: { tripId: [seq, dep, arr, route] }.
// GTFS rows carry a service_id, checked against that date's active services (svc, from migrate/gtfs.py).
// Rows fetched from the live API carry the route's days of week instead, plus trip-id service tokens.
const DAYS = /^[0-6](,[0-6])*$/;
function stopDay(tt, date, breaks, svc) {
  const dow = new Date(date + 'T12:00:00Z').getUTCDay();
  const ui = !(breaks || []).some(([a, b]) => date >= a && date <= b);
  const active = svc?.[date] ? new Set(svc[date]) : null;
  const out = {};
  for (const [trip, label, sv, seq, dep, arr] of tt) {
    const ok = DAYS.test(sv) ? sv.split(',').map(Number).includes(dow) && runs(trip, dow, ui) : active ? active.has(sv) : runs(trip, dow, ui);
    if (ok) out[trip] = [seq, dep, arr, label];
  }
  return out;
}

const addMin = (date, min) => { const d = new Date(date + 'T00:00:00Z'); d.setUTCMinutes(min); return d.toISOString().slice(0, 16); };
const toMin = (local, date) => Math.round((Date.parse(local.slice(0, 16) + ':00Z') - Date.parse(date + 'T00:00:00Z')) / 60000);

// Latest way to arrive by `arrive` (local YYYY-MM-DDTHH:MM): walking, or a bus with walks at both ends.
async function plan(env, { from, to, arrive, now, breaks }) {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(arrive || '')) throw Object.assign(new Error('arrive=YYYY-MM-DDTHH:MM'), { status: 400 });
  const date = arrive.slice(0, 10);
  const by = toMin(arrive, date) - ARRIVE_EARLY;
  const walk = walkMin(meters(from, to));
  const best = { mode: 'walk', leave: addMin(date, by - walk), walk };
  if (walk <= 12) return best;
  const [os, ds] = await Promise.all([nearest(env, from, STOPS_PER_END), nearest(env, to, STOPS_PER_END)]);
  if (!os.length || !ds.length) return { ...best, note: 'no stops nearby' };
  const { out: tts, missing } = await timetables(env, [...new Set([...os, ...ds].map((s) => s.id))]);
  const { svc } = await stored(env, ['svc']);
  const days = Object.fromEntries(Object.entries(tts).map(([id, tt]) => [id, stopDay(tt, date, breaks, svc)]));
  let bus = null;
  for (const o of os) for (const d of ds) {
    if (o.id === d.id) continue;
    const wo = walkMin(o.m), wd = walkMin(d.m), A = days[o.id], B = days[d.id];
    if (!A || !B) continue;
    for (const trip in A) {
      const b = B[trip];
      if (!b || b[0] <= A[trip][0] || b[2] + wd > by) continue;
      const leave = A[trip][1] - wo - 2; // 2 min early for the stop
      if (!bus || leave > bus.leaveMin) bus = { leaveMin: leave, trip, route: A[trip][3], from: o.name, fromId: o.id, to: d.name, depart: A[trip][1], arrive: b[2], walkTo: wo, walkFrom: wd };
    }
  }
  if (!bus || bus.leaveMin <= by - walk) return missing ? { ...best, partial: true } : best;
  const out = { mode: 'bus', leave: addMin(date, bus.leaveMin), route: bus.route, from: bus.from, to: bus.to, depart: addMin(date, bus.depart), arrive: addMin(date, bus.arrive), walkTo: bus.walkTo, walkFrom: bus.walkFrom, walk, ...(missing ? { partial: true } : {}) };
  // Within the live window, use the real-time estimate for this trip if MTD has one.
  const nowMin = now ? toMin(now, date) : null;
  if (nowMin != null && bus.depart - nowMin < 60 && bus.depart >= nowMin) {
    const live = (await departures(env, bus.fromId).catch(() => [])).find((x) => x.trip === bus.trip);
    if (live) { out.depart = live.at; out.live = true; out.leave = addMin(date, toMin(live.at, date) - bus.walkTo - 2); }
  }
  return out;
}

// Cron: fetch one missing timetable for the stops near the user's places, so plans rarely wait on MTD.
// (Normally everything is preloaded from GTFS by migrate/gtfs.py; this covers gaps after the feed expires.)
export async function warmTransit(env, uid) {
  if (!env.MTD_API_KEY) return;
  const { results } = await env.DB.prepare("SELECT i.fields FROM items i JOIN item_tags t ON t.item_id=i.id WHERE i.user_id=? AND t.tag='places'").bind(uid).all();
  const pts = results.map((r) => JSON.parse(r.fields || '{}')).filter((d) => d.lat && d.lon).map((d) => ({ lat: Number(d.lat), lon: Number(d.lon) }));
  const ids = [...new Set((await Promise.all(pts.map((p) => nearest(env, p, STOPS_PER_END)))).flat().map((s) => s.id))];
  const { out } = await timetables(env, ids, 0);
  const next = ids.find((i) => !out[i]);
  if (next) await timetables(env, [next], 1);
}

// Leave now (or at `depart`): the fastest way there, walking or one bus. Returns total minutes and the bus to catch.
async function go(env, { from, to, depart, breaks }) {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(depart || '')) throw Object.assign(new Error('depart=YYYY-MM-DDTHH:MM'), { status: 400 });
  const date = depart.slice(0, 10), t0 = toMin(depart, date);
  const walk = walkMin(meters(from, to));
  const best = { mode: 'walk', minutes: walk, walk };
  if (walk <= 12) return best;
  const [os, ds] = await Promise.all([nearest(env, from, STOPS_PER_END), nearest(env, to, STOPS_PER_END)]);
  if (!os.length || !ds.length) return best;
  const { out: tts } = await timetables(env, [...new Set([...os, ...ds].map((x) => x.id))], 0);
  const { svc } = await stored(env, ['svc']);
  const days = Object.fromEntries(Object.entries(tts).map(([id, tt]) => [id, stopDay(tt, date, breaks, svc)]));
  let bus = null;
  for (const o of os) for (const d of ds) {
    if (o.id === d.id || !days[o.id] || !days[d.id]) continue;
    const wo = walkMin(o.m), wd = walkMin(d.m), A = days[o.id], B = days[d.id];
    for (const trip in A) {
      const b = B[trip];
      if (!b || b[0] <= A[trip][0] || A[trip][1] < t0 + wo + 1) continue;
      const arr = b[2] + wd;
      if (!bus || arr < bus.arr) bus = { arr, route: A[trip][3], from: o.name, depart: A[trip][1], leave: A[trip][1] - wo - 1 };
    }
  }
  if (!bus || bus.arr - t0 >= walk) return best;
  return { mode: 'bus', minutes: bus.arr - t0, route: bus.route, from: bus.from, depart: addMin(date, bus.depart), leave: addMin(date, bus.leave), walk };
}
