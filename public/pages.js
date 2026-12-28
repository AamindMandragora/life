// Today, tag pages, item pages, settings, sign-in.
import { S, $, $$, esc, toast, api, saveSetting, saveTag, setToken, today, nowLocal, fmtWhen, fmtSpan, fmtDay, fmtTime, kindLabel, itemColor, tagColor, tagCfg, md, relsIn, relsOut, repeatText, blockedBy, REL, isTimed, addDay, tagTop, hasTag, PALETTE, tagLabel, applyAccent, live, isArchived, ask } from '/ui.js';
import { occurrences, matches } from '/core.js';
import { widgetFrame, mountWidgets, widgetsFor } from '/widgets.js';
import { friendsPanel, PERSON_COLORS } from '/together.js';
import { enable, test, status } from '/notify.js';
import { calsPanel } from '/extcal.js';
import { specialPanel, spToday } from '/special.js';
import { schoolPanel } from '/school.js';
import { leaveFor } from '/places.js';

const ago = (iso) => { const m = Math.round((Date.now() - Date.parse(iso)) / 60000); return m < 60 ? m + ' min ago' : m < 1440 ? Math.round(m / 60) + ' h ago' : Math.round(m / 1440) + ' d ago'; };
async function pushState() {
  const el = document.getElementById('push-state');
  if (!el) return;
  const s = await status().catch(() => null);
  if (!s) { el.textContent = ''; return; }
  const lines = [];
  if (s.blocker) lines.push(s.blocker);
  else if (s.permission !== 'granted') lines.push('Off on this device.');
  else if (s.subscribed && s.server?.this_device) lines.push('On for this device.');
  else lines.push('Allowed, but not connected yet: tap "Turn on for this device".');
  if (s.server) lines.push(`${s.server.devices} device${s.server.devices === 1 ? '' : 's'} on in total.`);
  if (s.server?.last) lines.push(`Last reminder ${ago(s.server.last.at)}: ${s.server.last.sent.join(', ')}.`);
  if (s.server && !s.server.configured) lines.push('The server has no push key set up.');
  el.textContent = lines.join(' ');
}

const evRow = (o) => `<div class="evb" style="--c:${itemColor(o.x)}"><div class="trow ev" data-ref="${o.ref}"><span class="when">${o.allDay ? 'all day' : fmtTime(o.start.slice(11))}</span>${ownTask(o)}<span class="grow">${esc(o.x.title)}${o.x.fields?.location ? ` <span class="muted small">${esc(o.x.fields.location)}</span>` : ''}${leaveFor(o)}</span>${o.allDay ? '' : `<span class="muted small">${fmtTime(o.end.slice(11))}</span>`}</div>${hangs(o)}</div>`;
// Tasks hung on an event (before / during / after), listed under it with their own checkboxes.
function hangs(o) {
  const day = o.start.slice(0, 10);
  const ts = ['before', 'during', 'after'].flatMap((t) => relsIn(o.x.id, t, o.key ?? undefined).map((r) => [t, S.byId.get(r.from_id)])).filter(([t, x]) => x && !x.deleted_at && !(t === 'during' && x.title === o.x.title));
  if (!ts.length) return '';
  const row = ([t, x]) => {
    const ref = x.rrule ? x.id + '@' + day : x.id;
    const done = x.rrule ? !!x.occ?.[day]?.done_at : !!x.done_at;
    const tag = t === 'before' ? '<span class="hk">before</span>' : t === 'after' ? '<span class="hk">after</span>' : '';
    return `<div class="hang ${done ? 'done' : ''}" data-ref="${ref}"><button class="cb ${done ? 'on' : ''}" data-act="done" data-ref="${ref}"></button><span class="ht">${esc(x.title)}</span>${tag}</div>`;
  };
  return `<div class="hangs">${ts.map(row).join('')}</div>`;
}
// A work block named after its task: the task's checkbox goes on the block itself.
function ownTask(o) {
  const r = relsIn(o.x.id, 'during', o.key ?? undefined).map((r) => S.byId.get(r.from_id)).find((x) => x && !x.deleted_at && x.title === o.x.title);
  if (!r) return '';
  const day = o.start.slice(0, 10), done = r.rrule ? !!r.occ?.[day]?.done_at : !!r.done_at;
  return `<button class="cb ${done ? 'on' : ''}" data-act="done" data-ref="${r.rrule ? r.id + '@' + day : r.id}" title="Done"></button>`;
}
const taskRow = (x, opts = {}) => {
  const bl = blockedBy(x);
  return `<div class="trow ${x.done_at ? 'done' : ''}" data-ref="${opts.ref || x.id}"><button class="cb ${(opts.done ?? x.done_at) ? 'on' : ''}" data-act="done" data-ref="${opts.ref || x.id}"></button><span class="dot" style="--c:${itemColor(x)}"></span>
  <span class="grow">${esc(x.title)}${bl.length ? ` <span class="lock small">⧗ ${esc(bl[0].title)}</span>` : ''}</span><span class="small ${opts.warn ? 'warn' : 'muted'}">${esc(opts.when ?? fmtWhen(x.due))}</span></div>`;
};

