// GET /api/widget: everything the phone widgets show, in one small reply (the native app's widgets and the Scriptable script).
// ?tag=<path> adds that page's open tasks and coming events as "page".
import * as db from './store.js';
import { rangeRows, localNow } from './api.js';
import { addDay, matches, liveItems, archivedBy } from '../public/core.js';
import { progress, forFriend } from './game.js';
import { friendIds, userName } from './social.js';

const PALETTE = ['#4f7cff', '#e5534b', '#2da44e', '#bf8700', '#8250df', '#d4558a', '#1b9aaa', '#e16f24', '#6e7781'];
const PERSON = ['#7047eb', '#e5534b', '#2da44e', '#bf8700', '#4f7cff', '#d4558a', '#1b9aaa', '#e16f24'];
const hash = (s) => { let h = 0; for (const c of s) h = (h * 31 + c.charCodeAt(0)) | 0; return Math.abs(h); };
const top = (t) => String(t).split('/')[0];
const isLeap = (y) => (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;

export async function widgetData(env, uid, sp = {}) {
  const all = await db.loadAll(env, uid);
  all.items = liveItems(all.items, all.tags);
  const now = await localNow(env, uid, all.settings);
  const today = now.slice(0, 10), hm = now.slice(11, 16);
  const cfg = all.tags || {};
  const tagColor = (t) => cfg[t]?.color || cfg[top(t)]?.color || PALETTE[hash(top(t)) % PALETTE.length];
  const tagLabel = (t) => cfg[t]?.label || String(t).split('/').pop();
  const color = (x) => x.fields?.color || (x.tags?.length ? tagColor(x.tags[0]) : null);
  const s = all.settings || {};

  // To do: overdue first, then the next two weeks, earliest first.
  const overdue = all.items.filter((x) => matches(x, { kind: 'task', due: 'overdue' }, today))
    .map((x) => ({ ref: x.id, title: x.title, due: x.due, late: true, color: color(x), tag: x.tags?.[0] || null }));
  const soon = rangeRows(all.items, today, addDay(today, 13), { kind: 'task' }).filter((r) => !r.done)
    .map((r) => ({ ref: r.ref, title: r.title, due: r.due, late: r.due < today || (r.due.length > 10 && r.due.slice(0, 10) === today && r.due.slice(11) < hm), color: color(r), tag: r.tags?.[0] || null }));
  const seen = new Set();
  const todo = [...overdue.sort((a, b) => a.due.localeCompare(b.due)), ...soon.sort((a, b) => a.due.localeCompare(b.due))].filter((t) => !seen.has(t.ref) && seen.add(t.ref)).slice(0, 40);

  // Events: from now through two weeks (ones that already ended today drop off).
  const events = rangeRows(all.items, today, addDay(today, 13), { kind: 'event' })
    .filter((r) => !(r.start.slice(0, 10) === today && !r.all_day && (r.end || r.start).slice(11, 16) <= hm) || (r.all_day))
    .sort((a, b) => (a.start.slice(0, 10).localeCompare(b.start.slice(0, 10))) || (b.all_day - a.all_day) || a.start.localeCompare(b.start))
    .slice(0, 60).map((r) => ({ ref: r.ref, title: r.title, start: r.start, end: r.end, all_day: !!r.all_day, color: color(r), location: r.fields?.location || null }));

  // This month: how many things land on each day (for the month grid).
  const m0 = today.slice(0, 8) + '01';
  const [y, mo] = today.split('-').map(Number);
  const mEnd = `${today.slice(0, 8)}${String(new Date(y, mo, 0).getDate()).padStart(2, '0')}`;
  const counts = {};
  for (const r of rangeRows(all.items, m0, mEnd, {})) { const d = (r.start || r.due || '').slice(0, 10); if (d) counts[d] = (counts[d] || 0) + 1; }

  // Birthdays, anniversaries and holidays in the next 120 days.
  const special = [];
  for (const x of s.special_days || []) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(x?.date || '')) continue;
    const [sy, sm, sd] = x.date.split('-').map(Number);
    for (let i = 0; i < 120; i++) {
      const d = addDay(today, i);
      const [dy, dm, dd] = d.split('-').map(Number);
      if (sy && d < x.date) continue;
      const last = new Date(dy, dm, 0).getDate();
      const hit = x.repeat === 'monthly' ? dd === Math.min(sd, last) : dm === sm && (dd === sd || (sm === 2 && sd === 29 && !isLeap(dy) && dd === 28));
      if (!hit) continue;
      const yrs = sy && x.repeat !== 'monthly' ? dy - sy : null;
      special.push({ title: x.title, kind: x.kind || 'holiday', date: d, days: i, label: yrs ? (x.kind === 'birthday' ? `turns ${yrs}` : `${yrs} year${yrs > 1 ? 's' : ''}`) : null });
      break;
    }
  }
  special.sort((a, b) => a.days - b.days);

  const p = await progress(env, uid);
  const me = { name: await userName(env, uid), me: true, color: s.color || PERSON[0], week: p.week, today: p.today_points, level: p.level };
  const fids = await friendIds(env, uid);
  const friends = await Promise.all(fids.map(async (f, i) => {
    const fa = await db.loadAll(env, f);
    const priv = Object.entries(fa.tags || {}).filter(([, c]) => c?.private).map(([t]) => t);
    const fp = forFriend(await progress(env, f), priv);
    return { name: await userName(env, f), me: false, color: fa.settings?.color || PERSON[(i + 1) % PERSON.length], week: fp.week, today: fp.today_points, level: fp.level };
  }));

  const out = {
    now, date: today, color: s.color || PERSON[0], clock: s.clock === '24' ? 24 : 12, week_start: Number(s.week_start ?? 0),
    points: { today: p.today_points, week: p.week, balance: p.balance, lifetime: p.lifetime, level: p.level, level_progress: p.level_progress, level_needs: p.level_needs, per_day: p.per_day.map((d) => d.points) },
    todo, events, month: { first: m0, counts },
    goals: (p.goals || []).map((g) => ({ name: g.name, level: g.level, level_name: g.level_name || null, next_name: g.next_name || null, progress: g.level_progress, needs: g.level_needs, week: g.week, score: g.score })),
    habits: p.habits.map((h) => ({ name: h.name, count: h.count, target: h.target, period: h.period, streak: h.streak, best: h.best, at_risk: !!h.at_risk, needed: h.needed })),
    rewards: p.rewards.map((r) => ({ name: r.name, cost: r.cost ?? null, can_claim: !!r.can_claim })),
    people: [me, ...friends].sort((a, b) => b.week - a.week),
    special: special.slice(0, 12),
    pages: [...new Set(all.items.flatMap((x) => (x.tags || []).map(top)).concat(Object.keys(cfg).map(top)))].filter((t) => t !== 'places' && !archivedBy(cfg, t)).sort().map((t) => ({ tag: t, label: tagLabel(t), color: tagColor(t) })),
  };
  if (sp.tag) {
    const t = String(sp.tag).trim();
    const tl = t.toLowerCase();
    const real = out.pages.find((x) => x.tag.toLowerCase() === tl || x.label.toLowerCase() === tl)?.tag || t;
    const under = (x) => (x.tag || '') && (x.tag === real || x.tag.startsWith(real + '/'));
    const evs = rangeRows(all.items, today, addDay(today, 30), { kind: 'event', tag: real }).filter((r) => !(r.start.slice(0, 10) === today && !r.all_day && (r.end || r.start).slice(11, 16) <= hm))
      .slice(0, 20).map((r) => ({ ref: r.ref, title: r.title, start: r.start, end: r.end, all_day: !!r.all_day, color: color(r), location: r.fields?.location || null }));
    const tasks = [...overdue, ...soon].filter(under);
    const later = rangeRows(all.items, addDay(today, 14), addDay(today, 60), { kind: 'task', tag: real }).filter((r) => !r.done).map((r) => ({ ref: r.ref, title: r.title, due: r.due, late: false, color: color(r), tag: r.tags?.[0] || null }));
    const ps = new Set();
    out.page = { tag: real, label: tagLabel(real), color: tagColor(real), why: cfg[real]?.why || null, todo: [...tasks, ...later].filter((x) => !ps.has(x.ref) && ps.add(x.ref)).slice(0, 20), events: evs };
  }
  return out;
}
