export const meta = { title: 'I just cooked', area: 'food' };
// Pick the recipe you made: it counts the cook, marks the pantry items you used up, and can log a serving.
export function render(el, c) {
  const meals = c.of('meal').sort((a, b) => (b.data?.last_cooked || '').localeCompare(a.data?.last_cooked || '') || a.title.localeCompare(b.title));
  const sel = c.state.cooked && meals.find((m) => m.id === c.state.cooked) || null;
  const used = sel ? (sel.data.ingredients || []).map((ing) => ({ ing, p: c.app.pantryFor(ing) })).filter((x) => x.p) : [];
  el.innerHTML = `<select class="w-sel" aria-label="Recipe"><option value="">Choose a recipe…</option>${meals.map((m) => `<option value="${m.id}" ${sel?.id === m.id ? 'selected' : ''}>${c.esc(m.title)}</option>`).join('')}</select>
    ${sel ? `<p class="w-k">Used up from the pantry</p>
      <div class="w-checks">${used.length ? used.map((x) => `<label><input type="checkbox" data-pid="${x.p.id}">${c.esc(x.p.title)}</label>`).join('') : '<span class="w-muted">None of its ingredients are tracked on hand.</span>'}</div>
      <label class="w-line"><input type="checkbox" class="w-log" ${sel.data.kcal ? 'checked' : 'disabled'}>Log a serving${sel.data.kcal ? ` (${sel.data.kcal} kcal)` : ''}</label>
      <button class="btn sm w-go">Save</button>` : '<p class="w-muted">Updates what you have on hand after you cook.</p>'}`;
  el.querySelector('.w-sel').onchange = (e) => { c.state.cooked = e.target.value || null; render(el, c); };
  const go = el.querySelector('.w-go');
  if (go) go.onclick = async () => {
    const out = [...el.querySelectorAll('[data-pid]:checked')].map((x) => x.dataset.pid);
    await c.life.update(sel.id, { data: { cooked: (sel.data.cooked || 0) + 1, last_cooked: c.today() } });
    for (const id of out) await c.life.update(id, { status: 'out' });
    if (el.querySelector('.w-log')?.checked) await c.app.logFood({ meal: sel.id });
    c.state.cooked = null;
    c.toast(`Cooked ${sel.title}${out.length ? ` · ${out.length} used up` : ''}`); await c.refresh();
  };
}
