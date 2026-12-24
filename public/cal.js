// Month, week and day calendars. Events by their span, tasks on their due day.
import { S, live, $, $$, esc, toast, patchItem, today, nowLocal, fmtTime, fmtDay, monthName, itemColor, weekStartDay, relsIn, relsOut, isTimed, addMin, addDay, pad } from '/ui.js';
import { planTime } from '/plan.js';
import { occurrences, weekStartOf, minutesBetween, dayDiff, matches } from '/core.js';
import { openSheet } from '/sheet.js';
import { overlayItems, foreignSheet, personColor } from '/together.js';
import { extSheet } from '/extcal.js';
import { spAttr, spLabel } from '/special.js';

// Friends' items carry _who; they show in their person's color and are read-only.
// Linked-calendar events carry _ext (the calendar's name) and their calendar's color.
const theirs = (x) => !!x._who || !!x._ext;
// A task scheduled into a work block shows inside that block on the time grid, not again on its own.
const planned = (x) => x.kind === 'task' && !x.rrule && !theirs(x) && relsOut(x.id, 'during').length > 0;
const colorOf = (x) => { if (x._ext || !theirs(x)) return itemColor(x); const i = Math.max(0, (S.friends || []).findIndex((f) => f.id === x._who)); return personColor(i + 1, S.friends?.[i]); };
const whoTag = (x) => (x._who ? `<b class="who">${esc((x._whoName || '?').slice(0, 1))}</b> ` : '');

const HOUR = 48; // px per hour in the week/day grid
const SNAP = 15;

