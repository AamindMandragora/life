// One day's agenda, computed on the server for the REST API (/api/v2/day), MCP get_day and the CLI.
import { formKey, isDone, occurrences, isTimed, dowOf, calorieTargets, foodTotals, addDay, weekStartOf } from '../public/model.js';
import { context } from './reminders.js';

const slim = (e) => ({ id: e.id, type: e.type, form: e.form, title: e.title, status: e.status, date: e.date, minutes: e.minutes, tags: e.tags, notes: e.notes || undefined });

export function calories(all, day) {
  const weighs = all.entries.filter((e) => e.form === 'weigh' && e.data?.lbs).sort((a, b) => a.date.localeCompare(b.date));
  const tg = calorieTargets(all.settings?.profile, weighs.at(-1)?.data.lbs);
  const t = foodTotals(all.entries, day);
  const week = [];
  for (let i = 6; i >= 0; i--) { const d = addDay(day, -i); week.push({ date: d, kcal: foodTotals(all.entries, d).kcal }); }
  const logged = week.filter((w) => w.kcal > 0 && w.date < day); // complete days only
  const avg = logged.length ? Math.round(logged.reduce((n, w) => n + w.kcal, 0) / logged.length) : null;
  return {
    date: day, kcal: t.kcal, protein: t.protein, carbs: t.carbs, fat: t.fat, target_kcal: tg.kcal, target_protein: tg.protein, target_carbs: tg.carbs, target_fat: tg.fat, remaining_kcal: tg.kcal - t.kcal,
    maintenance_kcal: tg.tdee, avg_kcal_7d: avg, est_loss_lb_per_week: avg && tg.tdee && logged.length >= 2 ? Math.round(((tg.tdee - avg) * 7 / 3500) * 10) / 10 : null,
    items: t.items.map((l) => ({ id: l.id, title: l.title, at: l.date, kcal: l.data.kcal, protein: l.data.protein, carbs: l.data.carbs, fat: l.data.fat, notes: l.notes || undefined })),
    week,
  };
}

export function dayAgenda(all, day, nowLocal) {
  const cx = context(all);
  const { forms } = cx;
  const today = nowLocal.slice(0, 10);
  const hang = (o, type) => cx.L.inOcc(o.e.id, type, o.recurring ? o.key : null).map((l) => cx.byId.get(l.from_id)).filter((t) => t && t.type === 'task').map((t) => ({ id: t.id, title: t.title, done: isDone(t, forms) }));
  const events = occurrences(all.entries, day, day, forms).filter((o) => !(o.e.type === 'task' && cx.coverOf(o.e, o.key).length)).map((o) => ({
    id: o.e.id, occurrence: o.recurring ? o.key : undefined, type: o.e.type, form: o.e.form, title: cx.label(o.e), start: o.start, end: o.end, actual_min: o.e.data?.actual ?? undefined, location: o.location || undefined,
    done: o.done || (!o.recurring && isDone(o.e, forms)), tags: o.e.tags, recurring: o.recurring || undefined,
    before: cx.prepOpen(o.e.id, o.recurring ? o.key : null).map((t) => t.title), notes: o.e.notes || undefined,
    linked: Object.fromEntries(['before', 'during', 'after'].map((k) => [k, hang(o, k)]).filter(([, v]) => v.length)),
  })).map((x) => ({ ...x, before: x.before.length ? x.before : undefined, linked: Object.keys(x.linked).length ? x.linked : undefined }));
  const dated = all.entries.filter((e) => e.type !== 'event' && e.type !== 'log' && e.date && !e.rrule && !['friend', 'shop', 'place', 'plan'].includes(formKey(e)));
  const due = dated.filter((e) => e.date.slice(0, 10) === day).sort((a, b) => a.date.localeCompare(b.date)).map((e) => ({ ...slim(e), done: isDone(e, forms), before_for: cx.L.out(e.id, 'before').map((l) => cx.byId.get(l.to_id) && (cx.byId.get(l.to_id).title + (l.to_occ ? ` (${l.to_occ})` : ''))).filter(Boolean)[0] }));
  const overdue = day === today ? dated.filter((e) => e.date.slice(0, 10) < day && !isDone(e, forms) && !['pantry', 'goal'].includes(formKey(e))).map(slim) : [];
  const friends = all.entries.filter((e) => e.form === 'friend' && e.date && e.date.slice(0, 10) <= day).map((f) => ({ id: f.id, title: `${f.data.action || 'Check in with'} ${f.title}`, at: f.data.time || null, every: f.data.every }));
  const cal = Object.entries(all.settings || {}).filter(([k]) => k.startsWith('pushcal:')).flatMap(([k, v]) => (v?.events || []).filter((e) => e.start.slice(0, 10) === day).map((e) => ({ calendar: k.slice(8), ...e })));
  const someday = day === today ? all.entries.filter((e) => e.type === 'task' && !e.form && !e.date && !isDone(e, forms)).map(slim) : [];
  const c = calories(all, day);
  return {
    now: nowLocal, date: day, weekday: dowOf(day),
    events, due, overdue, someday,
    friend_checkins: friends, calendar_events: cal,
    calories: { eaten: c.kcal, target: c.target_kcal, protein: c.protein, protein_target: c.target_protein, carbs: c.carbs, carbs_target: c.target_carbs, fat: c.fat, fat_target: c.target_fat },
    note: 'Google/Outlook ICS calendars are only loaded in the app; pushed calendars are included.',
  };
}
export { weekStartOf, isTimed };
