// Points, habits, streaks and rewards. Everything is scored on the server from its own clock and written
// to an append-only ledger; nothing a client sends can set a score, a date or a streak directly.
//
// A finished task earns its points (fields.points, default 1, at most 10):
//   - unplanned: created less than an hour before it was finished -> 0 (still listed, so friends see it)
//   - late: finished after it was due -> half
//   - early: finished a day or more before it was due, and planned at least a day ahead -> +50%
//   - extra: it counts toward a habit whose target for the period was already met -> +50%
// A habit is a target like "gym 3x per week" (tasks under a tag, optionally with a word in the title).
// Missing a target costs the habit's stake per missing completion and breaks its streak.
// Friends can dispute a completion within 3 days; disputed points don't count until they withdraw it.
import * as db from './store.js';
import { utcToLocal, addDay, weekStartOf, isTimed } from '../public/core.js';
import { sendPush } from './push.js';

const PLAN_MIN = 60, EARLY_PLAN_H = 24, DISPUTE_DAYS = 3, MAX_POINTS = 10;
const uid16 = () => crypto.randomUUID().replace(/-/g, '').slice(0, 16);
const J = (s, d = {}) => { try { return s ? JSON.parse(s) : d; } catch { return d; } };
const round = (n) => Math.round(n * 10) / 10;

async function ctx(env, uid) {
  const s = await db.getSettings(env, uid);
  return { tz: s.tz || 'America/Chicago', wsd: Number(s.week_start ?? 0) };
}
const localOf = (iso, tz) => utcToLocal(Date.parse(iso), tz);
export const periodKey = (day, period, wsd) => (period === 'week' ? 'W' + weekStartOf(day, wsd) : day);
const periodEnd = (key, period) => (period === 'week' ? addDay(key.slice(1), 6) : key);
const prevPeriod = (key, period) => (period === 'week' ? 'W' + addDay(key.slice(1), -7) : addDay(key, -1));
const nextPeriod = (key, period) => (period === 'week' ? 'W' + addDay(key.slice(1), 7) : addDay(key, 1));

export const pointsOf = (x) => Math.max(0, Math.min(MAX_POINTS, Number(x.fields?.points ?? 1) || 0));
const matchesHabit = (h, tags, title) => (!h.tag || (tags || []).some((t) => t === h.tag || t.startsWith(h.tag + '/'))) && (!h.query || String(title || '').toLowerCase().includes(h.query.toLowerCase()));