export function calRange(mode, date) {
  if (mode === 'month') {
    const first = date.slice(0, 8) + '01';
    const start = weekStartOf(first, weekStartDay());
    const days = new Date(Number(first.slice(0, 4)), Number(first.slice(5, 7)), 0).getDate();
    const rows = Math.ceil((dayDiff(start, first) + days) / 7);
    return { from: start, to: addDay(start, rows * 7 - 1), rows };
  }
  if (mode === 'week') { const s = weekStartOf(date, weekStartDay()); return { from: s, to: addDay(s, 6) }; }
  return { from: date, to: date };
}
export function calStep(mode, date, dir) {
  if (mode === 'month') { const d = new Date(Number(date.slice(0, 4)), Number(date.slice(5, 7)) - 1 + dir, 1); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-01`; }
  return addDay(date, (mode === 'week' ? 7 : 1) * dir);
}
export function calTitle(mode, date) {
  if (mode === 'month') return monthName(date);
  if (mode === 'day') return fmtDay(date, { long: true });
  const { from, to } = calRange('week', date);
  const a = new Date(from + 'T12:00'), b = new Date(to + 'T12:00');
  const sameMonth = a.getMonth() === b.getMonth();
  return `${a.toLocaleDateString(undefined, { month: 'short', day: 'numeric' })} – ${b.toLocaleDateString(undefined, sameMonth ? { day: 'numeric' } : { month: 'short', day: 'numeric' })}, ${b.getFullYear()}`;
}

const visible = (filter) => [...live(filter).filter((x) => x.kind !== 'info' && (!filter || matches(x, { tag: filter })) && !(S.settings.hide_done && x.kind === 'task' && x.done_at)), ...overlayItems().filter((x) => x.kind !== 'info'), ...(filter ? [] : (S.ext || []).filter((x) => !x._holiday))];
// Occurrences that touch day d.
const onDay = (occs, d) => occs.filter((o) => o.start.slice(0, 10) <= d && (o.end ? (isTimed(o.end) ? addMin(o.end, -1) : o.end).slice(0, 10) >= d || o.start.slice(0, 10) === d : o.start.slice(0, 10) === d));

function taskChip(o) {
  const x = o.x;
  const blocked = x.kind === 'task' && relsBlocked(x);
  return `<div class="cc task ${o.done ? 'done' : ''} ${theirs(x) ? 'theirs' : ''}" data-ref="${o.ref}" draggable="${!theirs(x)}" style="--c:${colorOf(x)}" title="${esc(x.title)}">
    ${theirs(x) ? `<span class="cb ${o.done ? 'on' : ''}"></span>` : `<button class="cb ${o.done ? 'on' : ''}" data-act="done" data-ref="${o.ref}" aria-label="Done"></button>`}
    <span class="cc-t">${whoTag(x)}${isTimed(o.start) ? `<i>${fmtTime(o.start.slice(11))}</i> ` : ''}${esc(x.title)}</span>${blocked ? '<span class="lock" title="Waiting on another task">⧗</span>' : ''}</div>`;
}
function relsBlocked(x) { return S.R.out(x.id, 'requires').some((r) => { const t = S.byId.get(r.to_id); return t && !t.done_at; }); }
function eventChip(o, d) {
  const x = o.x;
  const cont = o.start.slice(0, 10) < d;
  return `<div class="cc ev ${o.allDay ? 'allday' : ''} ${o.done ? 'done' : ''} ${theirs(x) ? 'theirs' : ''}" data-ref="${o.ref}" draggable="${!theirs(x)}" style="--c:${colorOf(x)}" title="${esc(x.title)}">
    <span class="cc-t">${whoTag(x)}${!o.allDay && !cont ? `<i>${fmtTime(o.start.slice(11))}</i> ` : ''}${esc(x.title)}</span></div>`;
}

// ---------- month ----------
// ISO-8601 week number of the week holding this date (pass its Thursday for weeks that start Sunday or Monday).
const isoWeek = (d) => { const x = new Date(d + 'T12:00Z'); x.setUTCDate(x.getUTCDate() + 3 - ((x.getUTCDay() + 6) % 7)); const y = new Date(Date.UTC(x.getUTCFullYear(), 0, 4)); return 1 + Math.round(((x - y) / 864e5 - 3 + ((y.getUTCDay() + 6) % 7)) / 7); };
export function monthHtml(date, filter) {
  const { from, to, rows } = calRange('month', date);
  const occs = occurrences(visible(filter), from, to);
  const t = today(), month = date.slice(0, 7);
  const heads = Array.from({ length: 7 }, (_, i) => new Date(addDay(from, i) + 'T12:00').toLocaleDateString(undefined, { weekday: 'short' }));
  const cells = [];
  for (let i = 0; i < rows * 7; i++) {
    const d = addDay(from, i);
    if (i % 7 === 0) cells.push(`<a class="mwk" href="#/cal/week/${d}" title="Week ${isoWeek(addDay(d, 3))}">${isoWeek(addDay(d, 3))}</a>`);
    const here = onDay(occs, d);
    const ev = here.filter((o) => o.x.kind === 'event').sort((a, b) => (b.allDay - a.allDay) || a.start.localeCompare(b.start));
    const tk = here.filter((o) => o.x.kind === 'task').sort((a, b) => a.done - b.done || a.start.localeCompare(b.start));
    const all = [...ev.map((o) => eventChip(o, d)), ...tk.map(taskChip)];
    cells.push(`<div class="mcell ${d.slice(0, 7) !== month ? 'out' : ''} ${d === t ? 'today' : ''}" data-day="${d}"${spAttr(d)}>
      <div class="mtop"><a class="mnum" href="#/cal/day/${d}">${Number(d.slice(8))}</a>${spLabel(d)}</div>
      <div class="mlist">${all.join('')}</div></div>`);
  }
  return `<div class="month" style="--rows:${rows}"><div class="mhead"><div class="mwk-h">Wk</div>${heads.map((h) => `<div>${h}</div>`).join('')}</div><div class="mgrid">${cells.join('')}</div></div>`;
}

// ---------- week / day ----------
function lanes(list) {
  // Greedy columns for overlapping blocks; each gets {lane, lanes}.
  const sorted = [...list].sort((a, b) => a.top - b.top || b.h - a.h);
  let group = [], end = -1;
  const flush = () => { const n = Math.max(...group.map((g) => g.lane)) + 1; for (const g of group) g.lanes = n; group = []; };
  for (const b of sorted) {
    if (b.top >= end && group.length) flush();
    const used = new Set(group.filter((g) => g.top + g.h > b.top).map((g) => g.lane));
    let l = 0; while (used.has(l)) l++;
    b.lane = l; group.push(b); end = Math.max(end, b.top + b.h);
  }
  if (group.length) flush();
  return sorted;
}
function blockHtml(b, d) {
  const o = b.o, x = o.x;
  const during = x.kind === 'event' ? relsIn(x.id, 'during', o.key ?? undefined).map((r) => S.byId.get(r.from_id)).filter(Boolean) : [];
  const prep = x.kind === 'event' ? relsIn(x.id, 'before', o.key ?? undefined).map((r) => S.byId.get(r.from_id)).filter((t) => t && !t.done_at) : [];
  const w = 100 / b.lanes;
  const timeTxt = x.kind === 'task' ? 'Due ' + fmtTime(o.start.slice(11)) : `${fmtTime(b.s.slice(11))} – ${fmtTime(b.e.slice(11))}`;
  return `<div class="blk ${x.kind} ${o.done ? 'done' : ''} ${b.h < 34 ? 'short' : ''} ${theirs(x) ? 'theirs' : ''}" data-ref="${o.ref}" data-day="${d}" style="top:${b.top}px;height:${b.h}px;left:calc(${b.lane * w}% + 1px);width:calc(${w}% - 3px);--c:${colorOf(x)}">
    <div class="blk-t">${x.kind === 'task' && !theirs(x) ? `<button class="cb ${o.done ? 'on' : ''}" data-act="done" data-ref="${o.ref}"></button>` : ''}${whoTag(x)}${esc(x.title)}${prep.length ? ` <span class="badge" title="Prep: ${esc(prep.map((t) => t.title).join(', '))}">${prep.length} prep</span>` : ''}</div>
    <div class="blk-s">${timeTxt}${x.fields?.location ? ' · ' + esc(x.fields.location) : ''}</div>
    ${during.length && b.h > 50 ? `<div class="blk-d">${during.map((t) => `<div class="sub ${t.done_at ? 'done' : ''}"><button class="cb ${t.done_at ? 'on' : ''}" data-act="done" data-ref="${t.id}"></button>${esc(t.title)}</div>`).join('')}</div>` : ''}
    ${x.kind === 'event' ? '<div class="grip" data-grip></div>' : ''}</div>`;
}
export function gridHtml(days, filter) {
  const from = days[0], to = days.at(-1);
  const occs = occurrences(visible(filter), from, to);
  const t = today(), now = nowLocal();
  const head = days.map((d) => `<a class="ghead ${d === t ? 'today' : ''}" href="#/cal/day/${d}"${spAttr(d)}><span>${new Date(d + 'T12:00').toLocaleDateString(undefined, { weekday: 'short' })}</span><b>${Number(d.slice(8))}</b>${spLabel(d)}</a>`).join('');
  const allday = days.map((d) => {
    const here = onDay(occs, d).filter((o) => o.allDay);
    const ev = here.filter((o) => o.x.kind === 'event'), tk = here.filter((o) => o.x.kind === 'task' && !planned(o.x));
    return `<div class="gall" data-day="${d}">${ev.map((o) => eventChip(o, d)).join('')}${tk.map(taskChip).join('')}</div>`;
  }).join('');
  const cols = days.map((d) => {
    const blocks = [];
    for (const o of onDay(occs, d).filter((o) => !o.allDay && !planned(o.x))) {
      const s = o.start.slice(0, 10) < d ? d + 'T00:00' : o.start;
      const eRaw = o.x.kind === 'task' ? addMin(o.start, 30) : o.end;
      const e = eRaw.slice(0, 10) > d ? addDay(d, 1) + 'T00:00' : eRaw;
      const top = (minutesBetween(d + 'T00:00', s) / 60) * HOUR;
      const h = Math.max(o.x.kind === 'task' ? 22 : 20, (minutesBetween(s, e) / 60) * HOUR - 2);
      blocks.push({ o, s, e: o.end || e, top, h });
    }
    const nowLine = d === now.slice(0, 10) ? `<div class="nowline" style="top:${(minutesBetween(d + 'T00:00', now) / 60) * HOUR}px"></div>` : '';
    return `<div class="gcol ${d === t ? 'today' : ''}" data-day="${d}">${lanes(blocks).map((b) => blockHtml(b, d)).join('')}${nowLine}</div>`;
  }).join('');
  const hours = Array.from({ length: 24 }, (_, h) => `<div class="ghour"><span>${h ? fmtTime(pad(h) + ':00') : ''}</span></div>`).join('');
  return `<div class="grid" style="--n:${days.length};--hour:${HOUR}px">
    <div class="grow-head"><div class="gcorner"></div>${head}</div>
    <div class="grow-all"><div class="gcorner small muted">all day</div>${allday}</div>
    <div class="gscroll"><div class="gbody"><div class="ghours">${hours}</div>${cols}</div></div></div>`;
}

export function dayAside(d) {
  const t = today();
  const due = live().filter((x) => x.kind === 'task' && !x.rrule && x.due && x.due.slice(0, 10) === d);
  const overdue = d === t ? live().filter((x) => x.kind === 'task' && !x.done_at && !x.rrule && x.due && x.due.slice(0, 10) < t).sort((a, b) => a.due.localeCompare(b.due)) : [];
  const row = (x) => `<div class="trow ${x.done_at ? 'done' : ''}" data-ref="${x.id}" draggable="${!x.done_at}" title="Drag onto the calendar to block out time for it"><button class="cb ${x.done_at ? 'on' : ''}" data-act="done" data-ref="${x.id}"></button><span class="dot" style="--c:${itemColor(x)}"></span><span class="grow">${esc(x.title)}</span><span class="muted small">${x.due.slice(0, 10) !== d ? esc(fmtDay(x.due.slice(0, 10))) : isTimed(x.due) ? fmtTime(x.due.slice(11)) : ''}</span></div>`;
  return `<aside class="dayside">
    ${overdue.length ? `<h3>Overdue</h3>${overdue.map(row).join('')}` : ''}
    <h3>Due ${d === t ? 'today' : fmtDay(d)}</h3>${due.map(row).join('') || '<p class="muted small">Nothing due.</p>'}
    <button class="btn sm ghost" data-act="new" data-kind="task" data-due="${d}">+ Task</button>
  </aside>`;
}

// ---------- interactions ----------
const refItem = (ref) => { const [id, occ] = ref.split('@'); return { x: S.byId.get(id) || S.foreign?.get(id) || S.extById?.get(id), occ: occ || null }; };
export function openRef(ref) {
  const { x, occ } = refItem(ref);
  if (!x) return;
  if (x._ext) extSheet(x, occ);
  else if (theirs(x)) foreignSheet(x, occ);
  else openSheet({ item: x, occ });
}
// Moves one occurrence (or a one-off item) to a new start, keeping its length.
export async function moveRef(ref, newStart, newEnd = null) {
  const { x, occ } = refItem(ref);
  if (!x || theirs(x)) return;
  if (x.kind === 'task') {
    const due = isTimed(newStart) ? newStart : newStart.slice(0, 10) + (isTimed(x.due) && !occ ? x.due.slice(10) : '');
    if (occ) await patchItem(x.id, { occ: { [occ]: { start: due } } });
    else await patchItem(x.id, { due });
  } else {
    const o = occurrences([x], occ || x.start.slice(0, 10), occ ? addDay(occ, 400) : x.start.slice(0, 10)).find((q) => (occ ? q.key === occ : true));
    const s0 = o ? o.start : x.start, e0 = o ? o.end : x.end;
    let start = newStart, end = newEnd;
    if (!end) {
      if (isTimed(s0) && isTimed(start)) end = addMin(start, minutesBetween(s0, e0));
      else if (!isTimed(s0) && !isTimed(start)) end = addDay(start, dayDiff(s0, e0));
      else if (isTimed(start)) end = addMin(start, 60);
      else end = start;
    }
    if (occ) await patchItem(x.id, { occ: { [occ]: { start, end } } });
    else await patchItem(x.id, { start, end });
  }
  window.dispatchEvent(new Event('life:changed'));
}

export function mountCal(root) {
  // Month view: tapping empty space in a day opens that day on a phone, or starts a new event there on a computer.
  root.addEventListener('click', (e) => {
    const cell = e.target.closest('.mcell[data-day]');
    if (!cell || e.target.closest('.cc, a, button')) return;
    const d = cell.dataset.day;
    if (matchMedia('(max-width: 700px)').matches) location.hash = '#/cal/day/' + d;
    else openSheet({ kind: 'event', prefill: { start: d, end: d } });
  });
  // Month and all-day rows: native drag and drop between days.
  root.addEventListener('dragstart', (e) => {
    const c = e.target.closest('.cc[data-ref], .dayside .trow[data-ref][draggable=true]');
    if (!c) return;
    e.dataTransfer.setData('text/life-ref', c.dataset.ref);
    e.dataTransfer.effectAllowed = 'move';
  });
  root.addEventListener('dragover', (e) => { const cell = e.target.closest('.mcell[data-day], .gall[data-day], .gcol[data-day]'); if (cell) { e.preventDefault(); cell.classList.add('drop'); } });
  root.addEventListener('dragleave', (e) => { e.target.closest?.('.drop')?.classList.remove('drop'); });
  root.addEventListener('drop', async (e) => {
    const cell = e.target.closest('.mcell[data-day], .gall[data-day], .gcol[data-day]');
    const ref = e.dataTransfer.getData('text/life-ref');
    $$('.drop', root).forEach((c) => c.classList.remove('drop'));
    if (!cell || !ref) return;
    e.preventDefault();
    const { x, occ } = refItem(ref);
    if (!x) return;
    // Dropped on a time: a task gets a work block there; an event moves there.
    if (cell.classList.contains('gcol')) {
      const r = cell.getBoundingClientRect();
      const m = Math.max(0, Math.min(1440 - SNAP, Math.round(((e.clientY - r.top) / HOUR) * 60 / SNAP) * SNAP));
      const start = `${cell.dataset.day}T${pad(Math.floor(m / 60))}:${pad(m % 60)}`;
      if (x.kind === 'task' && !x.rrule) return planTime(x, { start }).catch((err) => toast(err.message));
      return moveRef(ref, start).catch((err) => toast(err.message));
    }
    const cur = occ ? occurrences([x], occ, addDay(occ, 400)).find((q) => q.key === occ)?.start : x.kind === 'event' ? x.start : x.due;
    if (!cur) return;
    const day = cell.dataset.day;
    if (cur.slice(0, 10) === day) return;
    await moveRef(ref, day + (isTimed(cur) ? cur.slice(10) : '')).catch((err) => toast(err.message));
  });
  // Time grid: drag empty space to create, drag a block to move, drag its grip to resize.
  root.addEventListener('pointerdown', (e) => {
    if (e.button !== 0 || e.target.closest('[data-act]')) return;
    const col = e.target.closest('.gcol');
    if (!col) return;
    const blk = e.target.closest('.blk');
    const grip = e.target.closest('[data-grip]');
    const body = col.parentElement;
    const minAt = (cy, c = col) => { const r = c.getBoundingClientRect(); return Math.max(0, Math.min(1440, Math.round(((cy - r.top) / HOUR) * 60 / SNAP) * SNAP)); };
    const colAt = (cx) => $$('.gcol', body).find((c) => { const r = c.getBoundingClientRect(); return cx >= r.left && cx < r.right; }) || col;
    const at = (c, m) => (m >= 1440 ? addDay(c.dataset.day, 1) + 'T00:00' : `${c.dataset.day}T${pad(Math.floor(m / 60))}:${pad(m % 60)}`);
    const y0 = e.clientY, x0 = e.clientX;
    let moved = false;
    if (!blk) {
      const m0 = minAt(e.clientY);
      let ghost = null, m1 = m0 + 60;
      const mv = (ev) => {
        if (!moved && Math.abs(ev.clientY - y0) < 5) return;
        moved = true;
        m1 = Math.max(m0 + SNAP, minAt(ev.clientY));
        if (!ghost) { ghost = document.createElement('div'); ghost.className = 'blk ghost'; col.appendChild(ghost); }
        ghost.style.cssText = `top:${(m0 / 60) * HOUR}px;height:${((m1 - m0) / 60) * HOUR}px;left:1px;width:calc(100% - 3px)`;
        ghost.textContent = `${fmtTime(at(col, m0).slice(11))} – ${fmtTime(at(col, m1).slice(11))}`;
      };
      const up = () => {
        window.removeEventListener('pointermove', mv); window.removeEventListener('pointerup', up);
        ghost?.remove();
        const s = Math.floor(m0 / 30) * 30;
        openSheet({ kind: 'event', prefill: moved ? { start: at(col, m0), end: at(col, m1) } : { start: at(col, s), end: at(col, Math.min(1440, s + 60)) } });
      };
      window.addEventListener('pointermove', mv); window.addEventListener('pointerup', up);
      return;
    }
    const ref = blk.dataset.ref;
    const { x } = refItem(ref);
    if (!x || theirs(x)) { const upT = () => { window.removeEventListener('pointerup', upT); openRef(ref); }; window.addEventListener('pointerup', upT); return; }
    const top0 = parseFloat(blk.style.top), h0 = parseFloat(blk.style.height);
    let target = null;
    const mv = (ev) => {
      if (!moved && Math.abs(ev.clientY - y0) < 5 && Math.abs(ev.clientX - x0) < 5) return;
      if (!moved) { moved = true; blk.classList.add('dragging'); blk.setPointerCapture?.(e.pointerId); }
      const dy = Math.round(((ev.clientY - y0) / HOUR) * 60 / SNAP) * SNAP;
      if (grip) {
        const h = Math.max(SNAP, (h0 / HOUR) * 60 + dy);
        blk.style.height = (h / 60) * HOUR + 'px';
        target = { resize: h };
      } else {
        const c = colAt(ev.clientX);
        if (c !== blk.parentElement) c.appendChild(blk);
        const m = Math.max(0, Math.min(1440 - SNAP, Math.round(((top0 / HOUR) * 60 + dy) / SNAP) * SNAP));
        blk.style.top = (m / 60) * HOUR + 'px';
        blk.style.left = '1px'; blk.style.width = 'calc(100% - 3px)';
        target = { col: c, m };
      }
    };
    const up = async () => {
      window.removeEventListener('pointermove', mv); window.removeEventListener('pointerup', up);
      if (!moved) return openRef(ref);
      try {
        if (target?.resize) {
          const { occ } = refItem(ref);
          const o = occ ? occurrences([x], occ, addDay(occ, 400)).find((q) => q.key === occ) : { start: x.start };
          await moveRef(ref, o.start, addMin(o.start, target.resize));
        } else if (target && x.kind === 'task' && !x.rrule) await planTime(x, { start: at(target.col, target.m) }); // a task dragged to a time gets a work block there
        else if (target) await moveRef(ref, at(target.col, target.m));
      } catch (err) { toast(err.message); window.dispatchEvent(new Event('life:changed')); }
    };
    window.addEventListener('pointermove', mv); window.addEventListener('pointerup', up);
  });
}
export function scrollGrid(root) {
  const sc = $('.gscroll', root);
  if (!sc) return;
  const n = nowLocal();
  const firstTimed = $$('.blk', sc).map((b) => parseFloat(b.style.top)).sort((a, b) => a - b)[0];
  const nowTop = (Number(n.slice(11, 13)) - 1) * HOUR;
  const showsToday = !!$('.gcol.today', sc);
  sc.scrollTop = Math.max(0, (showsToday ? Math.min(nowTop, firstTimed ?? nowTop) : Math.min(firstTimed ?? 8 * HOUR, 8 * HOUR)) - 8);
}
