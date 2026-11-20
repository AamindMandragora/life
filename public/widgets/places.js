export const meta = { title: 'Places', area: '' };
// The places this area uses, with live travel time from where you are, open/closed now, and directions.
export function render(el, c) {
  const ps = c.app.placesFor(c.area);
  const now = c.app.now();
  if (!ps.length) { el.innerHTML = `<p class="w-muted">No places yet for this area.</p><div class="w-acts"><a class="btn sm ghost" href="#/places">All places</a></div>`; return; }
  el.innerHTML = `<div class="w-places">${ps.map((p) => {
    const o = c.app.openAt(p.title, now), h = c.app.hoursToday(p), t = c.app.placeTime(p);
    return `<div class="wp"><div class="wp-m"><b>${c.esc(p.title)}</b>${o === true ? '<span class="chip ok">open</span>' : o === false ? '<span class="chip late">closed</span>' : ''}<span class="wp-s">${c.esc([t || 'finding your location…', h && `today ${h}`].filter(Boolean).join(' · '))}</span></div><a class="btn sm ghost" href="${c.esc(c.app.directions(p))}" target="_blank" rel="noopener">Go</a></div>`;
  }).join('')}</div><div class="w-acts"><a class="btn sm ghost" href="#/places">All places</a></div>`;
}
