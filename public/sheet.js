// The one editor for every item: required fields first, everything else on request.
import { S, $, $$, esc, toast, createItem, patchItem, deleteItem, removeRel, toggleDone, today, nowLocal, fmtSpan, fmtWhen, kindLabel, liveTags, tagColor, fieldDefs, relsOut, relsIn, REL, isTimed, addMin, addDay, normTag, ask } from '/ui.js';
import { parseRule, ruleString, describeRule, minutesBetween, occurrences, DOW } from '/core.js';
import { planTime } from '/plan.js';

const dlg = () => $('#sheet');
let st = null; // {item, kind, occ, rels: {add: [], remove: []}, show: Set, onDone}

// Relation choices per kind: [label, type, dir, target kind]. out = this -> other; in = other -> this.
const REL_OPTS = {
  task: [['Before event', 'before', 'out', 'event'], ['During event', 'during', 'out', 'event'], ['After event', 'after', 'out', 'event'], ['Requires task', 'requires', 'out', 'task'], ['Blocks task', 'requires', 'in', 'task'], ['Uses info', 'with', 'out', 'info'], ['For info', 'for', 'out', 'info']],
  event: [['Task before this', 'before', 'in', 'task'], ['Task during this', 'during', 'in', 'task'], ['Task after this', 'after', 'in', 'task'], ['Uses info', 'with', 'out', 'info'], ['For info', 'for', 'out', 'info']],
  info: [['Task / event for this', 'for', 'in', 'task,event'], ['Task / event using this', 'with', 'in', 'task,event']],
};
const relWord = (r, id) => {
  const out = r.from_id === id;
  const d = REL[r.type];
  if (!d) return r.type;
  if (out) return { before: 'Before', during: 'During', after: 'After', requires: 'Requires', with: 'Uses', for: 'For' }[r.type];
  return { before: 'Prep', during: 'During this', after: 'Follow-up', requires: 'Blocks', with: 'Used by', for: 'Done for this' }[r.type];
};

const dateOf = (d) => (d ? d.slice(0, 10) : '');
const timeOf = (d) => (d && isTimed(d) ? d.slice(11, 16) : '');
const roundUp = () => { const n = nowLocal(); const m = Number(n.slice(14, 16)); return addMin(n.slice(0, 14) + '00', m < 30 ? 30 : 60); };

// opts: {item, kind, prefill: {...item fields}, occ, rels: [{type, dir, id, occ}]}
export function openSheet(opts = {}) {
  const x = opts.item || null;
  const pre = opts.prefill || {};
  const kind = x?.kind || opts.kind || pre.kind || 'task';
  const start = pre.start || roundUp();
  st = {
    item: x, occ: opts.occ || null, onDone: opts.onDone,
    v: x ? structuredCloneLite(x) : {
      kind, title: pre.title || '', body: pre.body || '',
      due: pre.due || (pre.start ? pre.start.slice(0, 10) : today()),
      start: pre.start || start, end: pre.end || (isTimed(start) ? addMin(start, 60) : start),
      rrule: pre.rrule || null, tags: pre.tags || [], fields: pre.fields || {}, occ: {},
    },
    rels: { add: (opts.rels || []).map((r) => ({ ...r })), remove: [] },
    show: new Set(),
  };
  if (!x && kind !== 'task' && !pre.due) st.v.due = dateOf(st.v.start) || today();
  for (const k of ['tags', 'body', 'rrule']) if ((k === 'tags' ? st.v.tags.length : st.v[k]) && !(k === 'body' && st.v.kind === 'info')) st.show.add(k === 'body' ? 'notes' : k === 'rrule' ? 'repeat' : k);
  if (Object.keys(st.v.fields || {}).length || fieldDefs(st.v.tags).length) st.show.add('fields');
  if (st.rels.add.length || (x && (relsOut(x.id).length || relsIn(x.id).length))) st.show.add('rels');
  render();
  const d = dlg();
  if (!d.open) d.showModal();
  setTimeout(() => { const t = $('#f-title'); if (t && !x) t.focus(); }, 30);
}
function structuredCloneLite(x) { return JSON.parse(JSON.stringify(x)); }

