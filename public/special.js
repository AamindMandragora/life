// Special days tint the calendar: birthdays, anniversaries and holidays.
// settings.special_days: [{title, date: 'YYYY-MM-DD' (year 0000 when you don't know it), repeat: 'yearly'|'monthly', kind}]
// A linked calendar marked "holidays" adds its all-day events as holidays (and they don't also show as chips).
import { S, esc, toast, saveSetting, fmtDay } from '/ui.js';

const isLeap = (y) => (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;
const RANK = { birthday: 0, anniversary: 1, holiday: 2 };
export const KINDS = { birthday: 'Birthday', anniversary: 'Anniversary', holiday: 'Holiday' };
export const spIcon = (x) => ({ anniversary: '♥', birthday: '✱' }[x.kind] || '✦');
const cache = new Map();
let ver = 0;
export const specialsChanged = () => { ver++; cache.clear(); };

export function specialOn(d) {
  const list = S.settings.special_days || [];
  const ck = d + ':' + ver + ':' + list.length + ':' + (S.ext?.length || 0);
  if (cache.has(ck)) return cache.get(ck);
  const [y, m, dd] = d.split('-').map(Number);
  const last = new Date(y, m, 0).getDate();
  const out = [];
  for (const s of list) {
    if (!s || !/^\d{4}-\d{2}-\d{2}$/.test(s.date || '')) continue;
    const [sy, sm, sd] = s.date.split('-').map(Number);
    if (sy && d < s.date) continue;
    let hit = false, label = '';
    if (s.repeat === 'monthly') {
      hit = dd === Math.min(sd, last);
      const n = (y - sy) * 12 + (m - sm);
      if (hit && sy && n) label = n % 12 === 0 ? `${n / 12} year${n > 12 ? 's' : ''}` : `${n} month${n > 1 ? 's' : ''}`;
    } else {
      hit = m === sm && (dd === sd || (sm === 2 && sd === 29 && !isLeap(y) && dd === 28));
      if (hit && sy && y > sy) label = s.kind === 'birthday' ? `turns ${y - sy}` : `${y - sy} year${y - sy > 1 ? 's' : ''}`;
    }
    if (hit) out.push({ ...s, kind: s.kind || 'holiday', label });
  }
  for (const x of S.ext || []) if (x._holiday && x.start <= d && (x.end || x.start) >= d) out.push({ title: x.title, kind: 'holiday', label: '', cal: x._ext });
  out.sort((a, b) => (RANK[a.kind] ?? 3) - (RANK[b.kind] ?? 3));
  cache.set(ck, out);
  return out;
}
// For a day cell: data-sp="kind" (the tint) and a short label.
export const spAttr = (d) => { const x = specialOn(d)[0]; return x ? ` data-sp="${esc(x.kind)}"` : ''; };
export const spShort = (x) => (x.kind === 'anniversary' && x.label ? x.label : x.title);
export function spLabel(d) {
  const sp = specialOn(d);
  if (!sp.length) return '';
  const all = sp.map((x) => x.title + (x.label ? ' · ' + x.label : '')).join(', ');
  return `<span class="sp-l" data-sp="${esc(sp[0].kind)}" title="${esc(all)}">${spIcon(sp[0])}<span>${esc(spShort(sp[0]))}${sp.length > 1 ? ' +' + (sp.length - 1) : ''}</span></span>`;
}
// Today: today's special days, and birthdays/anniversaries in the next week.
export function spToday(t, addDay) {
  const now = specialOn(t).map((x) => `<span data-sp="${esc(x.kind)}">${spIcon(x)} <b>${esc(x.title)}</b>${x.label ? ' · ' + esc(x.label) : ''}</span>`);
  const soon = [];
  for (let i = 1; i <= 7; i++) { const d = addDay(t, i); for (const x of specialOn(d)) if (x.kind !== 'holiday') soon.push(`<span data-sp="${esc(x.kind)}">${spIcon(x)} ${esc(x.title)}${x.label ? ' · ' + esc(x.label) : ''} <i>${i === 1 ? 'tomorrow' : 'in ' + i + ' days'}</i></span>`); }
  return now.length || soon.length ? `<p class="sp-today">${[...now, ...soon].join('')}</p>` : '';
}

// ---------- Settings → Special days ----------
export function specialPanel() {
  const list = (S.settings.special_days || []).map((x, i) => [x, i]).sort(([a], [b]) => a.date.slice(5).localeCompare(b.date.slice(5)));
  return `<section class="panel" id="special"><h2>Birthdays, anniversaries and holidays</h2>
    <p class="muted small">They tint their day on the calendar, and Today gives you a week's notice. Mark a linked calendar as holidays to tint its days too.</p>
    ${list.map(([x, i]) => `<div class="trow" data-sp="${esc(x.kind || 'holiday')}"><span class="sp-ic">${spIcon(x)}</span><span class="grow"><b>${esc(x.title)}</b> <span class="muted small">${esc(x.date.startsWith('0000') ? fmtDay('2000' + x.date.slice(4)).replace(/,? ?2000/, '') : fmtDay(x.date))} · ${x.repeat === 'monthly' ? 'every month' : 'every year'}</span></span><details class="edit"><summary class="btn sm ghost">Edit</summary>${spForm(x, i)}</details></div>`).join('')}
    ${spForm()}</section>`;
}
// The add form, or (with an index) the edit form for one you have.
function spForm(x = {}, i) {
  const edit = i != null, noyear = edit && String(x.date).startsWith('0000');
  const date = edit ? (noyear ? '2000' + x.date.slice(4) : x.date) : '';
  return `<form class="spform" data-form="${edit ? 'sp-edit' : 'sp-add'}" ${edit ? `data-i="${i}"` : ''}>
      <input name="title" placeholder="Name, e.g. Mom's birthday" aria-label="Name" value="${esc(x.title || '')}" required>
      <input name="date" type="date" aria-label="Date" value="${esc(date)}" required>
      <select name="kind" aria-label="Kind">${Object.entries(KINDS).map(([k, v]) => `<option value="${k}" ${(x.kind || 'birthday') === k ? 'selected' : ''}>${v}</option>`).join('')}</select>
      <select name="repeat" aria-label="Repeats"><option value="yearly">Every year</option><option value="monthly" ${x.repeat === 'monthly' ? 'selected' : ''}>Every month</option></select>
      <label class="inline small"><input type="checkbox" name="noyear" ${noyear ? 'checked' : ''}> Year unknown</label>
      <button class="btn sm primary">${edit ? 'Save' : 'Add'}</button>${edit ? `<button type="button" class="btn sm ghost danger" data-act="sp-del" data-i="${i}">Remove</button>` : ''}
    </form>`;
}
export async function addSpecial(form) {
  const f = new FormData(form);
  const title = String(f.get('title') || '').trim().slice(0, 80);
  let date = String(f.get('date') || '');
  if (!title || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return toast('Give it a name and a date.');
  if (f.get('noyear')) date = '0000' + date.slice(4);
  const x = { title, date, kind: String(f.get('kind')), repeat: String(f.get('repeat')) };
  const list = [...(S.settings.special_days || [])], i = form.dataset.i;
  if (i != null && i !== '') list[Number(i)] = x; else list.push(x);
  await saveSetting('special_days', list);
  specialsChanged();
  toast(i != null && i !== '' ? 'Saved' : `Added ${title}.`);
  window.dispatchEvent(new Event('life:changed'));
}
export async function spAction(a, b) {
  if (a !== 'sp-del') return;
  const c = [...(S.settings.special_days || [])]; c.splice(Number(b.dataset.i), 1);
  await saveSetting('special_days', c);
  specialsChanged();
  window.dispatchEvent(new Event('life:changed'));
}
