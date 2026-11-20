import { line } from './kit.js';
export const meta = { title: 'Weight', area: 'gym' };
export function render(el, c) {
  const ws = c.of('weigh').filter((w) => w.data?.lbs).sort((a, b) => a.date.localeCompare(b.date));
  const pts = ws.map((w) => ({ x: Date.parse(w.date), y: Number(w.data.lbs) }));
  const last = pts.at(-1)?.y, first = pts[0]?.y;
  el.innerHTML = `<div class="w-top"><b class="w-big">${last ?? '—'}<small> lb</small></b><span>${pts.length > 1 ? `${(first - last).toFixed(1)} lb since ${c.fmtDate(ws[0].date)}` : 'log weigh-ins to see a trend'}</span></div>
    ${line(pts) || '<div class="w-empty"></div>'}
    <form class="w-form"><input name="lbs" type="number" step="0.1" inputmode="decimal" placeholder="Today's weight" aria-label="Weight in lb"><button class="btn sm">Log</button></form>`;
  el.querySelector('form').onsubmit = async (e) => {
    e.preventDefault();
    const v = Number(new FormData(e.target).get('lbs'));
    if (!v) return;
    await c.life.create({ type: 'log', form: 'weigh', title: `${v} lb`, date: c.today(), tags: ['gym'], data: { lbs: v } });
    c.toast(`Logged ${v} lb`); await c.refresh();
  };
}