function render() {
  const { v, item: x } = st;
  const k = v.kind;
  const timed = k === 'event' ? isTimed(v.start) : isTimed(v.due);
  const occBar = x?.rrule && st.occ ? `<div class="occbar"><span>${esc(describeRule(x.rrule))}</span><span class="grow"></span><span class="muted">${esc(fmtWhen(st.occ))}:</span>
    <button type="button" class="btn sm" data-s="occ-done">${x.occ?.[st.occ]?.done_at ? 'Not done' : 'Done'}</button><button type="button" class="btn sm" data-s="occ-skip">Skip this one</button></div>` : '';
  // Skipped dates of a repeating item, each with a way back.
  const skipped = x?.rrule ? Object.entries(x.occ || {}).filter(([, o]) => o.skip).map(([day]) => day).sort() : [];
  const skipRow = skipped.length ? `<div class="frow"><label>Skipped</label><div class="fin wrap">${skipped.map((day) => `<button type="button" class="chip" data-s="unskip" data-k="${day}" title="Bring this one back">${esc(fmtWhen(day))} ↺</button>`).join('')}</div></div>` : '';
  const doneRow = x && k === 'task' && !x.rrule ? `<label class="donebox"><input type="checkbox" id="f-done" ${v.done_at ? 'checked' : ''}> Done</label>` : '';
  // A task scheduled into a work block is due when the block ends; its own date is kept as the deadline.
  const blocks = x && k === 'task' ? relsOut(x.id, 'during').map((r) => S.byId.get(r.to_id)).filter(Boolean) : [];
  const lock = blocks.length ? 'disabled title="Due when its work block ends. Move the block to change it."' : '';
  const len = Number(v.fields?.minutes) || 60;
  const lens = [[30, '30m'], [60, '1h'], [90, '1.5h'], [120, '2h'], [180, '3h']];
  if (!lens.some(([m]) => m === len)) lens.push([len, len + 'm']);
  const lenSel = `<select id="f-plan-len" aria-label="Block length" title="How long each work block is">${lens.map(([m, l]) => `<option value="${m}" ${m === len ? 'selected' : ''}>${l}</option>`).join('')}</select>`;
  const planRow = k !== 'task' || v.rrule ? '' : blocks.length
    ? `<div class="frow"><label></label><div class="fin wrap"><span class="muted small">Due when <b>${esc(blocks.map((b) => b.title).join(', '))}</b> ends${v.fields?.deadline ? ` · deadline ${esc(fmtWhen(v.fields.deadline))}` : ''}</span>${lenSel}<button type="button" class="btn sm ghost" data-s="plan">+ Another block</button></div></div>`
    : `<div class="frow"><label></label><div class="fin wrap"><button type="button" class="btn sm" data-s="plan" title="Find free time before it's due and block it out">Plan time</button>${lenSel}<span class="muted small">Blocks out time before it's due (or drag it onto the calendar). It's then due when that block ends.</span></div></div>`;
  const when = k === 'task' ? `
      <div class="frow"><label>Due</label><div class="fin"><input type="date" id="f-due-d" value="${dateOf(v.due)}" required ${lock}><input type="time" id="f-due-t" value="${timeOf(v.due)}" step="300" ${lock}>${timeOf(v.due) && !lock ? '<button type="button" class="x" data-s="clear-time" title="No time">×</button>' : ''}</div></div>${planRow}
      <div class="frow"><label>Points</label><div class="fin pts"><button type="button" class="btn sm" data-s="pts" data-d="-1" aria-label="Fewer points" ${v.done_at ? 'disabled' : ''}>−</button><input type="number" id="f-pts" min="0" max="10" step="1" value="${esc(v.fields?.points ?? 1)}" ${v.done_at ? 'disabled' : ''} aria-label="Points"><button type="button" class="btn sm" data-s="pts" data-d="1" aria-label="More points" ${v.done_at ? 'disabled' : ''}>+</button>
        <span class="muted small">${v.done_at ? 'Counted when you finished it.' : 'Scores if planned an hour ahead. Late: half. A day early: +50%.'}</span></div></div>`
    : k === 'event' ? `
      <div class="frow"><label>Starts</label><div class="fin"><input type="date" id="f-s-d" value="${dateOf(v.start)}" required>${timed ? `<input type="time" id="f-s-t" value="${timeOf(v.start)}" step="300" required>` : ''}</div></div>
      <div class="frow"><label>Ends</label><div class="fin"><input type="date" id="f-e-d" value="${dateOf(v.end)}" required>${timed ? `<input type="time" id="f-e-t" value="${timeOf(v.end)}" step="300" required>` : ''}<label class="inline"><input type="checkbox" id="f-allday" ${timed ? '' : 'checked'}> All day</label></div></div>`
    : '';
  const body = k === 'info' ? `<div class="frow col"><textarea id="f-body" rows="8" placeholder="What is it? Notes, steps, links… (markdown works)" required>${esc(v.body || '')}</textarea></div>` : '';
  const sec = [];
  if (k !== 'info' && st.show.has('notes')) sec.push(`<div class="frow col"><label>Notes</label><textarea id="f-body" rows="3">${esc(v.body || '')}</textarea></div>`);
  if (st.show.has('tags')) sec.push(tagsHtml());
  if (k !== 'info' && st.show.has('repeat')) sec.push(repeatHtml());
  if (st.show.has('fields')) sec.push(fieldsHtml());
  if (st.show.has('rels')) sec.push(relsHtml());
  const adds = [['notes', 'Notes', k !== 'info'], ['tags', 'Tags', true], ['repeat', 'Repeat', k !== 'info'], ['rels', 'Link', true], ['fields', 'Field', true]]
    .filter(([key, , ok]) => ok && (!st.show.has(key) || key === 'fields'))
    .map(([key, label]) => `<button type="button" class="chip add" data-s="show" data-k="${key}">+ ${label}</button>`).join('');
  dlg().innerHTML = `<form method="dialog" class="sheet" id="sheet-form" novalidate>
    <div class="sh-top">
      <div class="seg">${['task', 'event', 'info'].map((kk) => `<button type="button" data-s="kind" data-k="${kk}" class="${kk === k ? 'on' : ''}">${kindLabel[kk]}</button>`).join('')}</div>
      <span class="grow"></span>
      ${x ? `<a class="btn sm ghost" href="#/i/${x.id}" data-s="close">Open page</a>` : ''}
      <button type="button" class="x big" data-s="close" aria-label="Close">×</button>
    </div>
    ${occBar}
    ${skipRow}
    <div class="frow title">${doneRow}<input id="f-title" placeholder="${k === 'task' ? 'What needs doing?' : k === 'event' ? 'What is happening?' : 'Name'}" value="${esc(v.title)}" required autocomplete="off"></div>
    ${when}${body}
    ${sec.join('')}
    <div class="adds">${adds}</div>
    <p class="err" id="f-err" hidden></p>
    <div class="sh-foot">
      ${x ? '<button type="button" class="btn ghost danger" data-s="delete">Delete</button>' : ''}
      <span class="grow"></span>
      <button type="button" class="btn ghost" data-s="close">Cancel</button>
      <button type="submit" class="btn primary">${x ? 'Save' : 'Add ' + kindLabel[k].toLowerCase()}</button>
    </div>
  </form>`;
}

