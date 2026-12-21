// Sharing a page or a saved view with friends, and opening one a friend shared with you (read-only).
import { S, $, esc, toast, api, reindex } from '/ui.js';
import { tagPage } from '/pages.js';
import { renderView, DEFAULT_VIEW } from '/views.js';
import { foreignSheet } from '/together.js';

export async function refreshShares() { S.shares = await api('shares').catch(() => S.shares || { out: [], in: [] }); return S.shares; }

// Who can see this page or view: one switch per friend.
export function shareDialog(kind, ref, label) {
  const d = $('#sheet');
  const draw = () => {
    const out = (S.shares?.out || []).filter((s) => s.kind === kind && s.ref === ref);
    const friends = S.friends || [];
    d.innerHTML = `<div class="sheet"><div class="sh-top"><b>Share ${esc(label)}</b><span class="grow"></span><button class="x big" data-close>×</button></div>
      ${friends.length ? `<p class="muted small">Friends you share with can open it from their sidebar. They can look, not edit.${kind === 'tag' ? ' Sharing a private page shares it anyway, except items you marked private.' : ''}</p>
      <div class="list">${friends.map((f) => { const s = out.find((x) => x.to.id === f.id); return `<label class="trow"><input type="checkbox" class="cb" data-share="${f.id}" ${s ? 'checked' : ''} ${s ? `data-sid="${s.id}"` : ''}><span class="grow">${esc(f.name)}</span><span class="muted small">@${esc(f.handle || '')}</span></label>`; }).join('')}</div>`
      : '<p class="muted">Add a friend first (Together → Friends), then you can share with them.</p>'}</div>`;
  };
  draw();
  d.onclick = (e) => { if (e.target === d || e.target.closest('[data-close]')) d.close(); };
  d.onchange = async (e) => {
    const c = e.target.closest('[data-share]');
    if (!c) return;
    try {
      if (c.checked) await api('shares', { method: 'POST', body: { kind, ref, to: c.dataset.share } });
      else await api('shares/' + c.dataset.sid, { method: 'DELETE' });
      await refreshShares(); draw();
    } catch (err) { toast(err.message); c.checked = !c.checked; }
  };
  if (!d.open) d.showModal();
}

// A friend's items stand in for yours while the normal page and view renderers draw them.
let mine = null;
function swapIn(d) { if (mine) return; mine = { items: S.items, rels: S.rels, tags: S.tags }; Object.assign(S, { items: d.items, rels: d.rels, tags: { ...S.tags, ...d.tags } }); reindex(); }
function swapOut() { if (!mine) return; Object.assign(S, mine); mine = null; reindex(); }
function asOwner(d, fn) { swapIn(d); try { return fn(); } finally { swapOut(); } }

export async function sharedPage(root, id) {
  root.innerHTML = '<div class="page"><p class="muted">Loading…</p></div>';
  let d;
  try { d = await api('shares/' + encodeURIComponent(id)); } catch (e) { root.innerHTML = `<div class="page narrow"><p class="warn">${esc(e.message)}</p></div>`; return; }
  const who = d.share.owner.name;
  const byId = new Map(d.items.map((x) => [x.id, { ...x, _whoName: who }]));
  root.innerHTML = `<div class="shared-wrap"><div class="shared-note">Shared by <b>${esc(who)}</b> · read-only</div><div class="shared-body"></div></div>`;
  const body = root.querySelector('.shared-body');
  const draw = () => asOwner(d, () => (d.share.kind === 'tag' ? tagPage(body, d.share.ref) : renderView(body, { ...DEFAULT_VIEW, ...d.config }, { saved: null })));
  const fixTitle = () => { const h = d.share.kind === 'view' && body.querySelector('.vhead h1'); if (h) h.textContent = d.share.name; };
  draw(); fixTitle();
  for (const ev of ['change', 'input']) body.addEventListener(ev, (e) => { if (e.target.closest('[data-vset], [data-vcol], input[type=search]')) { swapIn(d); setTimeout(() => { swapOut(); fixTitle(); }); } }, true);
  // Clicks: items open read-only; view controls (sort, layout) redraw with the friend's items; nothing writes.
  body.addEventListener('click', (e) => {
    const ref = e.target.closest('[data-ref], a[href^="#/i/"]');
    const vact = e.target.closest('[data-vact]');
    if (vact) { swapIn(d); setTimeout(() => { swapOut(); fixTitle(); }); return; } // the view's own handler redraws, with their items
    if (e.target.closest('[data-act=new], [data-act=tagcfg], [data-act=share], [data-act=done], .cb')) { e.preventDefault(); e.stopPropagation(); return; }
    if (ref) {
      e.preventDefault(); e.stopPropagation();
      const [rid, occ] = (ref.dataset.ref || ref.getAttribute('href').slice(4)).split('@');
      const x = byId.get(rid);
      if (x) foreignSheet(x, occ);
    }
  }, true);
}
