import { btn } from './kit.js';
export const meta = { title: 'Next steps', area: 'projects' };
// The next open task in each active project, with one tap to give it time.
export function render(el, c) {
  const ps = c.of('project').filter((p) => p.status === 'active');
  const rows = ps.map((p) => ({ p, k: c.app.childTasks(p.id).filter((k) => k.status !== 'done').sort((a, b) => (a.date || '9').localeCompare(b.date || '9'))[0] })).filter((r) => r.k);
  el.innerHTML = rows.length ? `<div class="w-list">${rows.map((r) => `<div class="wl" data-id="${r.k.id}"><span class="wl-d">${c.esc(r.p.title)}</span><b data-act="edit">${c.esc(r.k.title)}</b><span class="wl-s">${r.k.date ? 'due ' + c.esc(c.fmtDate(r.k.date)) : 'no date'}${c.app.planned(r.k.id) ? ' · planned' : ''}</span>${c.app.planned(r.k.id) ? '' : btn('Schedule', 'x', 'data-act="schedOne"')}</div>`).join('')}</div>` : '<p class="w-muted">Every active project is out of open tasks. Add the next step.</p>';
}