function tagsHtml() {
  const opts = liveTags().map((t) => `<option value="${esc(t)}">`).join('');
  return `<div class="frow"><label>Tags</label><div class="fin wrap">${st.v.tags.map((t) => `<span class="tag" style="--c:${tagColor(t)}">${esc(t)}<button type="button" class="x" data-s="untag" data-t="${esc(t)}">×</button></span>`).join('')}
    <input id="f-tag" list="f-tags" placeholder="Add tag (school/CS 374)" class="tagin"><datalist id="f-tags">${opts}</datalist></div></div>`;
}

function repeatHtml() {
  const r = parseRule(st.v.rrule) || { freq: '', interval: 1, byday: null, until: null };
  const anchorDay = st.v.kind === 'event' ? st.v.start : st.v.due;
  const days = r.byday || (anchorDay ? [DOW[new Date(anchorDay.slice(0, 10) + 'T12:00').getDay()]] : []);
  const names = { SU: 'S', MO: 'M', TU: 'T', WE: 'W', TH: 'T', FR: 'F', SA: 'S' };
  return `<div class="frow"><label>Repeat</label><div class="fin wrap">
    <select id="f-freq"><option value="">Never</option>${[['DAILY', 'Daily'], ['WEEKLY', 'Weekly'], ['MONTHLY', 'Monthly'], ['YEARLY', 'Yearly']].map(([f, l]) => `<option value="${f}" ${r.freq === f ? 'selected' : ''}>${l}</option>`).join('')}</select>
    ${r.freq ? `<span class="muted">every</span><input type="number" id="f-int" min="1" max="99" value="${r.interval}" class="num"><span class="muted">${{ DAILY: 'days', WEEKLY: 'weeks', MONTHLY: 'months', YEARLY: 'years' }[r.freq]}</span>` : ''}
    ${r.freq === 'WEEKLY' ? `<div class="days">${DOW.map((d) => `<button type="button" class="day ${days.includes(d) ? 'on' : ''}" data-s="day" data-d="${d}">${names[d]}</button>`).join('')}</div>` : ''}
    ${r.freq ? `<span class="muted">until</span><input type="date" id="f-until" value="${r.until ? r.until.slice(0, 10) : ''}">` : ''}
  </div></div>`;
}
function readRepeat() {
  const f = $('#f-freq');
  if (!f) return st.v.rrule;
  if (!f.value) return null;
  const r = parseRule(st.v.rrule) || {};
  const byday = $$('.days .day.on').map((b) => b.dataset.d);
  return ruleString({ freq: f.value, interval: Number($('#f-int')?.value) || 1, byday: f.value === 'WEEKLY' && byday.length ? byday : null, bymonthday: f.value === 'MONTHLY' ? r.bymonthday : null, until: $('#f-until')?.value || null, count: r.count || null });
}