// ---------- habits and rewards ----------
const rowHabit = (r) => ({ id: r.id, name: r.name, tag: r.tag, query: r.query || null, target: r.target, period: r.period, stake: r.stake, created_at: r.created_at });
const rowReward = (r) => ({ id: r.id, name: r.name, cost: r.cost, habit_id: r.habit_id, streak: r.streak, note: r.note, created_at: r.created_at });
export async function listHabits(env, uid) {
  return (await env.DB.prepare('SELECT * FROM habits WHERE user_id=? AND archived=0 ORDER BY created_at').bind(uid).all()).results.map(rowHabit);
}
export async function saveHabit(env, uid, id, h) {
  const name = String(h.name || '').trim().slice(0, 60);
  const target = Math.round(Number(h.target));
  const period = h.period === 'day' ? 'day' : h.period === 'week' ? 'week' : null;
  if (!name) throw db.httpError(400, 'A habit needs a name');
  if (!period) throw db.httpError(400, 'period is day or week');
  if (!(target >= 1 && target <= (period === 'day' ? 20 : 50))) throw db.httpError(400, 'target is how many times per period (1 or more)');
  if (!h.tag && !h.query) throw db.httpError(400, 'A habit needs a tag (or a word to match in titles) so Life knows which tasks count');
  const stake = Math.max(0, Math.min(10, Number(h.stake ?? 1)));
  const tag = h.tag ? String(h.tag).trim().replace(/^#/, '').toLowerCase() : null;
  if (id) {
    const old = await env.DB.prepare('SELECT * FROM habits WHERE user_id=? AND id=?').bind(uid, id).first();
    if (!old) throw db.httpError(404, 'No such habit');
    // Changing what a habit means starts it fresh, so a target can't be lowered after the fact to save a streak.
    const changed = old.target !== target || old.period !== period || old.tag !== tag || (old.query || null) !== (h.query || null);
    await env.DB.prepare('UPDATE habits SET name=?, tag=?, query=?, target=?, period=?, stake=?, created_at=? WHERE user_id=? AND id=?')
      .bind(name, tag, h.query || null, target, period, stake, changed ? db.now() : old.created_at, uid, id).run();
    return { id, name, tag, query: h.query || null, target, period, stake, restarted: changed };
  }
  const nid = uid16();
  await env.DB.prepare('INSERT INTO habits (id,user_id,name,tag,query,target,period,stake,created_at,archived) VALUES (?,?,?,?,?,?,?,?,?,0)').bind(nid, uid, name, tag, h.query || null, target, period, stake, db.now()).run();
  return { id: nid, name, tag, query: h.query || null, target, period, stake };
}
export async function deleteHabit(env, uid, id) {
  await env.DB.prepare('UPDATE habits SET archived=1 WHERE user_id=? AND id=?').bind(uid, id).run();
  return { ok: true };
}
export async function listRewards(env, uid) {
  return (await env.DB.prepare('SELECT * FROM rewards WHERE user_id=? AND archived=0 ORDER BY created_at').bind(uid).all()).results.map(rowReward);
}
export async function saveReward(env, uid, id, r) {
  const name = String(r.name || '').trim().slice(0, 80);
  if (!name) throw db.httpError(400, 'A reward needs a name');
  const cost = r.cost != null && r.cost !== '' ? Number(r.cost) : null;
  const streak = r.streak != null && r.streak !== '' ? Math.round(Number(r.streak)) : null;
  if (cost == null && streak == null) throw db.httpError(400, 'Give a reward a point cost, a streak length, or both');
  if (cost != null && !(cost > 0 && cost <= 10000)) throw db.httpError(400, 'cost is a number of points');
  if (streak != null && (!(streak >= 1) || !r.habit_id)) throw db.httpError(400, 'A streak reward needs a habit and a streak length');
  if (r.habit_id && !(await env.DB.prepare('SELECT 1 FROM habits WHERE user_id=? AND id=? AND archived=0').bind(uid, r.habit_id).first())) throw db.httpError(404, 'No such habit');
  const rid = id || uid16();
  if (id && !(await env.DB.prepare('SELECT 1 FROM rewards WHERE user_id=? AND id=?').bind(uid, id).first())) throw db.httpError(404, 'No such reward');
  await env.DB.prepare('INSERT INTO rewards (id,user_id,name,cost,habit_id,streak,note,created_at,archived) VALUES (?,?,?,?,?,?,?,?,0) ON CONFLICT(id) DO UPDATE SET name=excluded.name, cost=excluded.cost, habit_id=excluded.habit_id, streak=excluded.streak, note=excluded.note WHERE rewards.user_id=excluded.user_id')
    .bind(rid, uid, name, cost, r.habit_id || null, streak, r.note ? String(r.note).slice(0, 300) : null, db.now()).run();
  return { id: rid, name, cost, habit_id: r.habit_id || null, streak, note: r.note || null };
}
export async function deleteReward(env, uid, id) {
  await env.DB.prepare('UPDATE rewards SET archived=1 WHERE user_id=? AND id=?').bind(uid, id).run();
  return { ok: true };
}

// ---------- goals ----------
// A goal is a big aim (get an internship, lose weight) over some tags and/or a word in titles. Its score is every
// ledger line that matches: points from tasks, and the stakes lost on habits under its tags. Level n -> n+1 takes 5n points.
const rowGoal = (r) => ({ id: r.id, name: r.name, tags: J(r.tags, []), query: r.query || null, why: r.why || null, levels: J(r.levels, []), created_at: r.created_at });
export async function listGoals(env, uid) {
  return (await env.DB.prepare('SELECT * FROM goals WHERE user_id=? AND archived=0 ORDER BY created_at').bind(uid).all()).results.map(rowGoal);
}
export async function saveGoal(env, uid, id, x) {
  const name = String(x.name || '').trim().slice(0, 60);
  if (!name) throw db.httpError(400, 'A goal needs a name');
  const list = (v) => (Array.isArray(v) ? v : String(v || '').split(','));
  const tags = [...new Set(list(x.tags).map((t) => String(t).trim().replace(/^#/, '').toLowerCase()).filter(Boolean))].slice(0, 12);
  const query = x.query ? String(x.query).trim().slice(0, 40) : null;
  if (!tags.length && !query) throw db.httpError(400, 'A goal needs a tag (or a word to match in titles) so Life knows which work counts toward it');
  const levels = list(x.levels).map((s) => String(s).trim().slice(0, 40)).filter(Boolean).slice(0, 20);
  const why = x.why ? String(x.why).trim().slice(0, 300) : null;
  const gid = id || uid16();
  if (id && !(await env.DB.prepare('SELECT 1 FROM goals WHERE user_id=? AND id=?').bind(uid, id).first())) throw db.httpError(404, 'No such goal');
  await env.DB.prepare('INSERT INTO goals (id,user_id,name,tags,query,why,levels,created_at,archived) VALUES (?,?,?,?,?,?,?,?,0) ON CONFLICT(id) DO UPDATE SET name=excluded.name, tags=excluded.tags, query=excluded.query, why=excluded.why, levels=excluded.levels WHERE goals.user_id=excluded.user_id')
    .bind(gid, uid, name, JSON.stringify(tags), query, why, JSON.stringify(levels), db.now()).run();
  return { id: gid, name, tags, query, why, levels };
}
export async function deleteGoal(env, uid, id) {
  await env.DB.prepare('UPDATE goals SET archived=1 WHERE user_id=? AND id=?').bind(uid, id).run();
  return { ok: true };
}
const underTags = (tags, list) => (list || []).some((t) => tags.some((g) => t === g || t.startsWith(g + '/')));
const matchesGoal = (g, tags, title) => (g.tags.length && underTags(g.tags, tags)) || (g.query && String(title || '').toLowerCase().includes(g.query.toLowerCase()));
export function levelOf(points, step = 5) {
  let level = 1, need = step, acc = 0;
  while (points >= acc + need) { acc += need; level++; need = step * level; }
  return { level, progress: round(points - acc), needs: need };
}
function goalStanding(g, led, habits, today, ws) {
  const hs = habits.filter((h) => (h.tag && g.tags.length && underTags(g.tags, [h.tag])) || (g.query && h.query && h.query.toLowerCase() === g.query.toLowerCase()));
  const hid = new Set(hs.map((h) => h.id));
  const mine = led.filter((e) => counts(e) && ((e.kind === 'done' && matchesGoal(g, e.tags, e.title)) || (e.kind === 'missed' && hid.has(e.habit_id))));
  const sum = (xs) => round(xs.reduce((a, e) => a + e.points, 0));
  const score = Math.max(0, sum(mine));
  const L = levelOf(score);
  // Named levels run out at the last name, which stays on; past it the next step is just "level n".
  const name = (n) => g.levels[n - 1] || null;
  return {
    ...g, score, level: L.level, level_name: name(L.level) || g.levels.at(-1) || null, next_name: name(L.level + 1), level_progress: L.progress, level_needs: L.needs,
    week: sum(mine.filter((e) => e.day >= ws)), today: sum(mine.filter((e) => e.day === today)), done: mine.filter((e) => e.kind === 'done' && e.points > 0).length,
    habits: hs.map((h) => h.id), last: mine.filter((e) => e.kind === 'done').at(-1)?.day || null,
  };
}

// ---------- the ledger ----------
const rowEntry = (r) => ({ id: r.id, at: r.at, day: r.day, kind: r.kind, points: r.points, item_id: r.item_id, occ: r.occ, title: r.title, tags: J(r.tags, []), habit_id: r.habit_id, reward_id: r.reward_id, period: r.period, status: r.status, detail: J(r.detail), disputed_by: r.disputed_by });
export async function ledgerOf(env, uid, { since } = {}) {
  const q = since ? env.DB.prepare('SELECT * FROM ledger WHERE user_id=? AND at>=? ORDER BY at').bind(uid, since) : env.DB.prepare('SELECT * FROM ledger WHERE user_id=? ORDER BY at').bind(uid);
  return (await q.all()).results.map(rowEntry);
}
const counts = (e) => e.status === 'ok';

// Called by the store whenever an item's done state changes. before/after are whole items (before is null for new items).
export async function onItemChange(env, uid, before, after) {
  if (!after || after.kind === 'info') return;
  const changes = [];
  if (!after.rrule) {
    const was = before?.done_at || null, is = after.done_at || null;
    if (!was && is) changes.push({ occ: null, done: is, due: after.due });
    if (was && !is) changes.push({ occ: null, undo: true });
  } else {
    const keys = new Set([...Object.keys(before?.occ || {}), ...Object.keys(after.occ || {})]);
    for (const k of keys) {
      const was = before?.occ?.[k]?.done_at || null, is = after.occ?.[k]?.done_at || null;
      const due = isTimed(after.due || after.start || '') ? k + (after.due || after.start).slice(10) : k;
      if (!was && is) changes.push({ occ: k, done: is, due });
      if (was && !is) changes.push({ occ: k, undo: true });
    }
  }
  if (!changes.length || after.kind !== 'task') return;
  const c = await ctx(env, uid);
  for (const ch of changes) {
    if (ch.undo) {
      const gone = await env.DB.prepare("SELECT day FROM ledger WHERE user_id=? AND item_id=? AND IFNULL(occ,'')=? AND kind='done' AND status IN ('ok','disputed')").bind(uid, after.id, ch.occ || '').first();
      await env.DB.prepare("UPDATE ledger SET status='undone' WHERE user_id=? AND item_id=? AND IFNULL(occ,'')=? AND kind='done' AND status IN ('ok','disputed')").bind(uid, after.id, ch.occ || '').run();
      if (gone) await rebalanceExtra(env, uid, after, gone.day, c);
      continue;
    }
    await recordDone(env, uid, after, ch, c);
  }
}

async function recordDone(env, uid, x, ch, c) {
  const at = ch.done, local = localOf(at, c.tz), day = local.slice(0, 10);
  const base = pointsOf(x);
  const detail = { base, reasons: [] };
  let pts = base;
  const plannedMin = (Date.parse(at) - Date.parse(x.created_at)) / 60000;
  if (plannedMin < PLAN_MIN) { pts = 0; detail.reasons.push('unplanned'); }
  else {
    const due = ch.due;
    const late = due && (isTimed(due) ? local > due : day > due.slice(0, 10));
    const early = due && !late && due.slice(0, 10) > day && plannedMin >= EARLY_PLAN_H * 60;
    if (late) { pts = base / 2; detail.reasons.push('late'); }
    else if (early) { pts = base * 1.5; detail.reasons.push('early'); }
    // Extra work: a habit this task counts toward already met its target this period.
    const habits = (await listHabits(env, uid)).filter((h) => matchesHabit(h, x.tags, x.title));
    if (habits.length && !detail.reasons.includes('late')) {
      const led = await ledgerOf(env, uid, { since: new Date(Date.parse(at) - 8 * 864e5).toISOString() });
      for (const h of habits) {
        const key = periodKey(day, h.period, c.wsd);
        const n = led.filter((e) => e.kind === 'done' && counts(e) && e.detail?.planned !== false && periodKey(e.day, h.period, c.wsd) === key && matchesHabit(h, e.tags, e.title) && e.at >= h.created_at).length;
        if (n >= h.target) { pts += base * 0.5; detail.reasons.push('extra'); detail.habit = h.name; break; }
      }
    }
  }
  detail.planned = plannedMin >= PLAN_MIN;
  if (x.fields?.private) detail.private = true;
  await env.DB.prepare("INSERT INTO ledger (id,user_id,at,day,kind,points,item_id,occ,title,tags,status,detail) VALUES (?,?,?,?,'done',?,?,?,?,?,'ok',?)")
    .bind(uid16(), uid, at, day, round(pts), x.id, ch.occ || null, x.title, JSON.stringify(x.tags || []), JSON.stringify(detail)).run();
}

// After a completion is undone or disputed, only the ones beyond the habit's target keep the extra-work bonus.
async function rebalanceExtra(env, uid, x, day, c) {
  const habits = (await listHabits(env, uid)).filter((h) => matchesHabit(h, x.tags, x.title));
  if (!habits.length) return;
  const led = await ledgerOf(env, uid, { since: new Date(Date.parse(day) - 9 * 864e5).toISOString() });
  for (const h of habits) {
    const key = periodKey(day, h.period, c.wsd);
    const inPeriod = led.filter((e) => e.kind === 'done' && counts(e) && e.detail?.planned !== false && e.at >= h.created_at && matchesHabit(h, e.tags, e.title) && periodKey(e.day, h.period, c.wsd) === key);
    for (const [i, e] of inPeriod.entries()) {
      const shouldExtra = i >= h.target;
      const hasExtra = (e.detail?.reasons || []).includes('extra');
      if (shouldExtra === hasExtra) continue;
      const reasons = (e.detail.reasons || []).filter((r) => r !== 'extra');
      const base = e.detail.base ?? 1;
      let pts = reasons.includes('late') ? base / 2 : reasons.includes('early') ? base * 1.5 : base;
      if (shouldExtra && !reasons.includes('late')) { pts += base * 0.5; reasons.push('extra'); }
      await env.DB.prepare('UPDATE ledger SET points=?, detail=? WHERE id=?').bind(round(pts), JSON.stringify({ ...e.detail, reasons, habit: shouldExtra ? h.name : undefined }), e.id).run();
    }
  }
}

// ---------- habits: progress, streaks, missed periods ----------
function habitHistory(h, led, c, today) {
  const done = led.filter((e) => e.kind === 'done' && counts(e) && e.detail?.planned !== false && e.at >= h.created_at && matchesHabit(h, e.tags, e.title));
  const by = new Map();
  for (const e of done) { const k = periodKey(e.day, h.period, c.wsd); by.set(k, (by.get(k) || 0) + 1); }
  const cur = periodKey(today, h.period, c.wsd);
  const first = periodKey(localOf(h.created_at, c.tz).slice(0, 10), h.period, c.wsd);
  // Streak: consecutive met periods up to the last closed one, plus the current one if it's already met.
  let streak = 0, k = prevPeriod(cur, h.period);
  while (k >= first && (by.get(k) || 0) >= h.target) { streak++; k = prevPeriod(k, h.period); }
  const now = by.get(cur) || 0;
  if (now >= h.target) streak++;
  let best = 0, run = 0;
  for (let p = first; p <= cur; p = nextPeriod(p, h.period)) { if ((by.get(p) || 0) >= h.target) { run++; best = Math.max(best, run); } else if (p !== cur) run = 0; }
  const left = h.period === 'day' ? 0 : Math.max(0, Math.round((Date.parse(periodEnd(cur, 'week')) - Date.parse(today)) / 864e5));
  const needed = Math.max(0, h.target - now);
  return { ...h, period_key: cur, count: now, needed, days_left: left, at_risk: needed > 0 && needed > left, streak, best, history: [...by.entries()].filter(([p]) => p >= first).sort().slice(-12) };
}

// Charges the stake for every closed period that missed its target (once per period).
export async function settle(env, uid) {
  const c = await ctx(env, uid);
  const today = utcToLocal(Date.now(), c.tz).slice(0, 10);
  const habits = await listHabits(env, uid);
  if (!habits.length) return 0;
  const led = await ledgerOf(env, uid);
  let n = 0;
  for (const h of habits) {
    const first = periodKey(localOf(h.created_at, c.tz).slice(0, 10), h.period, c.wsd);
    const cur = periodKey(today, h.period, c.wsd);
    // The period a habit was created in is free (it may have started mid-week).
    for (let p = nextPeriod(first, h.period); p < cur; p = nextPeriod(p, h.period)) {
      const got = led.filter((e) => e.kind === 'done' && counts(e) && e.detail?.planned !== false && e.at >= h.created_at && matchesHabit(h, e.tags, e.title) && periodKey(e.day, h.period, c.wsd) === p).length;
      if (got >= h.target || !h.stake) continue;
      const r = await env.DB.prepare("INSERT OR IGNORE INTO ledger (id,user_id,at,day,kind,points,habit_id,period,title,status,detail) VALUES (?,?,?,?,'missed',?,?,?,?,'ok',?)")
        .bind(uid16(), uid, db.now(), periodEnd(p, h.period), -round(h.stake * (h.target - got)), h.id, p, h.name, JSON.stringify({ got, target: h.target })).run();
      n += r.meta?.changes || 0;
    }
  }
  return n;
}

// Everything the Goals page and the scoreboard need.
export async function progress(env, uid) {
  await settle(env, uid);
  const c = await ctx(env, uid);
  const today = utcToLocal(Date.now(), c.tz).slice(0, 10);
  const ws = weekStartOf(today, c.wsd);
  const [led, habits, rewards, goals] = await Promise.all([ledgerOf(env, uid), listHabits(env, uid), listRewards(env, uid), listGoals(env, uid)]);
  const ok = led.filter(counts);
  const earned = ok.filter((e) => e.kind !== 'reward');
  const sum = (xs) => round(xs.reduce((a, e) => a + e.points, 0));
  const lifetime = sum(earned.filter((e) => e.points > 0));
  // Level n needs 10 + 20 + ... + 10n lifetime points.
  let level = 1, need = 10, acc = 0;
  while (lifetime >= acc + need) { acc += need; level++; need = 10 * level; }
  const hs = habits.map((h) => habitHistory(h, led, c, today));
  const balance = sum(ok);
  const claims = led.filter((e) => e.kind === 'reward' && e.status === 'ok');
  const rs = rewards.map((r) => {
    const h = r.habit_id ? hs.find((x) => x.id === r.habit_id) : null;
    const lastClaim = claims.filter((e) => e.reward_id === r.id).at(-1);
    // A streak reward can be claimed once per streak: not again until the streak breaks and rebuilds.
    const streakOk = r.streak == null || (h && h.streak >= r.streak && !(lastClaim && lastClaim.detail?.streak_start === streakStart(h, c)));
    const pointsOk = r.cost == null || balance >= r.cost;
    return { ...r, habit: h ? h.name : null, habit_period: h ? (h.period === 'day' ? 'day' : 'week') : null, current_streak: h ? h.streak : null, can_claim: streakOk && pointsOk, claimed: claims.filter((e) => e.reward_id === r.id).length, last_claimed: lastClaim?.at || null };
  });
  return {
    today, week_start: ws, balance, lifetime, level, level_progress: round(lifetime - acc), level_needs: need,
    week: sum(earned.filter((e) => e.day >= ws)), today_points: sum(earned.filter((e) => e.day === today)),
    habits: hs, rewards: rs, goals: goals.map((x) => goalStanding(x, led, hs, today, ws)), recent: led.slice(-40).reverse(),
    per_day: Array.from({ length: 14 }, (_, i) => { const d = addDay(today, i - 13); return { day: d, points: sum(earned.filter((e) => e.day === d)) }; }),
  };
}
const streakStart = (h, c) => { let k = h.period_key; const by = new Map(h.history); if ((by.get(k) || 0) < h.target) k = prevPeriod(k, h.period); let s = k; while ((by.get(prevPeriod(s, h.period)) || 0) >= h.target) s = prevPeriod(s, h.period); return s; };

export async function claimReward(env, uid, id) {
  const p = await progress(env, uid);
  const r = p.rewards.find((x) => x.id === id);
  if (!r) throw db.httpError(404, 'No such reward');
  if (!r.can_claim) throw db.httpError(400, r.cost != null && p.balance < r.cost ? `You need ${r.cost} points (you have ${p.balance})` : r.current_streak >= r.streak ? `Already claimed for this streak. It unlocks again after your ${r.habit} streak breaks and you build it back to ${r.streak}.` : `You need a ${r.streak}-${r.habit_period || 'period'} streak on ${r.habit} (you're at ${r.current_streak})`);
  const h = r.habit_id ? p.habits.find((x) => x.id === r.habit_id) : null;
  const c = await ctx(env, uid);
  await env.DB.prepare("INSERT INTO ledger (id,user_id,at,day,kind,points,reward_id,title,status,detail) VALUES (?,?,?,?,'reward',?,?,?,'ok',?)")
    .bind(uid16(), uid, db.now(), p.today, -(r.cost || 0), r.id, r.name, JSON.stringify({ streak: r.streak, streak_start: h ? streakStart(h, c) : null })).run();
  return { claimed: r.name, spent: r.cost || 0, balance: round(p.balance - (r.cost || 0)) };
}

// A friend disputes (or withdraws a dispute on) one of your completions.
export async function dispute(env, friendUid, ownerUid, entryId, on = true) {
  const e = await env.DB.prepare("SELECT * FROM ledger WHERE user_id=? AND id=? AND kind='done'").bind(ownerUid, entryId).first();
  if (!e) throw db.httpError(404, 'No such completion');
  if (on) {
    if (Date.now() - Date.parse(e.at) > DISPUTE_DAYS * 864e5) throw db.httpError(400, `Completions can only be disputed for ${DISPUTE_DAYS} days`);
    if (e.status !== 'ok') throw db.httpError(400, 'That completion is not counting anyway');
    await env.DB.prepare("UPDATE ledger SET status='disputed', disputed_by=? WHERE id=?").bind(friendUid, entryId).run();
    await rebalanceExtra(env, ownerUid, { tags: J(e.tags, []), title: e.title }, e.day, await ctx(env, ownerUid));
  } else {
    if (e.status !== 'disputed' || e.disputed_by !== friendUid) throw db.httpError(400, 'You have not disputed that');
    await env.DB.prepare("UPDATE ledger SET status='ok', disputed_by=NULL WHERE id=?").bind(entryId).run();
    await rebalanceExtra(env, ownerUid, { tags: J(e.tags, []), title: e.title }, e.day, await ctx(env, ownerUid));
  }
  return { ok: true, status: on ? 'disputed' : 'ok', title: e.title };
}

// For the cron: habits that need attention tonight (sent once a day at 8pm local).
export async function nudges(env, uid) {
  const p = await progress(env, uid);
  return p.habits.filter((h) => h.needed > 0 && (h.period === 'day' || h.needed >= h.days_left)).map((h) => ({
    title: h.period === 'day' ? `${h.name}: not done today` : `${h.name}: ${h.count} of ${h.target} this week`,
    body: h.period === 'day' ? `Your ${h.streak}-day streak ends at midnight${h.stake ? ` and it costs ${h.stake * h.needed} pts` : ''}.` : `${h.needed} to go with ${h.days_left + 1} day${h.days_left ? 's' : ''} left${h.streak ? `, or your ${h.streak}-week streak breaks` : ''}.`,
    tag: 'habit-' + h.id, url: '/#/goals',
  }));
}

// What a friend may see of your progress: private completions keep their points but lose their title.
export function forFriend(p, privateTags) {
  const hidden = (e) => e.detail?.private || (e.tags || []).some((t) => privateTags.some((pt) => t === pt || t.startsWith(pt + '/')));
  const privGoal = (x) => x.tags.length && !x.query && x.tags.every((t) => privateTags.some((pt) => t === pt || t.startsWith(pt + '/')));
  return { ...p, goals: (p.goals || []).map(({ why, ...x }) => (privGoal(x) ? { ...x, name: 'A private goal', tags: [], levels: [], level_name: null, next_name: null } : x)), rewards: p.rewards.map(({ note, ...r }) => r), recent: p.recent.map((e) => (hidden(e) ? { ...e, title: 'Something private', tags: [], item_id: null } : e)) };
}

async function pushTo(env, uid, msg) {
  if (!env.VAPID_JWK) return;
  const subs = (await db.getSettings(env, uid)).push_subs || [];
  await Promise.all(subs.map((s) => sendPush(s, msg, env).catch(() => 0)));
}

const json = (d, status = 200) => new Response(JSON.stringify(d), { status, headers: { 'content-type': 'application/json' } });
// /api/progress, /api/goals, /api/habits, /api/rewards, /api/friends/:id/dispute
export async function handleGame(req, env, url, uid, res, id, sub, { friendIds, userName }) {
  const m = req.method;
  const body = async () => { try { return await req.json(); } catch { return {}; } };
  if (res === 'progress' && m === 'GET') return json(await progress(env, uid));
  if (res === 'habits') {
    if (m === 'GET') return json(await listHabits(env, uid));
    if (m === 'POST' && !id) return json(await saveHabit(env, uid, null, await body()), 201);
    if ((m === 'PUT' || m === 'PATCH') && id) return json(await saveHabit(env, uid, id, await body()));
    if (m === 'DELETE' && id) return json(await deleteHabit(env, uid, id));
  }
  if (res === 'goals') {
    if (m === 'GET') return json(await listGoals(env, uid));
    if (m === 'POST' && !id) return json(await saveGoal(env, uid, null, await body()), 201);
    if ((m === 'PUT' || m === 'PATCH') && id) return json(await saveGoal(env, uid, id, await body()));
    if (m === 'DELETE' && id) return json(await deleteGoal(env, uid, id));
  }
  if (res === 'rewards') {
    if (m === 'GET') return json(await listRewards(env, uid));
    if (m === 'POST' && !id) return json(await saveReward(env, uid, null, await body()), 201);
    if (m === 'POST' && id && sub === 'claim') {
      const r = await claimReward(env, uid, id);
      const name = await userName(env, uid);
      for (const f of await friendIds(env, uid)) await pushTo(env, f, { title: `${name} claimed a reward`, body: `${r.claimed}${r.spent ? ` (${r.spent} pts)` : ''}`, url: '/#/together', tag: 'reward' });
      return json(r);
    }
    if ((m === 'PUT' || m === 'PATCH') && id) return json(await saveReward(env, uid, id, await body()));
    if (m === 'DELETE' && id) return json(await deleteReward(env, uid, id));
  }
  if (res === 'friends' && id && sub === 'dispute' && m === 'POST') {
    if (!(await friendIds(env, uid)).includes(id)) return json({ error: 'Not your friend' }, 403);
    const b = await body();
    const r = await dispute(env, uid, id, b.entry, b.on !== false);
    if (r.status === 'disputed') await pushTo(env, id, { title: `${await userName(env, uid)} disputed "${r.title}"`, body: 'Those points are on hold until they withdraw it. Talk it out!', url: '/#/goals', tag: 'dispute-' + b.entry });
    return json(r);
  }
  return null;
}
