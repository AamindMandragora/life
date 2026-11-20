import { heat, btn } from './kit.js';
export const meta = { title: 'Training', area: 'gym' };
// Last 10 weeks of workouts as a heatmap, this week's count, and a one-tap home walk.
export function render(el, c) {
  const t = c.today(), ws = c.weekStart(t), start = c.addDays(ws, -63);
  const lifts = c.of('lift');
  const byDay = new Map();
  for (const l of lifts) byDay.set(l.date, [...(byDay.get(l.date) || []), l]);
  const days = Array.from({ length: 70 }, (_, i) => { const d = c.addDays(start, i); const ls = byDay.get(d) || []; return { v: d > t ? 0 : Math.min(1, ls.length), label: `${c.fmtDate(d)}: ${ls.map((l) => l.title).join(', ') || 'rest'}` }; });
  const week = new Set(lifts.filter((l) => l.date >= ws).map((l) => l.date)).size;
  const walked = lifts.some((l) => l.date === t && l.data?.session === 'W');
  el.innerHTML = `<div class="w-top"><b class="w-big">${week}<small> / 4</small></b><span>sessions this week</span></div>${heat(days)}<div class="w-acts">${walked ? '<span class="chip ok">Walked today</span>' : btn('Log a 1-hour walk', 'walk')}</div>`;
  el.onclick = async (e) => {
    if (e.target.closest('[data-w-act=walk]')) {
      await c.life.create({ type: 'log', form: 'lift', title: 'Walk', date: t, tags: ['gym'], data: { session: 'W', sets: { Walk: '60 min' } } });
      c.toast('Logged a 1-hour walk'); await c.refresh();
    }
  };
}
