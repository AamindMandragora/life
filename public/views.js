// Database-style views over items: table, list or board, with filters, grouping, sorting and saved views.
import { S, live, $, esc, toast, api, patchItem, today, fmtWhen, fmtSpan, fmtDay, kindLabel, itemColor, tagColor, allTags, fieldKeys, fieldDefs, repeatText, blockedBy, isTimed, addDay, tagTop, icon, ask } from '/ui.js';
import { matches, sortValue, anchor, occurrences, weekStartOf } from '/core.js';
import { openSheet } from '/sheet.js';

export const DEFAULT_VIEW = { layout: 'table', kind: [], tag: '', q: '', show_done: false, sort: 'date', group: '', columns: ['kind', 'date', 'tags'] };
export const TASKS_VIEW = { layout: 'list', kind: ['task'], tag: '', q: '', show_done: false, sort: 'date', group: 'due', columns: ['date', 'tags'] };

const COLS = { kind: 'Kind', date: 'When', tags: 'Tags', repeat: 'Repeats', body: 'Body', updated: 'Edited' };

export function viewItems(cfg) {
  const f = { kind: cfg.kind?.length ? cfg.kind : null, tag: cfg.tag || null, q: cfg.q || null };
  // Archived items show when you search, or filter on their page.
  let xs = (cfg.q ? S.items : live(cfg.tag)).filter((x) => matches(x, f, today()));
  if (!cfg.show_done) xs = xs.filter((x) => !(x.kind === 'task' && x.done_at && !x.rrule) && !(x.kind === 'event' && !x.rrule && (x.end || x.start).slice(0, 10) < addDay(today(), -1) && cfg.layout !== 'table'));
  const s = cfg.sort || 'date', desc = s.startsWith('-'), key = desc ? s.slice(1) : s;
  // Repeating items sort by their next occurrence.
  const nextOf = (x) => (x.rrule ? occurrences([x], today(), addDay(today(), 400))[0]?.start : null);
  const sv = (x) => (key === 'date' && x.rrule ? nextOf(x) || '9999' : sortValue(x, key));
  return xs.map((x) => ({ x, k: sv(x) })).sort((a, b) => a.k.localeCompare(b.k) * (desc ? -1 : 1) || a.x.title.localeCompare(b.x.title)).map((r) => r.x);
}
function dueBucket(x) {
  const t = today();
  const d = (x.rrule ? occurrences([x], t, addDay(t, 400))[0]?.start : anchor(x))?.slice(0, 10);
  if (!d) return [9, 'No date'];
  if (x.kind === 'task' && x.done_at && !x.rrule) return [8, 'Done'];
  if (d < t) return [0, 'Overdue'];
  if (d === t) return [1, 'Today'];
  if (d === addDay(t, 1)) return [2, 'Tomorrow'];
  if (d <= addDay(weekStartOf(t, Number(S.settings.week_start ?? 0)), 6)) return [3, 'This week'];
  if (d <= addDay(weekStartOf(t, Number(S.settings.week_start ?? 0)), 13)) return [4, 'Next week'];
  return [5, 'Later'];
}
export function groupOf(x, g) {
  if (!g) return [[0, '']];
  if (g === 'kind') return [[['task', 'event', 'info'].indexOf(x.kind), kindLabel[x.kind] + 's']];
  if (g === 'due') return [dueBucket(x)];
  if (g === 'tag') return x.tags.length ? [...new Set(x.tags.map(tagTop))].map((t) => [t, t]) : [['~', 'No tag']];
  if (g.startsWith('field:')) { const v = x.fields?.[g.slice(6)]; return [[v == null || v === '' ? '~' : String(v), v == null || v === '' ? 'Empty' : String(v)]]; }
  return [[0, '']];
}
function groups(xs, g) {
  const m = new Map();
  for (const x of xs) for (const [k, label] of groupOf(x, g)) { if (!m.has(k)) m.set(k, { k, label, xs: [] }); m.get(k).xs.push(x); }
  return [...m.values()].sort((a, b) => (typeof a.k === 'number' && typeof b.k === 'number' ? a.k - b.k : String(a.k).localeCompare(String(b.k))));
}

