import { bars, btn, ymdLabel } from './kit.js';
export const meta = { title: 'Eating', area: 'food' };
// Calories for the last 7 days against the target, protein today, and one-tap repeats of recent meals.
export function render(el, c) {
  const t = c.today(), tg = c.targets();
  const kcal = (d) => c.of('food').filter((f) => f.date?.slice(0, 10) === d).reduce((n, f) => n + (Number(f.data?.kcal) || 0) * (Number(f.data?.servings) || 1), 0);
  const _prot = c.of('food').filter((f) => f.date?.slice(0, 10) === t).reduce((n, f) => n + (Number(f.data?.protein) || 0) * (Number(f.data?.servings) || 1), 0);
  const vals = Array.from({ length: 7 }, (_, i) => { const d = c.addDays(t, i - 6); const v = Math.round(kcal(d)); return { v, label: ymdLabel(d), hi: d === t, c: v > tg.kcal ? 'var(--late)' : null }; });
  const recent = [];
  for (const f of c.of('food').sort((a, b) => b.date.localeCompare(a.date))) if (f.data?.kcal && !recent.some((r) => r.title === f.title) && recent.length < 3) recent.push(f);
  const logged = vals.slice(0, -1).filter((x) => x.v > 0);
  const avg = logged.length ? Math.round(logged.reduce((n, x) => n + x.v, 0) / logged.length) : null;
  el.innerHTML = `<div class="w-top"><b class="w-big">${avg ?? '—'}<small> kcal / day</small></b><span>${avg ? `average over ${logged.length} logged day${logged.length > 1 ? 's' : ''} · target ${tg.kcal}` : 'nothing logged in the last 6 days'}</span></div>
    ${bars(vals, { target: tg.kcal })}
    <div class="w-acts">${recent.map((f, i) => btn(`+ ${c.esc(f.title)} <small>${f.data.kcal}</small>`, 'again', `data-i="${i}"`)).join('')}</div>`;
  el.onclick = async (e) => {
    const b = e.target.closest('[data-w-act=again]');
    if (!b) return;
    const f = recent[Number(b.dataset.i)];
    const { kcal: k, protein, carbs, fat } = f.data;
    await c.life.eat(f.title, { kcal: k, protein, carbs, fat });
    c.toast(`Logged ${f.title}`); await c.refresh();
  };
}
