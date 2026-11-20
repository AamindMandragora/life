export const meta = { title: 'Progress', area: 'projects' };
// Done vs open tasks per active project.
export function render(el, c) {
  const ps = c.of('project').filter((p) => p.status === 'active' || p.status === 'pr-open');
  const rows = ps.map((p) => { const ks = c.app.childTasks(p.id); const d = ks.filter((k) => k.status === 'done').length; return { p, d, n: ks.length }; }).sort((a, b) => b.n - a.n);
  el.innerHTML = rows.length ? `<div class="funnel">${rows.map((r) => `<div class="fn-r" data-act="open" data-id="${r.p.id}"><span>${c.esc(r.p.title)}</span><i style="width:${r.n ? Math.max(3, (r.d / r.n) * 100) : 3}%"></i><b>${r.d}/${r.n}</b></div>`).join('')}</div>` : '<p class="w-muted">No active projects.</p>';
}