function fieldsHtml() {
  const defs = fieldDefs(st.v.tags);
  const keys = new Set(defs.map((d) => d.key));
  keys.add('points');
  const inp = (d, val) => {
    const id = `data-field="${esc(d.key)}"`;
    if (d.type === 'select') return `<select ${id}><option value=""></option>${(d.options || []).map((o) => `<option ${String(val) === o ? 'selected' : ''}>${esc(o)}</option>`).join('')}</select>`;
    if (d.type === 'check') return `<input type="checkbox" ${id} ${val ? 'checked' : ''}>`;
    if (d.type === 'number') return `<input type="number" step="any" ${id} value="${esc(val ?? '')}">`;
    if (d.type === 'date') return `<input type="date" ${id} value="${esc(val ?? '')}">`;
    return `<input ${id} value="${esc(val ?? '')}" ${d.type === 'url' ? 'type="url"' : ''}>`;
  };
  const rows = defs.map((d) => `<div class="frow"><label>${esc(d.label || d.key)}</label><div class="fin">${inp(d, st.v.fields[d.key])}</div></div>`);
  for (const [key, val] of Object.entries(st.v.fields)) if (!keys.has(key)) rows.push(`<div class="frow"><label><input class="fkey" value="${esc(key)}" data-fkey="${esc(key)}" aria-label="Field name"></label><div class="fin"><input data-field="${esc(key)}" value="${esc(typeof val === 'object' ? JSON.stringify(val) : val)}"><button type="button" class="x" data-s="unfield" data-k="${esc(key)}">×</button></div></div>`);
  return `<div class="fields">${rows.join('')}</div>`;
}
function readFields() {
  const out = {};
  const defs = new Map(fieldDefs(st.v.tags).map((d) => [d.key, d]));
  for (const el of $$('[data-field]', dlg())) {
    const row = el.closest('.frow');
    const keyEl = row?.querySelector('[data-fkey]');
    const key = (keyEl ? keyEl.value : el.dataset.field).trim();
    if (!key) continue;
    const d = defs.get(key);
    let val = el.type === 'checkbox' ? (el.checked ? true : null) : el.value.trim();
    if (val !== null && val !== '' && (d?.type === 'number' || (!d && /^-?\d+(\.\d+)?$/.test(val)))) val = Number(val);
    out[key] = val === '' ? null : val;
  }
  return out;
}

