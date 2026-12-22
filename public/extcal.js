// Linked calendars, read-only on your calendar and Today:
// - Google, Outlook or iCloud calendars by their secret iCal link (settings.calendars), fetched through /api/ics and read here with ical.js;
// - calendars an Apps Script pushes to POST /api/pushcal/<name> (settings "pushcal:<name>").
import { S, esc, api, toast, saveSetting, fmtTime, fmtDay, isTimed } from '/ui.js';

const DEFAULT_COLOR = '#0f9d8a';
S.ext = [];
S.extById = new Map();
S.extErrors = [];

export const linkedCals = () => S.settings.calendars || [];
export const pushedCals = () => Object.entries(S.settings).filter(([k, v]) => k.startsWith('pushcal:') && Array.isArray(v?.events)).map(([k, v]) => ({ key: k, name: k.slice(8), updated: v.updated, count: v.events.length }));
export const calLabel = (name) => S.settings.cal_names?.[name] || name;
const calColor = (name) => linkedCals().find((c) => c.name === name)?.color || S.settings.cal_colors?.[name] || DEFAULT_COLOR;

// A hidden pattern hides every event whose title contains it; "Title @2026-11-23" or "Title @2026-11-23..2026-11-29" only on those days.
export function hiddenEv(title, start = '') {
  return (S.settings.hidden_events || []).some((h) => {
    if (!h) return false;
    const m = h.match(/^(.*?)\s*@(\d{4}-\d{2}-\d{2})(?:\.\.(\d{4}-\d{2}-\d{2}))?$/);
    if (m) { const d = start.slice(0, 10); if (d < m[2] || d > (m[3] || m[2])) return false; }
    return String(title).toLowerCase().includes((m ? m[1] : h).toLowerCase());
  });
}

// ical.js is an ES module, loaded only when you have a linked calendar.
let icalP;
const loadIcal = () => (icalP ||= import('/vendor/ical.min.js').then((m) => m.default || m.ICAL || m).catch((e) => { icalP = null; throw new Error('could not load the calendar reader'); }));

