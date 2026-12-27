// Widgets: small HTML programs that run in a sandboxed frame and talk to Life through a postMessage bridge.
// Inside a widget, the global "life" has:
//   life.items(filter)            items matching a filter ({kind, tag, q, open, from, to, ...})
//   life.range(from, to, filter)  occurrences in a window (repeating items expanded)
//   life.today()                  'YYYY-MM-DD'
//   life.get(id) / life.create(item) / life.update(id, patch) / life.done(ref, undo) / life.remove(id)
//   life.relate(from, to, type) / life.open(id) / life.setting(key) / life.save(key, value)
//   life.together()               you and each friend: [{id, name, me, items}] (for competitive widgets)
//   life.on('change', fn)         re-run when data changes
import { S, live, $, $$, esc, toast, api, createItem, patchItem, deleteItem, toggleDone, addRel, loadAll, today, saveSetting, ask } from '/ui.js';
import { matches, occurrences } from '/core.js';
import { openSheet } from '/sheet.js';
import { GALLERY } from '/gallery.js';

const PRELUDE = `<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Instrument+Serif&family=Inter:wght@400;500;600;700&display=swap"><style>
:root{color-scheme:light dark;--ink:#0b0b0f;--ink-2:#6b6b76;--ink-3:#a3a3ad;--line:#e6e6ea;--rule:#0b0b0f;--bg:transparent;--accent:#5b2bff;--hi:#e6ddff;--serif:"Instrument Serif",Georgia,serif;font:14px/1.45 "Inter",-apple-system,"Segoe UI",sans-serif;font-variant-numeric:tabular-nums;color:var(--ink)}
@media (prefers-color-scheme:dark){:root{--ink:#f1f1f4;--ink-2:#9a9aa6;--ink-3:#5d5d68;--line:#24242a;--rule:#f1f1f4;--accent:#8a6bff;--hi:#2e2160}}
body{margin:0;padding:12px 0;background:var(--bg)} a{color:var(--accent)} input,select,textarea{font:inherit;color:inherit;background:transparent;border:0;border-bottom:1px solid var(--line);border-radius:0;padding:5px 2px;outline:none;min-width:0} input:focus,select:focus,textarea:focus{border-bottom-color:var(--ink)} input::placeholder{color:var(--ink-3)} button{font:inherit;border:1px solid var(--line);background:transparent;color:inherit;border-radius:2px;padding:4px 10px;cursor:pointer} button:hover{border-color:var(--ink)}
.muted{color:var(--ink-2)} .big{font:400 48px/1 var(--serif);letter-spacing:-.02em} h1,h2,h3{margin:0 0 10px;font:650 11.5px/1.4 "Inter",sans-serif;text-transform:uppercase;letter-spacing:.08em}
</style><script>
(() => {
  let n = 0; const wait = new Map(); const subs = [];
  addEventListener('message', (e) => {
    const m = e.data || {};
    if (m.type === 'res' && wait.has(m.id)) { const [ok, no] = wait.get(m.id); wait.delete(m.id); m.error ? no(new Error(m.error)) : ok(m.result); }
    if (m.type === 'change') subs.forEach((f) => { try { f(); } catch (err) { console.error(err); } });
  });
  const call = (method, ...args) => new Promise((ok, no) => { const id = ++n; wait.set(id, [ok, no]); parent.postMessage({ type: 'call', id, method, args }, '*'); });
  window.life = new Proxy({ on: (ev, f) => { if (ev === 'change') subs.push(f); } }, { get: (t, k) => t[k] || ((...a) => call(k, ...a)) });
  const size = () => parent.postMessage({ type: 'size', h: document.documentElement.scrollHeight }, '*');
  new ResizeObserver(size).observe(document.documentElement);
  addEventListener('load', size);
  addEventListener('error', (e) => { document.body.insertAdjacentHTML('beforeend', '<pre style="color:#e5534b;white-space:pre-wrap">' + String(e.message).replace(/</g, '&lt;') + '</pre>'); });
})();
<\/script>`;

export const STARTER = `<h3>Due this week</h3>
<div id="list" class="muted">Loading…</div>
<script>
async function draw() {
  const t = await life.today();
  const end = new Date(t); end.setDate(end.getDate() + 7);
  const rows = await life.range(t, end.toISOString().slice(0, 10), { kind: 'task' });
  const open = rows.filter((r) => !r.done);
  document.getElementById('list').innerHTML = open.length
    ? open.map((r) => '<div><button data-ref="' + r.ref + '">✓</button> ' + r.title + ' <span class="muted">' + r.due.slice(5, 10) + '</span></div>').join('')
    : 'Nothing due. Nice.';
}
document.addEventListener('click', async (e) => { const b = e.target.closest('[data-ref]'); if (b) await life.done(b.dataset.ref); });
life.on('change', draw);
draw();
<\/script>`;

