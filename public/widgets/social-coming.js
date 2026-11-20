export const meta = { title: 'Coming up', area: 'social' };
// Social plans over the next two weeks (calls, hangouts, events).
export function render(el, c) {
  const t = c.today();
  const occ = c.app.occurrences((x) => (x.tags || []).some((g) => g === 'social' || g.startsWith('social/')), t, c.addDays(t, 14));
  const uniq = [];
  for (const o of occ) if (!uniq.some((u) => u.title === o.title) || uniq.filter((u) => u.title === o.title).length < 1) uniq.push(o);
  el.innerHTML = uniq.length ? `<div class="w-list">${uniq.slice(0, 5).map((o) => `<div class="wl" data-act="edit" data-id="${o.id}"><span class="wl-d">${c.esc(c.fmtDate(o.start))}</span><b>${c.esc(o.title)}</b><span class="wl-s">${o.repeat ? c.esc(o.repeat) : ''}</span></div>`).join('')}</div>` : '<p class="w-muted">Nothing planned. Who haven\'t you seen in a while?</p>';
}