// ---------- Today ----------
// The Today headline: deadpan, and about your actual day. One line per quarter of the day, so it doesn't flicker.
function headline({ overdue, left, done, evs, t }) {
  const h = new Date().getHours();
  const dow = new Date(t + 'T12:00').getDay();
  const n = (S.name || '').split(' ')[0];
  const name = n && n !== 'Me' ? n : 'you';
  const pools = [];
  if (h < 5) pools.push([`Go to bed, ${name}.`, 'Sleep is also on the list. It’s overdue.', 'Bold of you to be awake.', 'Nothing you do now counts. Go to bed.']);
  if (overdue >= 5) pools.push([`${overdue} things are overdue. They’ve started a group chat.`, 'Your backlog has a backlog.', `${overdue} overdue. They know where you live.`]);
  else if (overdue > 0) pools.push([overdue === 1 ? 'One overdue task is staring at you. Stare back.' : `${overdue} things are overdue. Not great, not terrible.`, 'Something’s overdue. You know what you did.']);
  if (left === 0 && done > 0) pools.push(['Everything’s done. Suspicious.', `All done. Go outside, ${name}.`, 'Nothing left. Who even are you?']);
  if (left === 0 && done === 0 && !evs && !overdue) pools.push(['Nothing due. Don’t get used to it.', 'An empty day. Fill it or don’t.']);
  if (evs >= 4) pools.push([`${evs} things on the calendar. Eat something.`]);
  if (dow === 1) pools.push(['It’s Monday. Nobody’s happy about it.']);
  if (dow === 5) pools.push(['It’s Friday. Do one thing and call it a week.']);
  if (dow === 0 || dow === 6) pools.push(['It’s the weekend. The tasks don’t know that.']);
  if (h >= 5 && h < 12) pools.push([`Morning, ${name}. The tasks woke up before you.`, 'Up and at ’em. Or just up.']);
  else if (h >= 12 && h < 17) pools.push(['Do the one you’re avoiding.', 'Post-lunch slump detected. Push through.']);
  else if (h >= 17) pools.push([`Evening, ${name}. One more, then dinner.`, 'The day isn’t over until you say it is.']);
  const lines = pools.slice(0, 2).flat(); // the two most relevant moods
  const seed = [...(t + Math.floor(h / 6))].reduce((a, c) => (a * 31 + c.charCodeAt(0)) >>> 0, 7);
  return lines[seed % lines.length];
}
// The nearest "why" for an item: its own page's, or the closest parent page that has one.
export function whyOf(x) {
  for (const t of x?.tags || []) { const p = t.split('/'); for (let i = p.length; i > 0; i--) { const w = tagCfg(p.slice(0, i).join('/')).why; if (w) return w; } }
  return '';
}
export function homePage(root) {
  const t = today();
  const occs = occurrences([...live(), ...(S.ext || []).filter((x) => !x._holiday)], t, addDay(t, 1));
  const evs = occs.filter((o) => o.x.kind === 'event' && o.start.slice(0, 10) <= t);
  const tomorrow = occs.filter((o) => o.x.kind === 'event' && o.start.slice(0, 10) === addDay(t, 1));
  const dueToday = occs.filter((o) => o.x.kind === 'task' && o.start.slice(0, 10) === t);
  const overdue = live().filter((x) => matches(x, { kind: 'task', due: 'overdue' }, t)).sort((a, b) => a.due.localeCompare(b.due));
  const soon = live().filter((x) => x.kind === 'task' && !x.done_at && !x.rrule && x.due.slice(0, 10) > t && x.due.slice(0, 10) <= addDay(t, 7)).sort((a, b) => a.due.localeCompare(b.due));
  const now = nowLocal();
  const next = evs.find((o) => !o.allDay && o.end > now);
  const ws = widgetsFor('home');
  const d = new Date(t + 'T12:00');
  const doneToday = dueToday.filter((o) => o.done).length;
  const line = headline({ overdue: overdue.length, left: dueToday.length - doneToday, done: doneToday, evs: evs.length, t });
  const pressing = [...overdue, ...dueToday.filter((o) => !o.done).map((o) => o.x), ...soon].find((x) => whyOf(x));
  const why = pressing ? `<p class="why-line"><b>${esc(pressing.title)}</b>${esc(whyOf(pressing))}</p>` : '';
  root.innerHTML = `<div class="page today">
    <header class="mast"><div class="mast-day">${d.getDate()}</div><div class="mast-r"><div class="mast-when">${esc(d.toLocaleDateString(undefined, { weekday: 'long' }))}<span>${esc(d.toLocaleDateString(undefined, { month: 'long', year: 'numeric' }))}</span></div><h1>${esc(line)}</h1></div></header>
    ${spToday(t, addDay)}${why}
    ${next ? `<p class="lede">${next.start <= now ? 'Now' : 'Next'}: <b>${esc(next.x.title)}</b> <span class="muted">${next.start <= now ? 'until ' + fmtTime(next.end.slice(11)) : 'at ' + fmtTime(next.start.slice(11))}</span></p>` : ''}
    <div class="today-grid">
      <section class="panel tl"><h2>Schedule</h2>${evs.map(evRow).join('') || '<p class="muted">Nothing scheduled.</p>'}
        ${tomorrow.length ? `<h3 class="sub">Tomorrow</h3>${tomorrow.map(evRow).join('')}` : ''}
        <button class="btn sm ghost" data-act="new" data-kind="event" data-start="${t}">+ Event</button></section>
      <section class="panel td"><h2>To do</h2>
        ${overdue.length ? `<h3 class="sub warn">Overdue</h3>${overdue.map((x) => taskRow(x, { warn: true, when: fmtDay(x.due.slice(0, 10)) })).join('')}` : ''}
        <h3 class="sub">Due today</h3>${dueToday.map((o) => taskRow(o.x, { ref: o.ref, done: o.done, when: isTimed(o.start) ? fmtTime(o.start.slice(11)) : '' })).join('') || '<p class="muted small">Nothing due today.</p>'}
        ${soon.length ? `<h3 class="sub">Next 7 days</h3>${soon.map((x) => taskRow(x)).join('')}` : ''}
        <button class="btn sm ghost" data-act="new" data-kind="task" data-due="${t}">+ Task</button></section>
    </div>
    ${ws.length ? `<div class="widgets">${ws.map(widgetFrame).join('')}</div>` : ''}
  </div>`;
  mountWidgets(root);
}

