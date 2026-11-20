export const meta = { title: 'Coming up', area: 'jobs' };
// Chats, OAs and interviews ahead, with prep status, then the next people in the DM queue.
export function render(el, c) {
  const t = c.today();
  const evs = c.items.filter((x) => ['chat', 'interview'].includes(x.form) && x.status !== 'done' && x.date && x.date.slice(0, 10) >= t)
    .concat(c.items.filter((x) => x.form === 'application' && x.status === 'oa' && x.date && x.date.slice(0, 10) >= t))
    .sort((a, b) => a.date.localeCompare(b.date)).slice(0, 4);
  const prep = (x) => c.app.prepOf(x.id);
  const dms = c.items.filter((x) => x.type === 'task' && /^DM /.test(x.title) && x.status !== 'done' && x.date && x.date.slice(0, 10) > t).sort((a, b) => a.date.localeCompare(b.date)).slice(0, 3);
  el.innerHTML = `${evs.length ? `<div class="w-list">${evs.map((x) => { const p = prep(x); return `<div class="wl" data-act="edit" data-id="${x.id}"><span class="wl-d">${c.esc(c.fmtDate(x.date))}</span><b>${c.esc(x.title)}</b><span class="wl-s">${x.form === 'application' ? 'OA due' : x.form === 'chat' ? 'chat' : c.esc(x.data?.type || 'interview')}${p.length ? ` · prep ${p.filter((q) => q.status === 'done').length}/${p.length}` : ''}</span></div>`; }).join('')}</div>` : '<p class="w-muted">Nothing booked.</p>'}
    ${dms.length ? `<p class="w-k">Next DMs</p><div class="w-list">${dms.map((x) => `<div class="wl" data-act="edit" data-id="${x.id}"><span class="wl-d">${c.esc(c.fmtDate(x.date).split(' ')[0])}</span><b>${c.esc(x.title.replace(/^DM /, ''))}</b></div>`).join('')}</div>` : ''}`;
}