function relsHtml() {
  const x = st.item, k = st.v.kind;
  const rows = [];
  if (x) {
    for (const r of [...relsOut(x.id), ...relsIn(x.id)]) {
      if (st.rels.remove.includes(r.id)) continue;
      const o = S.byId.get(r.from_id === x.id ? r.to_id : r.from_id);
      if (!o) continue;
      rows.push(`<div class="rel"><span class="rel-w">${esc(relWord(r, x.id))}</span><span class="k-dot k-${o.kind}"></span><a href="#/i/${o.id}" data-s="close">${esc(o.title)}</a>${r.to_occ ? `<span class="muted small">${esc(fmtWhen(r.to_occ))}</span>` : ''}<button type="button" class="x" data-s="unrel" data-id="${r.id}">×</button></div>`);
    }
  }
  st.rels.add.forEach((r, i) => {
    const o = r.id ? S.byId.get(r.id) : null;
    const word = REL_OPTS[k].find((q) => q[1] === r.type && q[2] === r.dir)?.[0] || r.type;
    rows.push(`<div class="rel new"><span class="rel-w">${esc(word)}</span><span class="k-dot k-${o?.kind || r.newKind || 'task'}"></span><span>${esc(o?.title || r.newTitle)}${r.newTitle ? ' <span class="muted small">(new)</span>' : ''}</span>${r.occ ? `<span class="muted small">${esc(fmtWhen(r.occ))}</span>` : ''}<button type="button" class="x" data-s="unadd" data-i="${i}">×</button></div>`);
  });
  const opts = REL_OPTS[k].map(([label], i) => `<option value="${i}">${esc(label)}</option>`).join('');
  return `<div class="frow col"><label>Links</label><div class="rels">${rows.join('')}</div>
    <div class="relpick"><select id="f-reltype">${opts}</select><input id="f-relq" placeholder="Search or type a new one" autocomplete="off"></div>
    <div class="relres" id="f-relres"></div></div>`;
}
function relResults() {
  const box = $('#f-relres');
  if (!box) return;
  const opt = REL_OPTS[st.v.kind][Number($('#f-reltype').value) || 0];
  const q = $('#f-relq').value.trim().toLowerCase();
  const kinds = opt[3].split(',');
  const selfId = st.item?.id;
  let pool = S.items.filter((o) => kinds.includes(o.kind) && o.id !== selfId && !(o.kind === 'task' && o.done_at));
  if (q) pool = pool.filter((o) => o.title.toLowerCase().includes(q));
  const t = today();
  pool.sort((a, b) => {
    const da = a.start || a.due || '', db = b.start || b.due || '';
    const fa = da >= t ? 0 : 1, fb = db >= t ? 0 : 1;
    return fa - fb || (fa ? db.localeCompare(da) : da.localeCompare(db)) || a.title.localeCompare(b.title);
  });
  const rows = pool.slice(0, 8).map((o) => `<button type="button" class="relhit" data-s="pick" data-id="${o.id}"><span class="k-dot k-${o.kind}"></span>${esc(o.title)}<span class="muted small">${esc(o.kind === 'info' ? (o.tags[0] || '') : fmtSpan(o))}${o.rrule ? ' · repeats' : ''}</span></button>`);
  if (q && kinds.includes('task')) rows.push(`<button type="button" class="relhit" data-s="newrel"><span class="k-dot k-task"></span>New task “${esc($('#f-relq').value.trim())}”</button>`);
  box.innerHTML = rows.join('') || (q ? '<p class="muted small pad">Nothing matches.</p>' : '');
}