// ---------- tag page: the top tag, with a section per subtag ----------
export function tagPage(root, path) {
  // Any tag is a page: "school" shows everything under it, "school/CS 374" just that course. Direct children are sections.
  const top = path;
  const depth = top.split('/').length;
  const cfg = tagCfg(top);
  const t = today();
  const mine = live(top).filter((x) => hasTag(x, top));
  const away = isArchived(top);
  const childOf = (tg) => tg.split('/').slice(0, depth + 1).join('/');
  const subs = [...new Set(mine.flatMap((x) => x.tags.filter((tg) => tg.startsWith(top + '/')).map(childOf)))].filter((s) => away || !isArchived(s)).sort();
  const sectionOf = (x) => { const tg = x.tags.find((g) => g.startsWith(top + '/')); return tg ? childOf(tg) : top; };
  const section = (p, label) => {
    const xs = mine.filter((x) => sectionOf(x) === p);
    const occ = occurrences(xs.filter((x) => x.kind === 'event'), t, addDay(t, 13)).slice(0, 8);
    const tasks = xs.filter((x) => x.kind === 'task' && (!x.done_at || x.rrule)).sort((a, b) => a.due.localeCompare(b.due));
    const infos = xs.filter((x) => x.kind === 'info').sort((a, b) => a.title.localeCompare(b.title));
    const done = xs.filter((x) => x.kind === 'task' && x.done_at && !x.rrule).length;
    if (!xs.length && p !== top) return '';
    const name = p === top ? esc(label) : `<a href="#/t/${p.split('/').map(encodeURIComponent).join('/')}">${esc(label)}</a>`;
    return `<section class="tsec" id="sec-${esc(p)}"><div class="tsec-h"><h2>${name}</h2><span class="muted small">${tasks.length} open${done ? ` · ${done} done` : ''}</span><span class="grow"></span>
      <button class="btn sm ghost" data-act="new" data-kind="task" data-tag="${esc(p)}">+ Task</button><button class="btn sm ghost" data-act="new" data-kind="event" data-tag="${esc(p)}">+ Event</button><button class="btn sm ghost" data-act="new" data-kind="info" data-tag="${esc(p)}">+ Info</button></div>
      ${p !== top && tagCfg(p).why ? `<p class="pwhy small">${esc(tagCfg(p).why)}</p>` : ''}
      <div class="tsec-b">
        ${infos.length ? `<div class="infos">${infos.map((x) => `<a class="icard" href="#/i/${x.id}" style="--c:${itemColor(x)}"><b>${esc(x.title)}</b><span class="muted small clip2">${esc((x.body || '').replace(/[#*_\[\]]/g, '').slice(0, 140))}</span>${relsIn(x.id).length ? `<span class="small muted">${relsIn(x.id).length} linked</span>` : ''}</a>`).join('')}</div>` : ''}
        ${tasks.length ? `<div class="list">${tasks.map((x) => taskRow(x, { warn: !x.rrule && x.due.slice(0, 10) < t, when: x.rrule ? repeatText(x) : fmtWhen(x.due) })).join('')}</div>` : ''}
        ${occ.length ? `<h3 class="sub">Coming up</h3><div class="list">${occ.map((o) => `<div class="trow ev" data-ref="${o.ref}"><span class="when">${esc(fmtDay(o.start.slice(0, 10)))}</span><span class="bar" style="--c:${itemColor(o.x)}"></span><span class="grow">${esc(o.x.title)}</span><span class="muted small">${o.allDay ? '' : fmtTime(o.start.slice(11))}</span></div>`).join('')}</div>` : ''}
        ${!xs.length ? '<p class="muted">Nothing here yet.</p>' : ''}
      </div></section>`;
  };
  const crumbs = top.split('/').slice(0, -1).map((_, i, a) => { const p = top.split('/').slice(0, i + 1).join('/'); return `<a href="#/t/${p.split('/').map(encodeURIComponent).join('/')}">${esc(tagLabel(p))}</a>`; });
  const ws = widgetsFor('tag:' + top);
  root.innerHTML = `<div class="page">
    <div class="ph" style="--c:${tagColor(top)}"><span class="swatch" style="--c:${tagColor(top)}"></span><div class="ph-t">${crumbs.length ? `<nav class="crumbs">${crumbs.join('<span>/</span>')}</nav>` : ''}<h1>${esc(cfg.label || tagLabel(top))}</h1>
      ${cfg.why ? `<p class="pwhy">${esc(cfg.why)}</p>` : `<button class="pwhy add" data-act="tagcfg" data-tag="${esc(top)}">Why does this matter to you?</button>`}</div><span class="grow"></span>
      <a class="btn sm ghost" href="#/db?tag=${encodeURIComponent(top)}">As table</a><button class="btn sm ghost" data-act="share" data-kind="tag" data-ref="${esc(top)}" data-label="${esc(cfg.label || tagLabel(top))}">Share</button>${away && !cfg.archived ? '' : `<button class="btn sm ghost" data-act="archive" data-tag="${esc(top)}" data-on="${away ? '' : '1'}">${away ? 'Unarchive' : 'Archive'}</button>`}<button class="btn sm ghost" data-act="tagcfg" data-tag="${esc(top)}">Page settings</button></div>
    ${away ? '<p class="muted small away-note">Archived. Everything here is kept, but it stays off Today, the calendar, reminders and widgets.</p>' : ''}
    ${subs.length ? `<nav class="subnav">${subs.map((s) => `<a href="#sec-${esc(s)}" data-act="jump" data-sec="sec-${esc(s)}">${esc(tagLabel(s))}</a>`).join('')}</nav>` : ''}
    ${ws.length ? `<div class="widgets">${ws.map(widgetFrame).join('')}</div>` : ''}
    ${section(top, subs.length ? 'General' : 'Everything')}
    ${subs.map((s) => section(s, tagLabel(s))).join('')}
  </div>`;
  mountWidgets(root);
}

