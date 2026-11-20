export const meta = { title: 'Classes', area: 'school' };
// Today's and tomorrow's class meetings with where they are and the next thing due for each course.
export function render(el, c) {
  const t = c.today();
  const days = [t, c.addDays(t, 1)];
  const occ = days.flatMap((d) => c.app.classesOn(d).map((o) => ({ ...o, d })));
  el.innerHTML = occ.length ? `<div class="w-list">${occ.map((o) => `<div class="wl" data-act="edit" data-id="${o.id}"><span class="wl-d">${o.d === t ? 'Today' : 'Tmrw'} ${c.esc(o.time)}</span><b>${c.esc(o.title)}</b><span class="wl-s">${c.esc([o.where, o.next && `next: ${o.next}`].filter(Boolean).join(' · '))}</span></div>`).join('')}</div>` : '<p class="w-muted">No classes today or tomorrow.</p>';
}