const frames = new Map(); // window -> widget id
const plain = (x) => JSON.parse(JSON.stringify(x));
const METHODS = {
  items: (f = {}) => plain(live(f.tag).filter((x) => matches(x, f, today()))),
  range: (from, to, f = {}) => occurrences(live(f.tag).filter((x) => x.kind !== 'info' && matches(x, { kind: f.kind, tag: f.tag, q: f.q })), from, to || from)
    .map((o) => ({ ref: o.ref, id: o.x.id, occ: o.key, kind: o.x.kind, title: o.x.title, start: o.x.kind === 'event' ? o.start : null, end: o.end, due: o.x.kind === 'task' ? o.start : null, all_day: o.allDay, done: o.done, tags: o.x.tags, fields: o.x.fields })),
  today: () => today(),
  get: (id) => plain(S.byId.get(id) || null),
  rels: () => plain(S.rels),
  tags: () => plain(S.tags),
  create: async (x) => plain(await createItem(x)),
  update: async (id, p) => plain(await patchItem(id, p)),
  done: async (ref, undo = false) => plain(await toggleDone(ref, !undo)),
  remove: async (id) => { if (!(await ask('A widget wants to delete "' + (S.byId.get(id)?.title || id) + '". Allow?', 'Allow'))) throw new Error('cancelled'); await deleteItem(id); return true; },
  relate: async (from, to, type, occ) => plain(await addRel(from, to, type, occ)),
  open: (id) => { const x = S.byId.get(String(id).split('@')[0]); if (x) openSheet({ item: x, occ: String(id).split('@')[1] }); return true; },
  newItem: (prefill = {}) => { openSheet({ kind: prefill.kind || 'task', prefill }); return true; },
  setting: (key) => plain(S.settings['w:' + key] ?? null),
  save: async (key, value) => { await saveSetting('w:' + key, value); return true; },
  together: async () => plain((await api('together')).people.map((p) => ({ id: p.id, name: p.name, me: p.me, items: p.items }))),
  refresh: async () => { await loadAll(); window.dispatchEvent(new Event('life:changed')); return true; },
};
const WRITES = new Set(['create', 'update', 'done', 'remove', 'relate', 'save']);

window.addEventListener('message', async (e) => {
  const wid = frames.get(e.source);
  if (!wid) return;
  const m = e.data || {};
  if (m.type === 'size') { for (const f of $$('iframe.wframe')) if (f.contentWindow === e.source && !f.dataset.fixed) f.style.height = Math.min(900, Math.max(40, m.h)) + 'px'; return; }
  if (m.type !== 'call') return;
  const fn = METHODS[m.method];
  let result, error;
  try { if (!fn) throw new Error('No life.' + m.method); result = await fn(...(m.args || [])); } catch (err) { error = err.message; }
  e.source.postMessage({ type: 'res', id: m.id, result, error }, '*');
  if (!error && WRITES.has(m.method)) window.dispatchEvent(new Event('life:changed'));
});
export function notifyWidgets() { for (const w of frames.keys()) try { w.postMessage({ type: 'change' }, '*'); } catch {} }

export function widgetFrame(w) {
  const h = Number(w.config?.height) || 0;
  return `<section class="widget" data-wid="${w.id}"><div class="w-h"><b>${esc(w.name)}</b><a class="muted small" href="#/widgets/${w.id}">Edit</a></div><iframe class="wframe" sandbox="allow-scripts allow-forms" data-wid="${w.id}" ${h ? `data-fixed="1" style="height:${h}px"` : ''} title="${esc(w.name)}"></iframe></section>`;
}
// Fills every widget iframe under root (call after inserting widgetFrame html).
export function mountWidgets(root) {
  for (const f of $$('iframe.wframe', root)) {
    const w = S.widgets.find((x) => x.id === f.dataset.wid) || (f.dataset.wid === 'preview' ? { id: 'preview', code: f.dataset.code || '' } : null);
    if (!w) continue;
    f.srcdoc = PRELUDE + w.code;
    f.addEventListener('load', () => frames.set(f.contentWindow, w.id), { once: true });
    frames.set(f.contentWindow, w.id);
  }
  // Forget frames that left the page.
  for (const [win] of frames) if (![...document.querySelectorAll('iframe.wframe')].some((f) => f.contentWindow === win)) frames.delete(win);
}
export const widgetsFor = (place) => S.widgets.filter((w) => (w.config?.place || 'home') === place);