const whenOf = (x) => {
  if (x.kind === 'info') return '';
  if (x.rrule) { const n = occurrences([x], today(), addDay(today(), 400))[0]; return (n ? fmtWhen(n.start) : '') + ' ↻'; }
  return x.kind === 'event' ? fmtSpan(x) : fmtWhen(x.due);
};
const doneBox = (x) => (x.kind === 'task' && !x.rrule ? `<button class="cb ${x.done_at ? 'on' : ''}" data-act="done" data-ref="${x.id}" aria-label="Done"></button>` : `<span class="k-dot k-${x.kind}" title="${kindLabel[x.kind]}"></span>`);
const tagsHtml = (x) => x.tags.map((t) => `<a class="tag" href="#/t/${encodeURIComponent(tagTop(t))}" style="--c:${tagColor(t)}">${esc(t)}</a>`).join('');
const overdue = (x) => x.kind === 'task' && !x.done_at && !x.rrule && x.due && x.due.slice(0, 10) < today();

function cellHtml(x, c) {
  if (c === 'kind') return `<span class="muted">${kindLabel[x.kind]}</span>`;
  if (c === 'date') return x.kind === 'info' ? '' : `<span class="editable ${overdue(x) ? 'warn' : ''}" data-edit="date" data-id="${x.id}">${esc(whenOf(x)) || '<span class="muted">—</span>'}</span>`;
  if (c === 'tags') return tagsHtml(x);
  if (c === 'repeat') return esc(repeatText(x));
  if (c === 'body') return `<span class="clip muted">${esc((x.body || '').slice(0, 120))}</span>`;
  if (c === 'updated') return `<span class="muted">${esc(fmtDay(x.updated_at.slice(0, 10)))}</span>`;
  const v = x.fields?.[c];
  return `<span class="editable" data-edit="field" data-key="${esc(c)}" data-id="${x.id}">${v === true ? '✓' : esc(v ?? '')}</span>`;
}

function tableHtml(xs, cfg) {
  const cols = cfg.columns || [];
  const sortBy = cfg.sort || 'date';
  const th = (key, label) => `<th><button class="th" data-vact="sort" data-key="${esc(key)}">${esc(label)}${sortBy === key ? ' ↑' : sortBy === '-' + key ? ' ↓' : ''}</button></th>`;
  const body = groups(xs, cfg.group).map((g) => `${g.label ? `<tr class="ghd"><td colspan="${cols.length + 2}">${esc(g.label)} <span class="muted">${g.xs.length}</span></td></tr>` : ''}${g.xs.map((x) => `<tr class="${x.done_at && !x.rrule ? 'done' : ''}" data-id="${x.id}"><td class="c-done">${doneBox(x)}</td><td class="c-title"><span class="editable t" data-edit="title" data-id="${x.id}">${esc(x.title)}</span>${blockedBy(x).length ? ' <span class="lock" title="Waiting on another task">⧗</span>' : ''}<button class="open" data-act="open" data-ref="${x.id}" title="Open">↗</button></td>${cols.map((c) => `<td class="c-f" data-label="${esc(COLS[c] || c)}">${cellHtml(x, c)}</td>`).join('')}</tr>`).join('')}`).join('');
  return `<div class="tablewrap"><table class="db"><thead><tr><th class="c-done"></th>${th('title', 'Name')}${cols.map((c) => th(c, COLS[c] || c)).join('')}</tr></thead><tbody>${body || `<tr><td colspan="${cols.length + 2}" class="muted pad">Nothing here yet.</td></tr>`}</tbody></table></div>`;
}
function rowHtml(x) {
  const bl = blockedBy(x);
  const sub = [whenOf(x), ...(x.kind === 'info' ? [(x.body || '').split('\n')[0].slice(0, 80)] : [])].filter(Boolean).join(' · ');
  return `<div class="trow ${x.done_at && !x.rrule ? 'done' : ''}" data-ref="${x.id}">${doneBox(x)}<span class="dot" style="--c:${itemColor(x)}"></span>
    <span class="grow"><span class="t">${esc(x.title)}</span>${bl.length ? ` <span class="lock small" title="Waiting on: ${esc(bl.map((t) => t.title).join(', '))}">⧗ ${esc(bl[0].title)}</span>` : ''}</span>
    <span class="tags">${tagsHtml(x)}</span><span class="small ${overdue(x) ? 'warn' : 'muted'}">${esc(sub)}</span></div>`;
}
function listHtml(xs, cfg) {
  const gs = groups(xs, cfg.group);
  return gs.map((g) => `<section class="lgroup">${g.label ? `<h3>${esc(g.label)} <span class="muted">${g.xs.length}</span></h3>` : ''}${g.xs.map(rowHtml).join('')}</section>`).join('') || '<p class="muted pad">Nothing here yet.</p>';
}
function boardHtml(xs, cfg) {
  const g = cfg.group || 'field:status';
  let gs = groups(xs, g);
  // A field with declared options shows every option as a column, even empty ones.
  if (g.startsWith('field:')) {
    const def = fieldDefs(allTags()).find((d) => d.key === g.slice(6));
    if (def?.options) { const have = new Map(gs.map((x) => [x.k, x])); gs = [...def.options.map((o) => have.get(o) || { k: o, label: o, xs: [] }), ...gs.filter((x) => !def.options.includes(x.k))]; }
  }
  return `<div class="board">${gs.map((col) => `<div class="bcol" data-group="${esc(col.k)}"><h3>${esc(col.label || '—')} <span class="muted">${col.xs.length}</span></h3>
    ${col.xs.map((x) => `<div class="card ${x.done_at && !x.rrule ? 'done' : ''}" draggable="true" data-ref="${x.id}" style="--c:${itemColor(x)}"><div class="card-t">${doneBox(x)}${esc(x.title)}</div><div class="small muted">${esc(whenOf(x))}</div><div>${tagsHtml(x)}</div></div>`).join('')}
    <button class="btn sm ghost addcard" data-vact="addto" data-group="${esc(col.k)}">+ New</button></div>`).join('')}</div>`;
}