// Page settings: label, color, and typed fields that items under this tag get.
// Your color: previews as you drag, saves when you let go. It's your highlight and what friends see.
document.addEventListener('input', (e) => { if (e.target.id === 'my-color-pick') applyAccent(e.target.value); });
document.addEventListener('change', async (e) => {
  const c = e.target.id === 'my-color-pick' || e.target.name === 'my-color' ? e.target.value : null;
  if (!c) return;
  if (e.target.id === 'my-color-pick') document.querySelectorAll('input[name=my-color]').forEach((r) => (r.checked = r.value === c));
  else { const pk = document.getElementById('my-color-pick'); if (pk) pk.value = c; }
  applyAccent(c);
  try { const r = await api('me', { method: 'PUT', body: { color: c } }); S.settings.color = r.color; window.dispatchEvent(new Event('life:nav')); } catch (err) { toast(err.message); }
});
// Settings → iPhone. Each route gets a key of its own ("iPhone widget"), made once per visit and built into what you install.
let iosKey = null;
const widgetKey = async () => (iosKey ||= (await api('tokens', { method: 'POST', body: { scope: 'api', label: 'iPhone widget' } })).token);
async function scriptableSource() {
  const s = await (await fetch('/ios/life-widget.js')).text();
  return s.replace('__BASE__', location.origin).replace("const KEY = '';", `const KEY = '${await widgetKey()}';`);
}
export async function iosAction(a) {
  if (a === 'ios-scriptable') {
    const file = JSON.stringify({ always_run_in_app: false, icon: { color: 'deep-purple', glyph: 'calendar-alt' }, name: 'Life', script: await scriptableSource(), share_sheet_inputs: [] });
    const url = URL.createObjectURL(new Blob([file], { type: 'application/octet-stream' }));
    const l = document.createElement('a'); l.href = url; l.download = 'Life.scriptable'; l.click(); setTimeout(() => URL.revokeObjectURL(url), 5000);
    toast('Downloaded. Open it to add it to Scriptable.');
  } else if (a === 'ios-copy') {
    // Safari only lets a tap write the clipboard right away, so hand it the text as a promise.
    const text = scriptableSource();
    const done = typeof ClipboardItem !== 'undefined'
      ? navigator.clipboard.write([new ClipboardItem({ 'text/plain': text.then((t) => new Blob([t], { type: 'text/plain' })) })])
      : text.then((t) => navigator.clipboard.writeText(t));
    await done.then(() => toast('Copied. In Scriptable, tap + and paste.'), () => toast('Could not copy here.'));
  } else if (a === 'ios-connect') {
    location.href = `lifeapp://connect?server=${encodeURIComponent(location.origin)}&key=${encodeURIComponent(await widgetKey())}`;
  }
}
export function tagSettings(top) {
  const d = $('#sheet');
  const cfg = { ...tagCfg(top) };
  const fields = cfg.fields || [];
  const types = ['text', 'number', 'date', 'select', 'check', 'url'];
  d.innerHTML = `<form class="sheet" id="tag-form"><div class="sh-top"><b>Page: ${esc(top)}</b><span class="grow"></span><button type="button" class="x big" data-close>×</button></div>
    <div class="frow"><label>Name</label><div class="fin"><input id="tg-label" value="${esc(cfg.label || '')}" placeholder="${esc(top)}"></div></div>
    <div class="frow"><label>Why</label><div class="fin"><textarea id="tg-why" rows="2" placeholder="Why are you doing this? e.g. So I graduate without an all-nighter.">${esc(cfg.why || '')}</textarea></div></div>
    <div class="frow"><label>Color</label><div class="fin wrap">${PALETTE.map((c) => `<label class="sw"><input type="radio" name="tg-color" value="${c}" ${tagColor(top) === c ? 'checked' : ''}><span style="--c:${c}"></span></label>`).join('')}
      <label class="picker" title="Any color"><input type="radio" name="tg-color" id="tg-custom" value="${esc(tagColor(top))}" ${PALETTE.includes(tagColor(top)) ? '' : 'checked'} hidden><input type="color" id="tg-pick" value="${esc(/^#[0-9a-f]{6}$/i.test(tagColor(top)) ? tagColor(top) : '#4f7cff')}"><span>Custom</span></label></div></div>
    <div class="frow"><label>Sharing</label><div class="fin"><label class="inline"><input type="checkbox" id="tg-private" ${cfg.private ? 'checked' : ''}> Private: friends can't see this page or its items</label></div></div>
    <div class="frow"><label>Order</label><div class="fin"><input type="number" id="tg-order" class="num" value="${esc(cfg.order ?? '')}" placeholder="50"></div></div>
    <div class="frow col"><label>Fields for items tagged ${esc(top)}</label><div id="tg-fields">${fields.map((f, i) => fieldRow(f, i, types)).join('')}</div><button type="button" class="btn sm ghost" id="tg-addf">+ Field</button></div>
    <div class="frow"><label>Rename</label><div class="fin"><input id="tg-rename" placeholder="new tag name"></div></div>
    <div class="sh-foot"><span class="grow"></span><button type="button" class="btn ghost" data-close>Cancel</button><button class="btn primary">Save</button></div></form>`;
  if (!d.open) d.showModal();
  d.onclick = (e) => { if (e.target === d || e.target.closest('[data-close]')) d.close(); const rm = e.target.closest('[data-rmf]'); if (rm) rm.closest('.fdef').remove(); };
  $('#tg-pick').oninput = (e) => { const r = $('#tg-custom'); r.value = e.target.value; r.checked = true; };
  $('#tg-addf').onclick = () => $('#tg-fields').insertAdjacentHTML('beforeend', fieldRow({ key: '', type: 'text' }, Date.now(), types));
  $('#tag-form').onsubmit = async (e) => {
    e.preventDefault();
    const fs = $$('.fdef', d).map((r) => ({ key: r.querySelector('[name=k]').value.trim(), label: r.querySelector('[name=l]').value.trim() || undefined, type: r.querySelector('[name=t]').value, options: r.querySelector('[name=o]').value.split(',').map((s) => s.trim()).filter(Boolean) })).filter((f) => f.key).map((f) => (f.options.length ? f : { ...f, options: undefined }));
    const next = { ...cfg, label: $('#tg-label').value.trim() || undefined, why: $('#tg-why').value.trim() || undefined, color: ((c) => (!cfg.color && top.includes('/') && c === tagColor(top) ? undefined : c))(d.querySelector('[name=tg-color]:checked')?.value), order: $('#tg-order').value === '' ? undefined : Number($('#tg-order').value), fields: fs, private: $('#tg-private').checked || undefined };
    try {
      await saveTag(top, next);
      const rn = $('#tg-rename').value.trim();
      if (rn && rn !== top) { await api('tags/rename', { method: 'POST', body: { from: top, to: rn } }); location.hash = '#/t/' + encodeURIComponent(rn); window.dispatchEvent(new Event('life:reload')); }
      d.close();
      window.dispatchEvent(new Event('life:changed'));
    } catch (err) { toast(err.message); }
  };
}
const fieldRow = (f, i, types) => `<div class="fdef"><input name="k" placeholder="key" value="${esc(f.key)}"><input name="l" placeholder="label" value="${esc(f.label || '')}"><select name="t">${types.map((t) => `<option ${f.type === t ? 'selected' : ''}>${t}</option>`).join('')}</select><input name="o" placeholder="options (select): a, b, c" value="${esc((f.options || []).join(', '))}"><button type="button" class="x" data-rmf>×</button></div>`;