// Reads the form back into st.v (so re-renders keep what was typed).
function readForm() {
  const v = st.v;
  const g = (id) => $('#' + id, dlg());
  if (g('f-title')) v.title = g('f-title').value;
  if (g('f-body')) v.body = g('f-body').value;
  if (g('f-done')) v.done_at = g('f-done').checked ? v.done_at || new Date().toISOString() : null;
  if (v.kind === 'task' && g('f-due-d')) v.due = g('f-due-d').value ? g('f-due-d').value + (g('f-due-t').value ? 'T' + g('f-due-t').value : '') : '';
  if (v.kind === 'event' && g('f-s-d')) {
    const allDay = g('f-allday')?.checked;
    v.start = g('f-s-d').value + (!allDay && g('f-s-t')?.value ? 'T' + g('f-s-t').value : '');
    v.end = g('f-e-d').value + (!allDay && g('f-e-t')?.value ? 'T' + g('f-e-t').value : '');
  }
  if (g('f-freq')) v.rrule = readRepeat();
  if ($('[data-field]', dlg())) v.fields = { ...v.fields, ...readFields() };
  if (v.kind === 'task' && g('f-pts') && !g('f-pts').disabled) { const p = Math.max(0, Math.min(10, Math.round(Number(g('f-pts').value)))); v.fields = { ...v.fields, points: p === 1 || Number.isNaN(p) ? null : p }; }
  for (const [kk, vv] of Object.entries(v.fields)) if (vv === null) delete v.fields[kk];
  const tag = g('f-tag')?.value;
  if (tag && normTag(tag)) { v.tags = [...new Set([...v.tags, normTag(tag)])]; }
}

function fail(msg) { const e = $('#f-err'); e.textContent = msg; e.hidden = false; }

async function save() {
  readForm();
  const v = st.v, x = st.item;
  if (!v.title.trim()) return fail('Give it a name.');
  if (v.kind === 'task' && !v.due) return fail('A task needs a due date.');
  if (v.kind === 'event') {
    if (!v.start || !v.end) return fail('An event needs a start and an end.');
    if (v.end < v.start) return fail('The end is before the start.');
  }
  if (v.kind === 'info' && !String(v.body || '').trim()) return fail('Write something in the body.');
  const payload = { kind: v.kind, title: v.title.trim(), body: v.body || null, tags: v.tags, rrule: v.kind === 'info' ? null : v.rrule || null };
  if (v.kind === 'task') { payload.due = v.due; payload.done_at = v.done_at || null; }
  if (v.kind === 'event') { payload.start = v.start; payload.end = v.end; }
  try {
    // Tasks created inline for a relation go first.
    for (const r of st.rels.add.filter((r) => r.newTitle)) {
      const anchor = v.kind === 'event' ? (r.type === 'after' ? v.end : v.start) : today();
      const t = await createItem({ kind: 'task', title: r.newTitle, due: r.occ ? r.occ + (isTimed(anchor) ? anchor.slice(10) : '') : anchor, tags: v.tags });
      r.id = t.id;
    }
    const rels = st.rels.add.map((r) => (r.dir === 'out' ? { type: r.type, to: r.id, occ: r.occ || undefined } : { type: r.type, from: r.id }));
    let saved;
    if (x) {
      const fields = { ...v.fields };
      for (const kk of Object.keys(x.fields || {})) if (!(kk in fields)) fields[kk] = null;
      saved = await patchItem(x.id, { ...payload, fields, rels });
      for (const id of st.rels.remove) await removeRel(id);
    } else {
      saved = await createItem({ ...payload, fields: v.fields, rels });
    }
    dlg().close();
    toast(x ? 'Saved' : `Added ${kindLabel[v.kind].toLowerCase()}`);
    st.onDone?.(saved);
    if (st.planAfter && saved.kind === 'task') await planTime(saved);
    window.dispatchEvent(new Event('life:changed'));
  } catch (e) { fail(e.message); }
}