const pad = (n) => String(n).padStart(2, '0');
const localIso = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
const prevDay = (ymd) => { const d = new Date(ymd + 'T12:00'); d.setDate(d.getDate() - 1); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
// Any start/end the outside world sends, as Life's floating local time.
function toLocal(s) {
  s = String(s || '');
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
  if (/[zZ]$|[+-]\d{2}:?\d{2}$/.test(s)) { const d = new Date(s); return isNaN(d) ? s.slice(0, 16) : localIso(d); }
  return s.slice(0, 16);
}

function expand(ICAL, comp, from, to) {
  const res = [];
  const vevents = comp.getAllSubcomponents('vevent');
  const exc = {};
  for (const v of vevents) { const e = new ICAL.Event(v); if (e.isRecurrenceException()) (exc[e.uid] ||= []).push(e); }
  const occ = (e, s, en) => ({ title: e.summary || '(busy)', location: e.location || null, allDay: s.isDate, start: s.isDate ? s.toString() : localIso(s.toJSDate()), end: en ? (en.isDate ? en.toString() : localIso(en.toJSDate())) : null });
  for (const v of vevents) {
    const e = new ICAL.Event(v);
    if (e.isRecurrenceException() || v.getFirstPropertyValue('status') === 'CANCELLED') continue;
    for (const x of exc[e.uid] || []) e.relateException(x);
    if (e.isRecurring()) {
      const it = e.iterator();
      let t, n = 0;
      while ((t = it.next()) && n++ < 5000) {
        if (t.compare(to) > 0) break;
        const d = e.getOccurrenceDetails(t);
        if (d.endDate.compare(from) < 0) continue;
        if (d.item.component.getFirstPropertyValue('status') === 'CANCELLED') continue;
        res.push(occ(d.item, d.startDate, d.endDate));
      }
    } else if (e.startDate && (e.endDate || e.startDate).compare(from) >= 0 && e.startDate.compare(to) <= 0) res.push(occ(e, e.startDate, e.endDate));
  }
  return res;
}

// Read every linked calendar again (the server caches each link for 10 minutes) and rebuild S.ext.
export async function loadCals() {
  const errs = [], evs = [];
  const cals = linkedCals();
  if (cals.length) {
    try {
      const ICAL = await loadIcal();
      const from = ICAL.Time.fromJSDate(new Date(Date.now() - 120 * 864e5), true), to = ICAL.Time.fromJSDate(new Date(Date.now() + 400 * 864e5), true);
      await Promise.all(cals.map(async (c, i) => {
        try {
          const text = await api('ics?i=' + i);
          const comp = new ICAL.Component(ICAL.parse(text));
          for (const tz of comp.getAllSubcomponents('vtimezone')) ICAL.TimezoneService.register(tz);
          for (const e of expand(ICAL, comp, from, to)) evs.push({ ...e, cal: c.name });
        } catch (e) { errs.push(`${c.name}: ${e.message}`); }
      }));
    } catch (e) { errs.push(e.message); }
  }
  for (const p of pushedCals()) for (const e of S.settings[p.key].events) evs.push({ title: e.title, location: e.location, start: toLocal(e.start), end: e.end ? toLocal(e.end) : null, allDay: !!e.allDay || !isTimed(toLocal(e.start)), cal: p.name });
  S.ext = evs.filter((e) => e.start && !hiddenEv(e.title, e.start)).map((e, n) => {
    const allDay = !isTimed(e.start);
    let end = e.end;
    if (allDay) { end = end && !isTimed(end) ? prevDay(end) : e.start; if (end < e.start) end = e.start; } // iCal all-day ends are exclusive; Life's are inclusive
    else if (!end || !isTimed(end) || end < e.start) end = null;
    const hol = !!linkedCals().find((c) => c.name === e.cal)?.holidays;
    return { id: 'ext_' + n, _holiday: hol && allDay, kind: 'event', title: e.title || '(busy)', start: allDay ? e.start.slice(0, 10) : e.start, end, tags: [], fields: { color: calColor(e.cal), ...(e.location ? { location: e.location } : {}) }, _ext: calLabel(e.cal) };
  });
  S.extById = new Map(S.ext.map((x) => [x.id, x]));
  S.extErrors = errs;
  return errs;
}

export function extSheet(x, occ) {
  const d = document.getElementById('sheet');
  const day = (occ || x.start).slice(0, 10);
  const when = isTimed(x.start) ? `${fmtDay(day)}, ${fmtTime(x.start.slice(11))}${x.end ? ' – ' + fmtTime(x.end.slice(11)) : ''}` : fmtDay(day) + (x.end && x.end !== x.start ? ' – ' + fmtDay(x.end) : '') + ' · all day';
  d.innerHTML = `<div class="sheet"><div class="sh-top"><span class="kind-pill"><span class="pdot" style="--pc:${esc(x.fields.color)}"></span> ${esc(x._ext)}</span><span class="grow"></span><button class="x big" data-close aria-label="Close">×</button></div>
    <h2>${esc(x.title)}</h2><p class="muted">${esc(when)}</p>${x.fields.location ? `<p>${esc(x.fields.location)}</p>` : ''}
    <p class="muted small">From a linked calendar, so it's read-only here. Change it where it lives.</p>
    <div class="row-btns"><button class="btn sm ghost" data-hide="once">Hide this one</button><button class="btn sm ghost" data-hide="all">Hide every "${esc(x.title.length > 28 ? x.title.slice(0, 27) + '…' : x.title)}"</button></div></div>`;
  d.onclick = async (e) => {
    if (e.target === d || e.target.closest('[data-close]')) return d.close();
    const h = e.target.closest('[data-hide]');
    if (!h) return;
    const pat = h.dataset.hide === 'once' ? `${x.title} @${day}` : x.title;
    await saveSetting('hidden_events', [...(S.settings.hidden_events || []), pat]);
    d.close();
    await loadCals();
    window.dispatchEvent(new Event('life:changed'));
    toast(h.dataset.hide === 'once' ? 'Hidden on that day.' : 'Hidden. Bring it back in Settings → Linked calendars.');
  };
  if (!d.open) d.showModal();
}

// ---------- Settings → Linked calendars ----------
export function calsPanel() {
  const cals = linkedCals(), pushed = pushedCals(), hidden = S.settings.hidden_events || [];
  const ago = (iso) => { const m = Math.round((Date.now() - Date.parse(iso)) / 60000); return isNaN(m) ? '' : m < 60 ? `${Math.max(1, m)} min ago` : m < 2880 ? `${Math.round(m / 60)} h ago` : `${Math.round(m / 1440)} d ago`; };
  return `<section class="panel" id="cals"><h2>Linked calendars</h2>
    <p class="muted small">Google, Outlook and iCloud calendars show up read-only on your calendar and Today. Paste a calendar's secret iCal link (it ends in .ics). In Google Calendar: the calendar's Settings → Integrate calendar → Secret address in iCal format.</p>
    ${cals.map((c, i) => `<div class="trow"><label class="picker" title="Change its color"><input type="color" data-calcolor="${i}" value="${esc(c.color || DEFAULT_COLOR)}"></label><span class="grow"><b>${esc(c.name)}</b> <span class="muted small">${esc(String(c.url).replace(/^(webcal|https?):\/\//, '').slice(0, 38))}…</span></span><label class="inline small" title="Tint its all-day events like holidays"><input type="checkbox" data-act="cal-hol" data-i="${i}" ${c.holidays ? 'checked' : ''}> Holidays</label><details class="edit"><summary class="btn sm ghost">Edit</summary><form class="calform" data-form="cal-edit" data-i="${i}">
      <input name="name" value="${esc(c.name)}" aria-label="Calendar name" required>
      <input name="url" value="${esc(c.url)}" aria-label="iCal link" autocomplete="off" autocapitalize="off" spellcheck="false" required>
      <button class="btn sm primary">Save</button><button type="button" class="btn sm ghost danger" data-act="cal-del" data-i="${i}">Remove</button></form></details></div>`).join('')}
    ${pushed.map((p) => `<div class="trow"><label class="picker" title="Change its color"><input type="color" data-pushcolor="${esc(p.name)}" value="${esc(calColor(p.name))}"></label><span class="grow"><b>${esc(calLabel(p.name))}</b> <span class="muted small">${calLabel(p.name) !== p.name ? esc(p.name) + ' · ' : ''}sent by a script · ${p.count} events${p.updated ? ' · ' + ago(p.updated) : ''}</span></span><details class="edit"><summary class="btn sm ghost">Edit</summary><form class="calform" data-form="cal-pname" data-name="${esc(p.name)}">
      <input name="name" value="${esc(calLabel(p.name))}" aria-label="Name shown in Life" placeholder="${esc(p.name)}">
      <button class="btn sm primary">Save</button><button type="button" class="btn sm ghost danger" data-act="cal-pdel" data-key="${esc(p.key)}">Remove</button></form></details></div>`).join('')}
    ${S.extErrors.length ? `<p class="warn small">Couldn't read ${esc(S.extErrors.join('; '))}</p>` : ''}
    <form class="calform" data-form="cal-add">
      <input name="name" placeholder="Name, e.g. School" aria-label="Calendar name" required>
      <input name="url" placeholder="https://… .ics" aria-label="iCal link" autocomplete="off" autocapitalize="off" spellcheck="false" required>
      <label class="picker" title="Color"><input name="color" type="color" value="#4f7cff" aria-label="Color"></label>
      <button class="btn sm primary">Link</button>
    </form>
    ${hidden.length ? `<h3 class="sub">Hidden events</h3>${hidden.map((h, i) => `<div class="trow"><input class="inl grow" data-hidden-i="${i}" value="${esc(h)}" aria-label="Hidden pattern" title="Edit it; saves when you leave the box"><button class="btn sm ghost" data-act="cal-unhide" data-i="${i}">Show</button></div>`).join('')}` : ''}
  </section>`;
}
export async function calAction(a, b) {
  if (a === 'cal-del') { const c = [...linkedCals()]; c.splice(Number(b.dataset.i), 1); await saveSetting('calendars', c); }
  else if (a === 'cal-pdel') { await api('settings/' + encodeURIComponent(b.dataset.key), { method: 'DELETE' }); delete S.settings[b.dataset.key]; }
  else if (a === 'cal-hol') { const c = linkedCals().map((x, i) => (i === Number(b.dataset.i) ? { ...x, holidays: b.checked } : x)); await saveSetting('calendars', c); }
  else if (a === 'cal-unhide') { const h = [...(S.settings.hidden_events || [])]; h.splice(Number(b.dataset.i), 1); await saveSetting('hidden_events', h); }
  else return;
  await loadCals();
  window.dispatchEvent(new Event('life:changed'));
}
export async function addCal(form) {
  const f = new FormData(form);
  const name = String(f.get('name') || '').trim().slice(0, 60), url = String(f.get('url') || '').trim();
  if (!name || !url) return toast('Give it a name and a link.');
  if (!/^(https|webcal):\/\//i.test(url)) return toast('That link should start with https:// or webcal://');
  if (linkedCals().some((c) => c.name === name)) return toast('You already have a calendar called that.');
  await saveSetting('calendars', [...linkedCals(), { name, url, color: String(f.get('color') || '#4f7cff') }]);
  const errs = await loadCals();
  const mine = errs.find((e) => e.startsWith(name + ':'));
  toast(mine ? `Linked, but couldn't read it yet: ${mine.slice(name.length + 2)}` : `Linked ${name}.`);
  window.dispatchEvent(new Event('life:changed'));
}

// Settings → Linked calendars → Edit: a linked calendar's name and link, or the name Life shows for a pushed one.
export async function editCal(form) {
  const f = new FormData(form);
  const name = String(f.get('name') || '').trim().slice(0, 60);
  if (form.dataset.form === 'cal-pname') {
    const orig = form.dataset.name, names = { ...(S.settings.cal_names || {}) };
    if (!name || name === orig) delete names[orig]; else names[orig] = name;
    await saveSetting('cal_names', names);
  } else {
    const i = Number(form.dataset.i), url = String(f.get('url') || '').trim();
    if (!name || !url) return toast('Give it a name and a link.');
    if (!/^(https|webcal):\/\//i.test(url)) return toast('That link should start with https:// or webcal://');
    if (linkedCals().some((c, j) => j !== i && c.name === name)) return toast('You already have a calendar called that.');
    await saveSetting('calendars', linkedCals().map((c, j) => (j === i ? { ...c, name, url } : c)));
  }
  await loadCals();
  toast('Saved');
  window.dispatchEvent(new Event('life:changed'));
}

// Linked and pushed calendars: change a color with the picker; it saves when you let go.
document.addEventListener('change', async (e) => {
  const hi = e.target.dataset?.hiddenI;
  if (hi != null) {
    const h = [...(S.settings.hidden_events || [])], v = e.target.value.trim();
    if (v) h[Number(hi)] = v; else h.splice(Number(hi), 1);
    await saveSetting('hidden_events', h);
    await loadCals();
    return window.dispatchEvent(new Event('life:changed'));
  }
  const i = e.target.dataset?.calcolor, name = e.target.dataset?.pushcolor;
  if (i == null && name == null) return;
  if (i != null) await saveSetting('calendars', linkedCals().map((x, j) => (j === Number(i) ? { ...x, color: e.target.value } : x)));
  else await saveSetting('cal_colors', { ...(S.settings.cal_colors || {}), [name]: e.target.value });
  await loadCals();
  window.dispatchEvent(new Event('life:changed'));
});