// ---------- an item's own page ----------
export function itemPage(root, id) {
  const x = S.byId.get(id);
  if (!x) { root.innerHTML = '<div class="page"><p class="muted">That item is gone.</p></div>'; return; }
  const outs = relsOut(x.id), ins = relsIn(x.id);
  const relList = (rs, dir) => {
    const by = new Map();
    for (const r of rs) {
      const o = S.byId.get(dir === 'out' ? r.to_id : r.from_id);
      if (!o) continue;
      const word = dir === 'out' ? REL[r.type]?.reads || r.type : REL[r.type]?.inverse || r.type;
      (by.get(word) || by.set(word, []).get(word)).push([o, r]);
    }
    return [...by].map(([w, list]) => `<h3 class="sub">${esc(w[0].toUpperCase() + w.slice(1))}</h3>${list.map(([o, r]) => o.kind === 'task' ? taskRow(o, { when: (r.to_occ ? fmtDay(r.to_occ) + ' · ' : '') + (o.rrule ? repeatText(o) : fmtWhen(o.due)) }) : `<div class="trow" data-ref="${o.id}"><span class="k-dot k-${o.kind}"></span><span class="grow">${esc(o.title)}</span><span class="muted small">${esc(o.kind === 'event' ? (o.rrule ? repeatText(o) : fmtSpan(o)) : kindLabel[o.kind])}${r.to_occ ? ' · ' + esc(fmtDay(r.to_occ)) : ''}</span></div>`).join('')}`).join('');
  };
  const fields = Object.entries(x.fields || {});
  const upcoming = x.rrule ? occurrences([x], today(), addDay(today(), 60)).slice(0, 6) : [];
  root.innerHTML = `<div class="page narrow">
    <div class="ph"><span class="kind-pill k-${x.kind}">${kindLabel[x.kind]}</span><span class="grow"></span><button class="btn sm" data-act="edit" data-ref="${x.id}">Edit</button></div>
    <h1 class="ititle ${x.done_at && x.kind === 'task' ? 'done' : ''}">${x.kind === 'task' && !x.rrule ? `<button class="cb big ${x.done_at ? 'on' : ''}" data-act="done" data-ref="${x.id}"></button>` : ''}${esc(x.title)}</h1>
    <p class="meta">${x.kind !== 'info' ? esc(x.kind === 'event' ? fmtSpan(x) : 'Due ' + fmtWhen(x.due)) : ''}${x.rrule ? ' · ' + esc(repeatText(x)) : ''} ${x.tags.map((t) => `<a class="tag" href="#/t/${encodeURIComponent(tagTop(t))}" style="--c:${tagColor(t)}">${esc(t)}</a>`).join('')}</p>
    ${fields.length ? `<dl class="fields">${fields.map(([k, v]) => `<dt>${esc(k)}</dt><dd>${/^https?:/.test(String(v)) ? `<a href="${esc(v)}" target="_blank" rel="noopener">${esc(v)}</a>` : esc(v === true ? '✓' : v)}</dd>`).join('')}</dl>` : ''}
    ${x.body ? `<div class="md">${md(x.body)}</div>` : ''}
    ${upcoming.length ? `<h3 class="sub">Next times</h3><div class="list">${upcoming.map((o) => `<div class="trow" data-ref="${o.ref}"><span class="grow">${esc(fmtDay(o.start.slice(0, 10)))}</span><span class="muted small">${o.allDay ? '' : fmtTime(o.start.slice(11))}${o.done ? ' · done' : ''}</span></div>`).join('')}</div>` : ''}
    <div class="relcols">${relList(outs, 'out')}${relList(ins, 'in')}</div>
    <div class="row-btns">${x.kind === 'info' ? `<button class="btn sm ghost" data-act="new" data-kind="task" data-for="${x.id}">+ Task for this</button><button class="btn sm ghost" data-act="new" data-kind="event" data-for="${x.id}">+ Event for this</button>` : ''}
      ${x.kind === 'event' ? `<button class="btn sm ghost" data-act="new" data-kind="task" data-before="${x.id}">+ Prep task</button>` : ''}
      ${x.kind === 'task' && !x.rrule && !x.done_at ? `<button class="btn sm ghost" data-act="plan" data-ref="${x.id}">${relsOut(x.id, 'during').length ? '+ Another work block' : 'Plan time'}</button>` : ''}</div>
  </div>`;
}

