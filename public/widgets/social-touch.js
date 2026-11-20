import { btn } from './kit.js';
export const meta = { title: 'Keeping in touch', area: 'social' };
// Days since you last talked to each friend, longest first, with quick check-ins.
export function render(el, c) {
  const t = c.today();
  const since = (f) => (f.data?.last ? Math.round((Date.parse(t) - Date.parse(f.data.last)) / 864e5) : null);
  const fs = c.of('friend').sort((a, b) => (since(b) ?? 999) - (since(a) ?? 999)).slice(0, 6);
  const max = Math.max(7, ...fs.map((f) => since(f) ?? 0));
  el.innerHTML = fs.length ? `<div class="funnel">${fs.map((f) => { const s = since(f); return `<div class="fn-r"><span>${c.esc(f.title.split(' ')[0])}</span><i style="width:${s == null ? 100 : Math.max(3, (s / max) * 100)}%;${s == null || s > 14 ? 'background:var(--late)' : ''}"></i><b>${s == null ? '—' : s + 'd'}</b></div>`; }).join('')}</div>
    <div class="w-acts">${fs.slice(0, 2).map((f) => btn(`Texted ${c.esc(f.title.split(' ')[0])}`, 'text', `data-fid="${f.id}"`)).join('')}</div>` : '<p class="w-muted">Add friends to see who you haven\'t talked to in a while.</p>';
  el.onclick = async (e) => {
    const b = e.target.closest('[data-w-act=text]');
    if (!b) return;
    await c.app.checkin(b.dataset.fid, 'text'); await c.refresh();
  };
}