export function widgetsPage(root) {
  const list = S.widgets.map((w) => `<a class="trow" href="#/widgets/${w.id}"><span class="grow">${esc(w.name)}</span><span class="muted small">${esc(placeLabel(w.config?.place))}</span></a>`).join('');
  root.innerHTML = `<div class="page narrow"><div class="ph"><h1>Widgets</h1><span class="grow"></span><a class="btn primary sm" href="#/widgets/new">+ New widget</a></div>
    <p class="muted">A widget is a small HTML page with a script. It runs sandboxed and reads and writes your items through <code>life.*</code> (see <a href="/api.md" target="_blank">the API</a>). Put it on Today or on a tag page.</p>
    <div class="list">${list || '<p class="muted">No widgets yet.</p>'}</div>
    <h2 class="sub" style="margin-top:34px">Starters</h2><p class="muted small">Add one to Today, then change it however you like.</p>
    <div class="list">${GALLERY.map((g, i) => `<div class="trow"><span class="grow"><b>${esc(g.name)}</b><br><span class="muted small">${esc(g.about)}</span></span>${S.widgets.some((w) => w.name === g.name) ? '<span class="muted small">Added</span>' : `<button class="btn sm" data-act="w-starter" data-i="${i}">Add</button>`}</div>`).join('')}</div></div>`;
}
export async function addStarter(i) {
  const g = GALLERY[Number(i)];
  const w = await api('widgets', { method: 'POST', body: { name: g.name, code: g.code, config: { place: g.place } } });
  S.widgets.push(w);
  toast(`Added ${g.name} to Today.`);
  location.hash = '#/';
}
const placeLabel = (p) => (!p || p === 'home' ? 'Today' : p.startsWith('tag:') ? 'Page: ' + p.slice(4) : p);

export function widgetEditor(root, id) {
  const w = id === 'new' ? { id: null, name: 'New widget', code: STARTER, config: { place: 'home' } } : S.widgets.find((x) => x.id === id);
  if (!w) { root.innerHTML = '<p class="pad muted">No such widget.</p>'; return; }
  const places = [['home', 'Today'], ...[...new Set(S.items.flatMap((x) => x.tags.map((t) => t.split('/')[0])))].sort().map((t) => ['tag:' + t, 'Page: ' + t])];
  root.innerHTML = `<div class="page"><div class="ph"><a href="#/widgets" class="muted">‹ Widgets</a><span class="grow"></span>
      ${w.id ? '<button class="btn sm ghost danger" id="w-del">Delete</button>' : ''}<button class="btn sm primary" id="w-save">Save</button></div>
    <div class="weditor">
      <div class="wcode"><div class="frow"><input id="w-name" value="${esc(w.name)}" aria-label="Name" class="big"></div>
        <div class="frow"><label>Show on</label><div class="fin"><select id="w-place">${places.map(([v, l]) => `<option value="${esc(v)}" ${(w.config?.place || 'home') === v ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select>
        <label class="inline">Height <input type="number" id="w-h" class="num" placeholder="auto" value="${esc(w.config?.height || '')}"></label></div></div>
        <textarea id="w-code" spellcheck="false">${esc(w.code)}</textarea></div>
      <div class="wprev"><div class="muted small">Preview (live)</div><section class="widget"><iframe class="wframe" sandbox="allow-scripts allow-forms" data-wid="preview" title="Preview"></iframe></section></div>
    </div></div>`;
  const prev = () => { const f = $('.wprev iframe', root); f.dataset.code = $('#w-code').value; mountWidgets(root.querySelector('.wprev')); };
  prev();
  let t;
  $('#w-code').addEventListener('input', () => { clearTimeout(t); t = setTimeout(prev, 600); });
  $('#w-code').addEventListener('keydown', (e) => { if (e.key === 'Tab') { e.preventDefault(); document.execCommand('insertText', false, '  '); } if (e.key === 's' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); $('#w-save').click(); } });
  $('#w-save').onclick = async () => {
    const body = { name: $('#w-name').value.trim() || 'Widget', code: $('#w-code').value, config: { place: $('#w-place').value, height: Number($('#w-h').value) || undefined }, position: w.position || S.widgets.length };
    const saved = w.id ? await api('widgets/' + w.id, { method: 'PUT', body }) : await api('widgets', { method: 'POST', body });
    S.widgets = [...S.widgets.filter((x) => x.id !== saved.id), saved];
    toast('Saved');
    if (!w.id) location.hash = '#/widgets/' + saved.id;
  };
  if (w.id) $('#w-del').onclick = async () => { if (!(await ask('Delete this widget?', 'Delete'))) return; await api('widgets/' + w.id, { method: 'DELETE' }); S.widgets = S.widgets.filter((x) => x.id !== w.id); location.hash = '#/widgets'; };
}