const GLOGO = '<svg width="18" height="18" viewBox="0 0 48 48" aria-hidden="true"><path fill="#EA4335" d="M24 9.5c3.5 0 6.6 1.2 9 3.6l6.7-6.7C35.6 2.4 30.2 0 24 0 14.6 0 6.6 5.4 2.6 13.3l7.8 6C12.3 13.6 17.7 9.5 24 9.5z"/><path fill="#4285F4" d="M46.1 24.5c0-1.6-.1-3.1-.4-4.5H24v9h12.4c-.5 2.9-2.2 5.3-4.6 6.9l7.3 5.7c4.3-4 7-9.9 7-17.1z"/><path fill="#FBBC05" d="M10.4 28.7A14.5 14.5 0 0 1 9.5 24c0-1.6.3-3.2.8-4.7l-7.8-6A24 24 0 0 0 0 24c0 3.9.9 7.5 2.6 10.7l7.8-6z"/><path fill="#34A853" d="M24 48c6.5 0 11.9-2.1 15.8-5.8l-7.3-5.7c-2 1.4-4.7 2.3-8.5 2.3-6.3 0-11.7-4.1-13.6-9.8l-7.8 6C6.6 42.6 14.6 48 24 48z"/></svg>';
const PNAME = { google: 'Google' };