function toolbar(cfg, saved, n) {
  const tops = [...new Set(allTags())];
  const keys = fieldKeys();
  const groupOpts = [['', 'None'], ['due', 'When'], ['kind', 'Kind'], ['tag', 'Tag'], ...keys.map((k) => ['field:' + k, k])];
  const sortOpts = [['date', 'Soonest'], ['-date', 'Latest'], ['title', 'Name'], ['-updated', 'Recently edited'], ...keys.map((k) => [k, k])];
  const colOpts = [...Object.keys(COLS), ...keys];
  const one = cfg.kind?.length === 1 ? cfg.kind[0] : '';
  const pick = (label, k, opts, cur) => `<label class="pick"><span>${label}</span><select data-vset="${k}">${opts.map(([v, l]) => `<option value="${esc(v)}" ${cur === v ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select></label>`;
  const active = [cfg.tag, cfg.group, cfg.sort && cfg.sort !== 'date' ? cfg.sort : '', cfg.show_done ? 'd' : ''].filter(Boolean).length;
  return `<div class="vhead"><h1>${esc(saved?.name || 'All items')}</h1><span class="muted">${n} item${n === 1 ? '' : 's'}</span><span class="grow"></span>${saved ? `<button class="btn sm ghost" data-act="share" data-kind="view" data-ref="${saved.id}" data-label="${esc(saved.name)}">Share</button>` : ''}
${cfg.layout === 'table' ? `<details class="cols"><summary class="btn sm">${icon('cols', 14)} Columns</summary><div class="pop">${colOpts.map((c) => `<label class="inline"><input type="checkbox" data-vcol="${esc(c)}" ${cfg.columns?.includes(c) ? 'checked' : ''}> ${esc(COLS[c] || c)}</label>`).join('')}</div></details>` : ''}
<div class="seg" role="group" aria-label="Layout">${[['table', 'Table'], ['list', 'List'], ['board', 'Board']].map(([l, t]) => `<button class="${cfg.layout === l ? 'on' : ''}" data-vact="layout" data-l="${l}" title="${t}">${icon(l, 15)}<span>${t}</span></button>`).join('')}</div>
    ${saved ? `<button class="btn sm" data-vact="rename">Rename</button><button class="btn sm danger" data-vact="delete">Delete view</button>` : `<button class="btn sm" data-vact="save" title="Keep these filters as a view in the sidebar">${icon('bookmark', 14)} Save as view</button>`}
    <button class="btn sm filters-btn" data-vact="filters" aria-expanded="false">Filters${active ? ` <span class="count">${active}</span>` : ''}</button>
    <button class="btn sm primary" data-vact="new">${icon('plus', 14)} New${one ? ' ' + kindLabel[one].toLowerCase() : ''}</button></div>
  <div class="vbar">
    <div class="seg" role="group" aria-label="Kind">${[['', 'All'], ['task', 'Tasks'], ['event', 'Events'], ['info', 'Info']].map(([k, t]) => `<button class="${one === k ? 'on' : ''}" data-vact="kindone" data-k="${k}">${t}</button>`).join('')}</div>
    <label class="search">${icon('search', 15)}<input type="search" placeholder="Search" value="${esc(cfg.q || '')}" data-vset="q" class="vq"></label>
    ${pick('Tag', 'tag', [['', 'Any'], ...tops.map((t) => [t, t]), ['-', 'No tag']], cfg.tag || '')}
    ${pick('Group', 'group', groupOpts, cfg.group || '')}
    ${pick('Sort', 'sort', sortOpts, cfg.sort || 'date')}
    <button class="toggle ${cfg.show_done ? 'on' : ''}" data-vact="showdone" aria-pressed="${!!cfg.show_done}">${icon('check', 14)} Show done</button>
  </div>`;
}

// Renders a view into root and keeps it live. key: where the ad-hoc config is remembered; saved: a saved view object.
export function renderView(root, cfg, { key, saved, onChange } = {}) {
  const draw = () => {
    const xs = viewItems(cfg);
    const body = cfg.layout === 'board' ? boardHtml(xs, cfg) : cfg.layout === 'list' ? listHtml(xs, cfg) : tableHtml(xs, cfg);
    root.innerHTML = toolbar(cfg, saved, xs.length) + `<div class="vbody">${body}</div>`;
  };
  const persist = async () => {
    if (saved) { saved.config = cfg; await api('views/' + saved.id, { method: 'PUT', body: { name: saved.name, config: cfg, position: saved.position } }).catch((e) => toast(e.message)); }
    else if (key) try { localStorage.setItem('life-view-' + key, JSON.stringify(cfg)); } catch {}
    onChange?.(cfg);
  };
  const set = (k, v) => { cfg[k] = v; persist(); draw(); };
  draw();
  root.onclick = async (e) => {
    const b = e.target.closest('[data-vact]');
    if (!b) return;
    const a = b.dataset.vact;
    if (a === 'layout') { cfg.layout = b.dataset.l; if (cfg.layout === 'board' && !cfg.group) cfg.group = fieldKeys().includes('status') ? 'field:status' : 'due'; set('layout', cfg.layout); }
    else if (a === 'filters') { const bar = root.querySelector('.vbar'); const open = bar.classList.toggle('open'); b.setAttribute('aria-expanded', open); return; }
    else if (a === 'kindone') set('kind', b.dataset.k ? [b.dataset.k] : []);
    else if (a === 'showdone') set('show_done', !cfg.show_done);
    else if (a === 'kind') { const k = b.dataset.k; const ks = new Set(cfg.kind || []); ks.has(k) ? ks.delete(k) : ks.add(k); set('kind', [...ks]); }
    else if (a === 'sort') { const k = b.dataset.key; set('sort', cfg.sort === k ? '-' + k : k); }
    else if (a === 'new' || a === 'addto') {
      const kind = cfg.kind?.length === 1 ? cfg.kind[0] : 'task';
      const prefill = { tags: cfg.tag && cfg.tag !== '-' ? [cfg.tag] : [] };
      if (a === 'addto' && cfg.group?.startsWith('field:') && b.dataset.group !== '~') prefill.fields = { [cfg.group.slice(6)]: b.dataset.group };
      if (a === 'addto' && cfg.group === 'tag' && b.dataset.group !== '~') prefill.tags = [b.dataset.group];
      openSheet({ kind, prefill });
    }
    else if (a === 'save') {
      const name = prompt('Name this view:');
      if (!name) return;
      const v = await api('views', { method: 'POST', body: { name, config: cfg, position: S.views.length } });
      S.views.push(v);
      location.hash = '#/v/' + v.id;
      window.dispatchEvent(new Event('life:nav'));
    }
    else if (a === 'rename') { const name = prompt('Rename view:', saved.name); if (!name) return; saved.name = name; await persist(); window.dispatchEvent(new Event('life:nav')); }
    else if (a === 'delete') {
      if (!(await ask(`Delete the view "${saved.name}"? (Items stay.)`, 'Delete view'))) return;
      await api('views/' + saved.id, { method: 'DELETE' });
      S.views = S.views.filter((v) => v.id !== saved.id);
      location.hash = '#/db';
    }
  };
  root.onchange = (e) => {
    const s = e.target.dataset.vset;
    if (s) return set(s, e.target.type === 'checkbox' ? e.target.checked : e.target.value);
    const c = e.target.dataset.vcol;
    if (c) { const cs = new Set(cfg.columns || []); e.target.checked ? cs.add(c) : cs.delete(c); cfg.columns = [...Object.keys(COLS), ...fieldKeys()].filter((k) => cs.has(k)); persist(); draw(); $('details.cols', root)?.setAttribute('open', ''); }
  };
  let qt;
  root.oninput = (e) => { if (e.target.dataset.vset === 'q') { clearTimeout(qt); qt = setTimeout(() => { cfg.q = e.target.value; persist(); draw(); const q = $('.vq', root); q.focus(); q.setSelectionRange(q.value.length, q.value.length); }, 200); } };
  // Inline editing in the table.
  root.addEventListener('click', (e) => { const ed = e.target.closest('[data-edit]'); if (ed && root.querySelector('table.db')) startEdit(ed); }, { capture: false });
  // Board: drag a card to another column.
  root.ondragstart = (e) => { const c = e.target.closest('.card'); if (c) { e.dataTransfer.setData('text/life-card', c.dataset.ref); e.dataTransfer.setData('text/life-from', c.closest('.bcol').dataset.group); } };
  root.ondragover = (e) => { if (e.target.closest('.bcol')) e.preventDefault(); };
  root.ondrop = async (e) => {
    const col = e.target.closest('.bcol');
    const id = e.dataTransfer.getData('text/life-card');
    if (!col || !id) return;
    e.preventDefault();
    const x = S.byId.get(id), gv = col.dataset.group, g = cfg.group;
    try {
      if (g.startsWith('field:')) await patchItem(id, { fields: { [g.slice(6)]: gv === '~' ? null : gv } });
      else if (g === 'tag') { const from = e.dataTransfer.getData('text/life-from'); await patchItem(id, { tags: gv === '~' ? [] : [...new Set([...x.tags.filter((t) => tagTop(t) !== from), gv])] }); }
      else return toast('Drag between columns works when grouping by a field or tag');
      draw();
    } catch (err) { toast(err.message); }
  };
  return { draw };
}

function startEdit(el) {
  if (!el || el.querySelector('input')) return;
  const x = S.byId.get(el.dataset.id);
  if (!x) return;
  const kind = el.dataset.edit;
  let input;
  if (kind === 'title') { input = document.createElement('input'); input.value = x.title; }
  else if (kind === 'date') {
    if (x.rrule) return; // edit repeating items in the sheet
    const cur = x.kind === 'event' ? x.start : x.due;
    input = document.createElement('input');
    input.type = isTimed(cur) ? 'datetime-local' : 'date';
    input.value = cur || '';
  } else { input = document.createElement('input'); input.value = x.fields?.[el.dataset.key] ?? ''; }
  input.className = 'cellin';
  el.replaceChildren(input);
  input.focus();
  input.select?.();
  let done = false;
  const commit = async (save) => {
    if (done) return; done = true;
    const v = input.value.trim();
    try {
      if (save) {
        if (kind === 'title' && v && v !== x.title) await patchItem(x.id, { title: v });
        else if (kind === 'date' && v) await patchItem(x.id, x.kind === 'event' ? { start: v } : { due: v });
        else if (kind === 'field') { const num = /^-?\d+(\.\d+)?$/.test(v) ? Number(v) : v; if (String(x.fields?.[el.dataset.key] ?? '') !== v) await patchItem(x.id, { fields: { [el.dataset.key]: v === '' ? null : num } }); }
      }
    } catch (e) { toast(e.message); }
    window.dispatchEvent(new Event('life:changed'));
  };
  input.addEventListener('keydown', (e) => { if (e.key === 'Enter') commit(true); if (e.key === 'Escape') commit(false); });
  input.addEventListener('blur', () => commit(true));
}

export function loadCfg(key, def) {
  try { const v = JSON.parse(localStorage.getItem('life-view-' + key)); if (v) return { ...def, ...v }; } catch {}
  return JSON.parse(JSON.stringify(def));
}