export function bindSheet() {
  const d = dlg();
  // Other sheets (places, page settings) reuse this dialog with forms of their own; only the item editor saves here.
  d.addEventListener('submit', (e) => { if (e.target.id !== 'sheet-form') return; e.preventDefault(); save(); });
  d.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && (e.metaKey || e.ctrlKey) && e.target.closest('#sheet-form')) { e.preventDefault(); save(); }
    if (e.key === 'Enter' && e.target.id === 'f-tag') { e.preventDefault(); readForm(); e.target.value = ''; render(); $('#f-tag')?.focus(); }
    if (e.key === 'Enter' && e.target.id === 'f-relq') { e.preventDefault(); $('#f-relres .relhit')?.click(); }
  });
  d.addEventListener('input', (e) => { if (e.target.id === 'f-relq') relResults(); });
  d.addEventListener('focusin', (e) => { if (e.target.id === 'f-relq') relResults(); });
  d.addEventListener('change', (e) => {
    const id = e.target.id;
    if (id === 'f-reltype') relResults();
    if (id === 'f-allday') {
      readForm();
      const v = st.v;
      if (e.target.checked) { v.start = v.start.slice(0, 10); v.end = v.end.slice(0, 10); }
      else { v.start = v.start.slice(0, 10) + 'T09:00'; v.end = v.end.slice(0, 10) + 'T10:00'; }
      render();
    }
    if (id === 'f-freq') { readForm(); render(); }
    if (id === 'f-tag' && e.target.value) { readForm(); render(); }
    // Moving the start keeps the length.
    if (id === 'f-s-d' || id === 'f-s-t') {
      const old = st.v.start, len = old && st.v.end ? minutesBetween(old, st.v.end) : 60;
      readForm();
      if (st.v.start && old) {
        st.v.end = isTimed(st.v.start) ? addMin(st.v.start, len) : addDay(st.v.start, Math.round(len / 1440));
        $('#f-e-d').value = dateOf(st.v.end); if ($('#f-e-t')) $('#f-e-t').value = timeOf(st.v.end);
      }
    }
    if (id === 'f-due-t') { readForm(); render(); }
  });
  d.addEventListener('click', async (e) => {
    if (e.target === d) return d.close();
    const b = e.target.closest('[data-s]');
    if (!b) return;
    const a = b.dataset.s;
    if (a === 'close') return d.close();
    if (a === 'kind') {
      readForm();
      const v = st.v, nk = b.dataset.k;
      if (nk === v.kind) return;
      // Carry the date across: a task's due becomes an event's start, and back.
      if (nk === 'event' && v.kind === 'task') { v.start = isTimed(v.due) ? v.due : (v.due || today()) + 'T09:00'; v.end = addMin(v.start, 60); }
      if (nk === 'task' && v.kind === 'event') v.due = v.start;
      if (v.kind === 'info' && v.body) st.show.add('notes');
      v.kind = nk;
      st.rels.add = [];
      return render();
    }
    readForm();
    if (a === 'plan') {
      // A new task (or unsaved changes) saves first, then gets its block.
      const m = Number($('#f-plan-len')?.value) || 60;
      if (m === 60) delete st.v.fields.minutes; else st.v.fields.minutes = m;
      st.planAfter = true;
      return save();
    }
    if (a === 'pts') { const i = $('#f-pts', dlg()); i.value = Math.max(0, Math.min(10, (Number(i.value) || 0) + Number(b.dataset.d))); return; }
    if (a === 'show') { st.show.add(b.dataset.k); if (b.dataset.k === 'fields') st.v.fields[''] = ''; if (b.dataset.k === 'repeat' && !st.v.rrule) st.v.rrule = 'FREQ=WEEKLY'; render(); if (b.dataset.k === 'rels') $('#f-relq')?.focus(); if (b.dataset.k === 'tags') $('#f-tag')?.focus(); if (b.dataset.k === 'notes') $('#f-body')?.focus(); }
    else if (a === 'untag') { st.v.tags = st.v.tags.filter((t) => t !== b.dataset.t); render(); }
    else if (a === 'unfield') { delete st.v.fields[b.dataset.k]; render(); }
    else if (a === 'day') { b.classList.toggle('on'); st.v.rrule = readRepeat(); }
    else if (a === 'clear-time') { st.v.due = st.v.due.slice(0, 10); render(); }
    else if (a === 'unrel') { st.rels.remove.push(b.dataset.id); render(); }
    else if (a === 'unadd') { st.rels.add.splice(Number(b.dataset.i), 1); render(); }
    else if (a === 'pick' || a === 'newrel') {
      const opt = REL_OPTS[st.v.kind][Number($('#f-reltype').value) || 0];
      const r = { type: opt[1], dir: opt[2] };
      if (a === 'pick') {
        r.id = b.dataset.id;
        const o = S.byId.get(r.id);
        // Linking to a repeating event: which one? Default to the next one, or the whole series.
        if (r.dir === 'out' && o?.rrule && o.kind === 'event') {
          const ans = prompt(`"${o.title}" repeats. Link to one date (YYYY-MM-DD), or leave empty for every time:`, nextOccDay(o) || '');
          if (ans === null) return;
          if (/^\d{4}-\d{2}-\d{2}$/.test(ans.trim())) r.occ = ans.trim();
        }
      } else { r.newTitle = $('#f-relq').value.trim(); r.newKind = 'task'; }
      st.rels.add.push(r);
      render();
      $('#f-relq')?.focus();
    }
    else if (a === 'delete') {
      const x = st.item;
      if (!(await ask(`Delete "${x.title}"?`, 'Delete'))) return;
      await deleteItem(x.id);
      d.close();
      toast('Deleted');
      window.dispatchEvent(new Event('life:changed'));
    }
    else if (a === 'unskip') {
      try { const n = await unskip(st.item, b.dataset.k); st.item = (n && n.id ? n : S.byId.get(st.item.id)) || st.item; render(); } catch (err) { fail(err.message); }
    }
    else if (a === 'occ-done' || a === 'occ-skip') {
      const x = st.item;
      try {
        if (a === 'occ-done') await toggleDone(`${x.id}@${st.occ}`, !x.occ?.[st.occ]?.done_at);
        else await patchItem(x.id, { occ: { [st.occ]: { skip: true } } });
        d.close();
        const day = st.occ;
        if (a === 'occ-skip') toast('Skipped that one', { label: 'Undo', run: () => unskip(x, day) });
        else toast('Updated');
        window.dispatchEvent(new Event('life:changed'));
      } catch (err) { fail(err.message); }
    }
  });
}
// Takes the skip off one date, keeping anything else set on it (a moved time, done).
async function unskip(x, day) {
  const { skip, ...rest } = x.occ?.[day] || {};
  const n = await patchItem(x.id, { occ: { [day]: Object.keys(rest).length ? { ...rest, skip: false } : null } });
  toast('Back on ' + fmtWhen(day));
  window.dispatchEvent(new Event('life:changed'));
  return n;
}
function nextOccDay(o) {
  const t = today();
  return occurrences([o], t, addDay(t, 400))[0]?.key || null;
}