// ---------- settings ----------
export async function settingsPage(root) {
  const s = S.settings;
  const tokens = await api('tokens').catch(() => []);
  const providers = await fetch('/auth/providers').then((r) => r.json()).then((d) => d.providers || []).catch(() => []);
  root.innerHTML = `<div class="page narrow"><div class="ph"><h1>Settings</h1></div>
    <section class="panel"><h2>You</h2>
      ${(S.logins || []).map((l) => `<div class="linked">${l.provider === 'google' ? GLOGO : ''}<span>Signed in with ${PNAME[l.provider] || l.provider}${l.login ? ` as <b>${esc(l.login)}</b>` : ''}</span></div>`).join('')}
      <div class="frow"><label>Name</label><div class="fin"><input id="my-name" value="${esc(S.name || '')}" placeholder="What friends see"></div></div>
      <div class="frow"><label>Handle</label><div class="fin"><span class="muted">@</span><input id="my-handle" value="${esc(S.handle || '')}" autocapitalize="off" spellcheck="false"></div></div>
      <div class="frow"><label>Your color</label><div class="fin swatches">${PERSON_COLORS.map((c) => `<label class="sw" style="--c:${c}" title="${c}"><input type="radio" name="my-color" value="${c}" ${(S.settings.color || PERSON_COLORS[0]) === c ? 'checked' : ''}><span></span></label>`).join('')}
        <label class="picker" title="Any color"><input type="color" id="my-color-pick" value="${esc(S.settings.color || PERSON_COLORS[0])}"><span>Custom</span></label></div></div>
      <p class="muted small">Your highlight color in the app, and how friends see you on Together and their calendar.</p>
      <div class="row-btns"><button class="btn sm primary" data-act="rename">Save</button></div></section>
    ${friendsPanel()}
    <section class="panel" id="iphone"><h2>iPhone</h2>
      <div class="ios-opts">
        <div class="ios-opt"><h3>Easiest: Scriptable</h3><p class="muted small">No computer, nothing to sideload. A free app that runs Life as a home-screen widget.</p>
          <ol class="steps"><li><a href="https://apps.apple.com/app/scriptable/id1405459188" target="_blank" rel="noopener">Get Scriptable</a> from the App Store.</li>
            <li>On your iPhone, tap <button class="link" data-act="ios-scriptable">Add Life to Scriptable</button>, then open the download. Your key is already in it.</li>
            <li>Long-press your home screen → + → Scriptable → pick a size (large is the big 2×2) → Add. Tap the widget and pick <b>Life</b>.</li>
            <li>Want a different one? In the same place, type a word in <b>Parameter</b>: <code>todo</code>, <code>next</code>, <code>month</code>, <code>points</code>, <code>goals</code>, <code>habits</code>, <code>score</code>, <code>birthdays</code>, or a page name like <code>school</code>. Add as many as you like.</li></ol>
          <p class="muted small">Download didn't open? <button class="link" data-act="ios-copy">Copy the script</button> and paste it into a new Scriptable script.</p></div>
        <div class="ios-opt"><h3>Or: the Life app</h3><p class="muted small">A real app with its own widget (small, medium, lock screen). Needs <a href="https://sidestore.io" target="_blank" rel="noopener">SideStore</a> or <a href="https://altstore.io" target="_blank" rel="noopener">AltStore</a> on your phone (one-time setup).</p>
          <ol class="steps"><li>Add the Life source: <a class="link" href="sidestore://source?url=https%3A%2F%2Fgithub.com%2FAamindMandragora%2Flife%2Freleases%2Fdownload%2Fios-latest%2Faltstore.json">SideStore</a> · <a class="link" href="altstore://source?url=https%3A%2F%2Fgithub.com%2FAamindMandragora%2Flife%2Freleases%2Fdownload%2Fios-latest%2Faltstore.json">AltStore</a>. Install Life from it.</li>
            <li>Tap <button class="link" data-act="ios-connect">Connect the app</button>. It opens Life and signs it and the widget in.</li>
            <li>Long-press your home screen → + → Life. Swipe through ten widgets (Today, To do, Up next, Calendar, Points, Big goals, Habits, Scoreboard, A page, Birthdays), each in small, medium and large. Tap a box on one to finish a task.</li></ol>
          <p class="muted small">Updates show up in SideStore/AltStore. With a free Apple ID they re-sign the app every 7 days on their own.</p></div>
      </div></section>
    <section class="panel"><h2>Calendar</h2>
      <div class="frow"><label>Week starts</label><div class="fin"><select data-set="week_start"><option value="0" ${Number(s.week_start ?? 0) === 0 ? 'selected' : ''}>Sunday</option><option value="1" ${Number(s.week_start) === 1 ? 'selected' : ''}>Monday</option></select></div></div>
      <div class="frow"><label>Clock</label><div class="fin"><select data-set="clock"><option value="12">12-hour</option><option value="24" ${s.clock === '24' ? 'selected' : ''}>24-hour</option></select></div></div>
      <div class="frow"><label>Time zone</label><div class="fin"><input data-set="tz" value="${esc(s.tz || Intl.DateTimeFormat().resolvedOptions().timeZone)}"></div></div>
      <div class="frow"><label>Done tasks</label><div class="fin"><label class="inline"><input type="checkbox" data-set="hide_done" ${s.hide_done ? 'checked' : ''}> Hide on the calendar</label></div></div>
    </section>
    ${calsPanel()}
    ${specialPanel()}
    ${schoolPanel()}
    <section class="panel"><h2>Notifications</h2><p class="muted small">Events remind 10 minutes ahead (set a <code>remind</code> field in minutes, or <code>none</code>). Tasks remind at their due time, or 9am when they have no time.</p>
      <p class="small" id="push-state">Checking this device…</p>
      <button class="btn sm" data-act="push">Turn on for this device</button> <button class="btn sm ghost" data-act="pushtest">Send a test</button></section>
    <section class="panel"><h2>API, widgets and calendar feed</h2>
      <p class="muted small">Everything in the app goes through the same API. Docs: <a href="/api.md" target="_blank">/api.md</a> · SDK: <code>/sdk.js</code>.</p>
      <div class="list">${tokens.map((t) => `<div class="trow"><span class="grow"><input class="inl" data-token="${t.id}" value="${esc(t.label || '')}" placeholder="${esc(t.scope)}" aria-label="Token name" title="Rename it; saves when you leave the box"> <span class="muted small">${esc(t.scope)} · made ${esc(t.created_at.slice(0, 10))}${t.last_used ? ' · used ' + esc(t.last_used.slice(0, 10)) : ''}</span></span><button class="btn sm ghost danger" data-act="rmtoken" data-id="${t.id}">Revoke</button></div>`).join('')}</div>
      <div class="row-btns"><button class="btn sm" data-act="token" data-scope="api">New API token</button><button class="btn sm" data-act="token" data-scope="feed">New calendar feed</button><button class="btn sm" data-act="token" data-scope="mcp">New MCP link</button></div>
      <pre id="tok-out" class="tokout" hidden></pre></section>
    <section class="panel"><h2>Data</h2><div class="row-btns"><a class="btn sm" href="#" data-act="export">Download a backup</a></div></section>
    <section class="panel"><h2>Account</h2>
      <div class="row-btns"><button class="btn sm" data-act="device">Sign in on another device</button>
        ${providers.filter((p) => !(S.logins || []).some((l) => l.provider === p)).map((p) => `<button class="btn sm" data-act="linklogin" data-p="${p}">${p === 'google' ? GLOGO : ''}Link my ${PNAME[p]} account</button>`).join('')}
        <button class="btn sm ghost" data-act="logout">Sign out</button></div>
      <pre id="dev-out" class="tokout" hidden></pre></section>
  </div>`;
  root.onchange = async (e) => {
    if (e.target.dataset.token) { await api('tokens/' + e.target.dataset.token, { method: 'PATCH', body: { label: e.target.value } }).then(() => toast('Saved'), (err) => toast(err.message)); return; }
    const k = e.target.dataset.set;
    if (!k) return;
    const v = e.target.type === 'checkbox' ? e.target.checked : e.target.value;
    await saveSetting(k, k === 'week_start' ? Number(v) : v);
    toast('Saved');
  };
  pushState();
}

