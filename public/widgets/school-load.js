import { bars, ymdLabel } from './kit.js';
export const meta = { title: 'Workload', area: 'school' };
// What's due over the next two weeks, per day, and how much of it already has time planned.
export function render(el, c) {
  const t = c.today();
  const open = c.items.filter((x) => x.type === 'task' && x.status !== 'done' && x.date && (x.tags || []).some((g) => g === 'school' || g.startsWith('school/')));
  const vals = Array.from({ length: 14 }, (_, i) => { const d = c.addDays(t, i); return { v: open.filter((x) => x.date.slice(0, 10) === d).length, label: ymdLabel(d), hi: i < 7 }; });
  const soon = open.filter((x) => x.date.slice(0, 10) <= c.addDays(t, 7));
  const planned = soon.filter((x) => c.app.planned(x.id)).length;
  const late = open.filter((x) => x.date.slice(0, 10) < t).length;
  el.innerHTML = `<div class="w-top"><b class="w-big">${soon.length}<small> due in 7 days</small></b><span>${planned} have time planned${late ? ` · ${late} overdue` : ''}</span></div>${bars(vals)}
`;
}