export async function settingsAction(a, b) {
  if (a === 'token') {
    const r = await api('tokens', { method: 'POST', body: { scope: b.dataset.scope, label: { api: 'API token', feed: 'Calendar feed', mcp: 'MCP' }[b.dataset.scope] } });
    const o = $('#tok-out'); o.hidden = false; o.textContent = r.url || r.token;
    toast('Copy it now. It is shown once.');
  } else if (a === 'rmtoken') { if (!(await ask('Revoke this token?', 'Revoke'))) return; await api('tokens/' + b.dataset.id, { method: 'DELETE' }); window.dispatchEvent(new Event('life:changed')); }
  else if (a === 'export') {
    const data = await api('export');
    const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 1)], { type: 'application/json' }));
    const l = document.createElement('a'); l.href = url; l.download = `life-${today()}.json`; l.click(); setTimeout(() => URL.revokeObjectURL(url), 1000);
  } else if (a === 'rename') {
    const name = $('#my-name').value.trim(), handle = $('#my-handle').value.trim();
    if (!name) return toast('Your name cannot be empty');
    const r = await api('me', { method: 'PUT', body: { name, handle } });
    S.name = r.name; S.handle = r.handle; toast('Saved');
    window.dispatchEvent(new Event('life:changed'));
  } else if (a === 'device') {
    // A fresh token as a sign-in link: open it on the other device (it is saved there and removed from the address).
    const r = await api('tokens', { method: 'POST', body: { scope: 'api', label: 'Device sign-in' } });
    const url = `${location.origin}/#/?token=${r.token}`;
    const o = $('#dev-out'); o.hidden = false; o.textContent = url;
    try { await navigator.clipboard.writeText(url); toast('Link copied. Open it on the other device, and keep it private.'); } catch { toast('Open this link on the other device, and keep it private.'); }
  } else if (a === 'linklogin') {
    const r = await api('login-link', { method: 'POST', body: {} });
    location.href = `/auth/${b.dataset.p}?link=${r.code}`;
  } else if (a === 'logout') { setToken(null); location.href = '/auth/logout'; }
  else if (a === 'push') { await enable().catch((e) => toast('Could not turn on notifications: ' + e.message)); pushState(); }
  else if (a === 'pushtest') { await test().catch((e) => toast(e.message)); pushState(); }
}

export async function loginPage(root) {
  let providers = [];
  try { providers = (await (await fetch('/auth/providers')).json()).providers || []; } catch {}
  root.innerHTML = `<div class="login"><h1>Life</h1><p class="muted">Tasks, events and everything else, in one place.</p>
    ${providers.map((p) => `<a class="btn wide oauth" href="/auth/${p}">${p === 'google' ? GLOGO : ''}Continue with ${PNAME[p] || p}</a>`).join('')}
    ${providers.length ? '' : '<form id="login-form"><input name="token" type="password" placeholder="API token" autocomplete="current-password" aria-label="Token"><button class="btn wide primary">Continue</button></form>'}</div>`;
  if ($('#login-form')) $('#login-form').onsubmit = (e) => { e.preventDefault(); setToken(new FormData(e.target).get('token').trim()); location.reload(); };
}
