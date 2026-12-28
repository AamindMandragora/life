// Life app shell: navigation, routing and the actions every screen shares.
import { S, $, esc, toast, live, loadAll, toggleDone, saveTag, AuthError, today, topTags, allTags, liveTags, isArchived, archiveTag, tagCfg, tagColor, tagLabel, isTimed, icon, applyAccent } from '/ui.js';
import { loadCals, linkedCals, pushedCals, calAction, addCal, editCal } from '/extcal.js';
import { addSpecial, spAction, specialsChanged } from '/special.js';
import { schoolAction, saveCanvas } from '/school.js';
import { placesPage, placesAction, savePlace } from '/places.js';
import { sharedPage, shareDialog } from '/share.js';
import { openSheet, bindSheet } from '/sheet.js';
import { planTime } from '/plan.js';
import { monthHtml, gridHtml, dayAside, calTitle, calStep, mountCal, scrollGrid, openRef } from '/cal.js';
import { renderView, loadCfg, DEFAULT_VIEW, TASKS_VIEW } from '/views.js';
import { iosAction, homePage, tagPage, tagSettings, itemPage, settingsPage, settingsAction, loginPage } from '/pages.js';
import { widgetsPage, widgetEditor, notifyWidgets, addStarter } from '/widgets.js';
import { resync } from '/notify.js';
import { goalsPage, goalsAction, goalsSubmit, habitLine, celebrate, refreshProgress } from '/goals.js';
import { togetherPage, PERSON_COLORS, joinPage, makeInvite, loadFriend, personColor, friendsPanel, friendAction, sendRequest } from '/together.js';

const view = $('#view');
let route = { name: 'home' };

function parseRoute() {
  const [path, qs] = location.hash.replace(/^#\/?/, '').split('?');
  const parts = path.split('/').filter(Boolean).map(decodeURIComponent);
  const q = Object.fromEntries(new URLSearchParams(qs || ''));
  const [a, b, c] = parts;
  if (!a) return { name: 'home' };
  if (a === 'cal') {
    const mode = ['month', 'week', 'day'].includes(b) ? b : localStorage.getItem('life-cal') || (innerWidth < 700 ? 'day' : 'week');
    return { name: 'cal', mode, date: /^\d{4}-\d{2}-\d{2}$/.test(c || '') ? c : today() };
  }
  if (a === 'tasks') return { name: 'db', q: {} };
  if (a === 'db') return { name: 'db', q };
  if (a === 'v') return { name: 'view', id: b };
  if (a === 's') return { name: 'shared', id: b };
  if (a === 't' && parts.slice(1).join('/') === 'places') return { name: 'places' }; // the Places view is the places page
  if (a === 't') return { name: 'tag', tag: parts.slice(1).join('/') };
  if (a === 'i') return { name: 'item', id: b };
  if (a === 'widgets') return b ? { name: 'widget', id: b } : { name: 'widgets' };
  if (a === 'settings') return { name: 'settings' };
  if (a === 'together') return { name: 'together' };
  if (a === 'friends') return { name: 'friends' };
  if (a === 'goals') return { name: 'goals' };
  if (a === 'places') return { name: 'places' };
  if (a === 'join') return { name: 'join', code: b };
  return { name: 'home' };
}

function nav() {
  const r = route;
  const on = (cond) => (cond ? 'on' : '');
  const tags = topTags().filter((t) => !isArchived(t));
  // Pages as a tree: every tag path, nested under its parent. Open branches are remembered; the current page's branch is always open.
  const every = liveTags();
  const kids = (p) => every.filter((t) => t.startsWith(p + '/') && !t.slice(p.length + 1).includes('/')).sort((x, y) => (tagCfg(x).order ?? 50) - (tagCfg(y).order ?? 50) || x.localeCompare(y));
  const openSet = treeOpen();
  const node = (t, d) => {
    const ch = kids(t), here = r.name === 'tag' && r.tag === t, inside = r.name === 'tag' && r.tag.startsWith(t + '/');
    const open = ch.length && (openSet.has(t) || inside);
    return `<a class="tnode ${on(here)}" href="#/t/${t.split('/').map(encodeURIComponent).join('/')}" style="--d:${d}">${ch.length ? `<button class="caret ${open ? 'open' : ''}" data-act="tcaret" data-t="${esc(t)}" aria-label="${open ? 'Collapse' : 'Expand'}" aria-expanded="${!!open}"></button>` : '<span class="caret none"></span>'}<span class="swatch" style="--c:${tagColor(t)}"></span><span class="tl">${esc(tagLabel(t))}</span></a>${open ? ch.map((c) => node(c, d + 1)).join('') : ''}`;
  };
  const away = allTags().filter((t) => tagCfg(t).archived), archOpen = away.length && (openSet.has(':archived') || (r.name === 'tag' && isArchived(r.tag)));
  const shared = S.shares?.in || [];
  $('#side').innerHTML = `
    <div class="side-top"><a class="brand" href="#/">Life</a><button class="btn primary sm newbtn" data-act="new" title="New (n)">${icon('plus', 14)} New</button><button class="x sidehide" data-act="sidehide" title="Hide sidebar ([)" aria-label="Hide sidebar">${icon('sidebar', 16)}</button></div>
    <nav class="side-nav">
      <a class="${on(r.name === 'home')}" href="#/">Today</a>
      <a class="${on(r.name === 'cal')}" href="#/cal">Calendar</a>
      <a class="${on(r.name === 'db')}" href="#/db">All items</a>
      <a class="${on(r.name === 'goals')}" href="#/goals">Goals<span class="navpts" id="nav-pts" title="Points this week" ${S.progress ? '' : 'hidden'}>${S.progress?.week ?? ''}</span></a>
      <a class="${on(r.name === 'together')}" href="#/together">Together${S.requests?.incoming?.length ? `<span class="count">${S.requests.incoming.length}</span>` : ''}${S.friends?.length ? `<span class="faces">${S.friends.map((f, i) => `<span class="pdot" style="--pc:${personColor(i + 1, f)}" title="${esc(f.name)}"></span>`).join('')}</span>` : ''}</a>
    </nav>
    <div class="side-h"><span>Pages</span><button class="x" data-act="newpage" title="New page">+</button></div>
    <nav class="side-nav tree">${tags.filter((t) => t !== 'places').map((t) => node(t, 0)).join('') || '<span class="muted small pad-x">Tag something to make a page.</span>'}</nav>
    ${away.length ? `<nav class="side-nav tree"><button class="tnode arch" data-act="archfold" aria-expanded="${archOpen}"><span class="caret ${archOpen ? 'open' : ''}"></span>Archived<span class="muted small">${away.length}</span></button>${archOpen ? away.map((t) => `<a class="tnode ${on(r.name === 'tag' && r.tag === t)}" href="#/t/${t.split('/').map(encodeURIComponent).join('/')}" style="--d:1" title="${esc(t)}"><span class="caret none"></span><span class="swatch" style="--c:${tagColor(t)}"></span><span class="tl">${esc(tagLabel(t))}</span></a>`).join('') : ''}</nav>` : ''}
    ${shared.length ? `<div class="side-h"><span>Shared with you</span></div><nav class="side-nav">${shared.map((s) => `<a class="${on(r.name === 'shared' && r.id === s.id)}" href="#/s/${s.id}"><span class="pdot" style="--pc:${personColor(1 + (S.friends || []).findIndex((f) => f.id === s.owner.id), S.friends?.find((f) => f.id === s.owner.id))}"></span><span class="tl">${esc(s.name)}</span><span class="muted small">${esc(s.owner.name.split(' ')[0])}</span></a>`).join('')}</nav>` : ''}
    <div class="side-h"><span>Views</span></div><nav class="side-nav"><a class="${on(r.name === 'places')}" href="#/places">${icon('pin', 14)}Places</a>${S.views.map((v) => `<a class="${on(r.name === 'view' && r.id === v.id)}" href="#/v/${v.id}">${icon('bookmark', 14)}${esc(v.name)}</a>`).join('')}</nav>
    <nav class="side-nav bottom"><a class="${on(r.name === 'widgets' || r.name === 'widget')}" href="#/widgets">Widgets</a><a class="${on(r.name === 'settings')}" href="#/settings">Settings</a><button type="button" class="install-app" data-act="install">Install app</button></nav>`;
  const title = { places: 'Places', goals: 'Goals', friends: 'Friends', together: 'Together', join: 'Invite', home: 'Today', cal: 'Calendar', db: 'All items', settings: 'Settings', widgets: 'Widgets', widget: 'Widget', item: S.byId.get(r.id)?.title || '', tag: tagLabel(r.tag || ''), shared: (S.shares?.in || []).find((s) => s.id === r.id)?.name || 'Shared', view: S.views.find((v) => v.id === r.id)?.name || 'View' }[r.name];
  $('#mtitle').textContent = title || 'Life';
  document.title = title ? `${title} · Life` : 'Life';
}

function calPage(root) {
  const { mode, date } = route;
  localStorage.setItem('life-cal', mode);
  const filter = localStorage.getItem('life-cal-tag') || '';
  const days = mode === 'week' ? Array.from({ length: 7 }, (_, i) => calRangeDays(date)[i]) : [date];
  const body = mode === 'month' ? monthHtml(date, filter) : mode === 'week' ? gridHtml(days, filter) : `<div class="dayview">${gridHtml(days, filter)}${dayAside(date)}</div>`;
  root.innerHTML = `<div class="page wide cal">
    <div class="calbar">
      <a class="btn sm" href="#/cal/${mode}/${today()}">Today</a>
      <a class="btn sm ghost icon" href="#/cal/${mode}/${calStep(mode, date, -1)}" aria-label="Previous">‹</a><a class="btn sm ghost icon" href="#/cal/${mode}/${calStep(mode, date, 1)}" aria-label="Next">›</a>
      <h1 class="caltitle">${esc(calTitle(mode, date))}</h1><span class="grow"></span>
      ${(S.friends || []).map((f, i) => `<button class="chip ${overlayOn().has(f.id) ? 'on' : ''}" data-act="overlay" data-id="${f.id}" title="Show ${esc(f.name)}'s calendar" style="--pc:${personColor(i + 1, f)}"><span class="pdot"></span> ${esc(f.name)}</button>`).join('')}
      <select id="cal-tag" aria-label="Show"><option value="">Everything</option>${topTags().filter((t) => !isArchived(t)).map((t) => `<option ${filter === t ? 'selected' : ''}>${esc(t)}</option>`).join('')}</select>
      <div class="seg small">${['month', 'week', 'day'].map((m) => `<a class="${m === mode ? 'on' : ''}" href="#/cal/${m}/${date}">${m[0].toUpperCase() + m.slice(1)}</a>`).join('')}</div>
    </div>${body}</div>`;
  $('#cal-tag').onchange = (e) => { localStorage.setItem('life-cal-tag', e.target.value); render(); };
  mountCal(root);
  scrollGrid(root);
}
import { weekStartOf, addDay, occurrences, matches } from '/core.js';
const calRangeDays = (date) => { const s = weekStartOf(date, Number(S.settings.week_start ?? 0)); return Array.from({ length: 7 }, (_, i) => addDay(s, i)); };

let scrollKeep = null;
function render({ keepScroll = false } = {}) {
  route = parseRoute();
  const sc = keepScroll ? { top: document.scrollingElement.scrollTop, grid: $('.gscroll')?.scrollTop } : null;
  nav();
  const root = document.createElement('div');
  root.className = 'screen';
  view.replaceChildren(root);
  const r = route;
  try {
    if (r.name === 'home') { homePage(root); todayGoals(root); }
    else if (r.name === 'cal') calPage(root);
    else if (r.name === 'tasks') renderView(root, loadCfg('tasks', TASKS_VIEW), { key: 'tasks' });
    else if (r.name === 'db') { const cfg = loadCfg('db', DEFAULT_VIEW); if (r.q.tag !== undefined) cfg.tag = r.q.tag; renderView(root, cfg, { key: 'db' }); }
    else if (r.name === 'view') { const v = S.views.find((x) => x.id === r.id); if (!v) root.innerHTML = '<p class="pad muted">No such view.</p>'; else renderView(root, { ...DEFAULT_VIEW, ...v.config }, { saved: v }); }
    else if (r.name === 'tag') tagPage(root, r.tag);
    else if (r.name === 'shared') sharedPage(root, r.id);
    else if (r.name === 'item') itemPage(root, r.id);
    else if (r.name === 'widgets') widgetsPage(root);
    else if (r.name === 'widget') widgetEditor(root, r.id);
    else if (r.name === 'settings') settingsPage(root);
    else if (r.name === 'places') placesPage(root);
    else if (r.name === 'together') togetherPage(root).catch((e) => (root.innerHTML = `<p class="pad warn">${esc(e.message)}</p>`));
    else if (r.name === 'join') joinPage(root, r.code, true);
    else if (r.name === 'goals') goalsPage(root).catch((e) => (root.innerHTML = `<p class="pad warn">${esc(e.message)}</p>`));
    else if (r.name === 'friends') root.innerHTML = `<div class="page narrow"><div class="ph"><a class="muted" href="#/together">‹ Together</a></div>${friendsPanel()}</div>`;
  } catch (e) { console.error(e); root.innerHTML = `<p class="pad warn">${esc(e.message)}</p>`; }
  if (sc) { document.scrollingElement.scrollTop = sc.top; if (sc.grid != null && $('.gscroll')) $('.gscroll').scrollTop = sc.grid; }
  document.body.classList.remove('drawer');
}

// ---------- shared actions ----------
document.addEventListener('click', async (e) => {
  const b = e.target.closest('[data-act]');
  if (!b) {
    // A row, chip or card opens its item.
    const r = e.target.closest('.trow[data-ref], .hang[data-ref], .cc[data-ref], .card[data-ref]');
    if (r && !e.target.closest('a, button, input, select, .editable')) openRef(r.dataset.ref);
    return;
  }
  const a = b.dataset.act;
  try {
    if (a === 'done') {
      e.stopPropagation();
      const [id, occ] = b.dataset.ref.split('@');
      const x = S.byId.get(id);
      const isDone = occ ? !!x?.occ?.[occ]?.done_at : !!x?.done_at;
      const at = b.getBoundingClientRect(); // the row is redrawn before the points pop, so remember where the box was
      await toggleDone(b.dataset.ref, !isDone);
      const undo = { label: 'Undo', run: async () => { await toggleDone(b.dataset.ref, false); refresh(); refreshProgress(); } };
      if (!isDone) { toast(`Done: ${x.title}`, undo); celebrate(b.dataset.ref, { getBoundingClientRect: () => at }).then((c) => c && toast(c.msg, undo)); } else refreshProgress();
      refresh();
    } else if (a === 'open') openRef(b.dataset.ref);
    else if (a === 'edit') openSheet({ item: S.byId.get(b.dataset.ref) });
    else if (a === 'plan') { const t = S.byId.get(b.dataset.ref); if (t) await planTime(t).catch((err) => toast(err.message)); }
    else if (a === 'new') {
      const d = b.dataset;
      const prefill = {};
      if (d.due) prefill.due = d.due;
      if (d.start) prefill.start = isTimed(d.start) ? d.start : d.start + 'T' + String(Math.min(23, new Date().getHours() + 1)).padStart(2, '0') + ':00';
      if (d.tag) prefill.tags = [d.tag];
      const rels = [];
      if (d.for) { rels.push({ type: 'for', dir: 'out', id: d.for }); prefill.tags = S.byId.get(d.for)?.tags || []; }
      if (d.before) { const ev = S.byId.get(d.before); rels.push({ type: 'before', dir: 'out', id: d.before }); prefill.due = ev?.start?.slice(0, 10); prefill.tags = ev?.tags || []; }
      // On a tag page, a calendar or a filtered view, new items inherit what you are looking at.
      if (!d.tag && route.name === 'tag') prefill.tags = [route.tag.split('/')[0]];
      if (!d.due && !d.start && route.name === 'cal' && route.mode === 'day') { prefill.due = route.date; prefill.start = route.date + 'T09:00'; prefill.end = route.date + 'T10:00'; }
      openSheet({ kind: d.kind || (route.name === 'cal' ? 'event' : 'task'), prefill, rels });
    }
    else if (a === 'tagcfg') tagSettings(b.dataset.tag);
    else if (a === 'archive') {
      const t = b.dataset.tag, on = !!b.dataset.on;
      const flip = async (v) => { try { await archiveTag(t, v); } catch (err) { toast(err.message); } window.dispatchEvent(new Event('life:changed')); };
      await flip(on);
      if (isArchived(t) === on) toast(on ? `${tagLabel(t)} archived` : `${tagLabel(t)} is back`, { label: 'Undo', run: () => flip(!on) });
    }
    else if (a === 'archfold') { const s = treeOpen(); s.has(':archived') ? s.delete(':archived') : s.add(':archived'); localStorage.setItem('life-tree', JSON.stringify([...s])); nav(); }
    else if (a === 'newpage') {
      const name = prompt('New page (a tag), e.g. school or gym:');
      if (!name?.trim()) return;
      await saveTag(name.trim().toLowerCase(), {});
      location.hash = '#/t/' + encodeURIComponent(name.trim().toLowerCase());
    }
    else if (a === 'jump') { e.preventDefault(); document.getElementById(b.dataset.sec)?.scrollIntoView({ behavior: 'smooth', block: 'start' }); }
    else if (a === 'menu') document.body.classList.toggle('drawer');
    else if (a === 'sidehide') toggleSide();
    else if (a.startsWith('ios-')) await iosAction(a);
    else if (a.startsWith('cal-')) await calAction(a, b);
    else if (a.startsWith('sp-')) await spAction(a, b);
    else if (a.startsWith('school-')) await schoolAction(a);
    else if (a.startsWith('pl-')) await placesAction(a, b);
    else if (a === 'w-starter') await addStarter(b.dataset.i);
    else if (a === 'tcaret') { e.preventDefault(); e.stopPropagation(); const s = treeOpen(), t = b.dataset.t; s.has(t) ? s.delete(t) : s.add(t); localStorage.setItem('life-tree', JSON.stringify([...s])); nav(); }
    else if (a === 'share') shareDialog(b.dataset.kind, b.dataset.ref, b.dataset.label || 'this');
    else if (a === 'invite') await makeInvite();
    else if (['facc', 'fdrop', 'rmfriend'].includes(a)) await friendAction(a, b);
    else if (['claim', 'rmhabit', 'rmreward', 'rmgoal', 'dispute', 'undispute'].includes(a)) await goalsAction(a, b);
    else if (a === 'overlay') {
      const s = overlayOn();
      if (s.has(b.dataset.id)) s.delete(b.dataset.id); else { s.add(b.dataset.id); await loadFriend(b.dataset.id); }
      localStorage.setItem('life-overlay', JSON.stringify([...s]));
      render({ keepScroll: true });
    }
    else if (['token', 'rmtoken', 'export', 'logout', 'push', 'pushtest', 'device', 'linklogin', 'rename'].includes(a)) { e.preventDefault(); await settingsAction(a, b); }
  } catch (err) { toast(err.message); }
});
document.addEventListener('submit', async (e) => {
  if (['habit', 'reward', 'goal'].includes(e.target.dataset.form)) { e.preventDefault(); await goalsSubmit(e.target).catch((err) => toast(err.message)); return; }
  if (e.target.dataset.form === 'place') { e.preventDefault(); await savePlace(e.target).catch((err) => toast(err.message)); return; }
  if (e.target.dataset.form === 'canvas') { e.preventDefault(); await saveCanvas(e.target).catch((err) => toast(err.message)); return; }
  if (['cal-edit', 'cal-pname'].includes(e.target.dataset.form)) { e.preventDefault(); await editCal(e.target).catch((err) => toast(err.message)); return; }
  if (['sp-add', 'sp-edit'].includes(e.target.dataset.form)) { e.preventDefault(); await addSpecial(e.target).catch((err) => toast(err.message)); return; }
  if (e.target.dataset.form === 'cal-add') { e.preventDefault(); await addCal(e.target).catch((err) => toast(err.message)); return; }
  if (e.target.dataset.form !== 'freq') return;
  e.preventDefault();
  const h = new FormData(e.target).get('handle').trim();
  if (h) await sendRequest(h).catch((err) => toast(err.message));
});
document.addEventListener('keydown', (e) => {
  if (e.target.closest('input, textarea, select, [contenteditable]') || e.metaKey || e.ctrlKey || e.altKey || $('#sheet').open) return;
  const r = route;
  if (e.key === 'n') { e.preventDefault(); $('[data-act=new]')?.click(); }
  else if (e.key === '[') toggleSide();
  else if (e.key === 't') location.hash = r.name === 'cal' ? `#/cal/${r.mode}/${today()}` : '#/';
  else if (r.name === 'cal' && ['m', 'w', 'd'].includes(e.key)) location.hash = `#/cal/${{ m: 'month', w: 'week', d: 'day' }[e.key]}/${r.date}`;
  else if (r.name === 'cal' && (e.key === 'ArrowLeft' || e.key === 'ArrowRight' || e.key === 'j' || e.key === 'k')) location.hash = `#/cal/${r.mode}/${calStep(r.mode, r.date, e.key === 'ArrowLeft' || e.key === 'k' ? -1 : 1)}`;
});

// Today: a strip with today's points and every habit's progress.
async function todayGoals(root) {
  const p = await refreshProgress();
  const ph = root.querySelector('.mast, .ph');
  if (!p || !ph || root.querySelector('.tgoals')) return;
  ph.insertAdjacentHTML('afterend', `<a class="tgoals" href="#/goals"><span class="tg-pts"><b>${p.today_points}</b> pts today · <b>${p.week}</b> this week · level ${p.level}</span>${p.habits.map(habitLine).join('') || '<span class="muted small">Set up a habit (like gym 3× a week) and rewards to earn →</span>'}</a>`);
}
function treeOpen() { try { return new Set(JSON.parse(localStorage.getItem('life-tree') || '[]')); } catch { return new Set(); } }
// The sidebar can be tucked away on a wide screen; a small button brings it back.
function toggleSide(force) {
  const hide = force ?? !document.body.classList.contains('sidehidden');
  document.body.classList.toggle('sidehidden', hide);
  localStorage.setItem('life-side', hide ? 'hidden' : '');
}
if (localStorage.getItem('life-side') === 'hidden') document.body.classList.add('sidehidden');
document.body.insertAdjacentHTML('beforeend', `<button class="sideshow" data-act="sidehide" title="Show sidebar ([)" aria-label="Show sidebar">${icon('sidebar', 16)}</button>`);
function overlayOn() { try { return new Set(JSON.parse(localStorage.getItem('life-overlay') || '[]')); } catch { return new Set(); } }
const refresh = () => { render({ keepScroll: true }); notifyWidgets(); };
window.addEventListener('hashchange', () => { if ($('#sheet').open) $('#sheet').close(); render(); });
window.addEventListener('life:changed', refresh);
window.addEventListener('life:nav', () => nav());
window.addEventListener('life:reload', async () => { await loadAll(); specialsChanged(); applyAccent(S.settings.color || PERSON_COLORS[0]); refresh(); await loadCals().catch(() => {}); refresh(); });
// Stay fresh when you come back to the tab (another device may have changed things).
document.addEventListener('visibilitychange', async () => { if (document.visibilityState === 'visible' && S.loaded && !$('#sheet').open) { await loadAll().catch(() => {}); refresh(); } });
setInterval(() => { if (route.name === 'cal' || route.name === 'home') { if (!$('#sheet').open && !document.querySelector('.dragging')) refresh(); } }, 5 * 60000);

bindSheet();
(async () => {
  const join = location.hash.match(/^#\/join\/([0-9a-f]{32})/);
  try {
    await loadAll();
    applyAccent(S.settings.color || PERSON_COLORS[0]);
    document.body.classList.add('ready');
    render();
    window.dispatchEvent(new Event('life:ready'));
    updateBadge();
    resync();
    refreshProgress();
    // Linked calendars arrive after the first paint.
    if (linkedCals().length || pushedCals().length) loadCals().then(() => render({ keepScroll: true })).catch(() => {});
    // Friends' calendars that were left switched on.
    const on = [...overlayOn()].filter((id) => S.friends?.some((f) => f.id === id));
    if (on.length) { await Promise.all(on.map(loadFriend)).catch(() => {}); if (route.name === 'cal') render({ keepScroll: true }); }
  } catch (e) {
    if (e instanceof AuthError) { document.body.classList.add('signed-out'); return join ? joinPage(view, join[1], false) : loginPage(view); }
    view.innerHTML = `<p class="pad warn">Could not load: ${esc(e.message)}</p>`;
  }
})();
if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(() => {});

// ---------- installed-app extras (see MDN's PWA guides) ----------
// Launches: shortcuts (?new=task), the share sheet (?title&text&url) and web+life: links (?link=web+life:i/<id>).
function launchParams() {
  const q = new URLSearchParams(location.search);
  if (![...q.keys()].some((k) => ['new', 'title', 'text', 'url', 'link'].includes(k))) return;
  history.replaceState(null, '', '/' + location.hash);
  const link = q.get('link');
  if (link) { const path = link.replace(/^web\+life:\/*/i, '').replace(/^#?\/?/, ''); location.hash = '#/' + path; return; }
  const kind = ['task', 'event', 'info'].includes(q.get('new')) ? q.get('new') : null;
  const title = (q.get('title') || '').trim(), text = (q.get('text') || '').trim(), url = (q.get('url') || '').trim();
  if (kind && !title && !text && !url) return openSheet({ kind, prefill: kind === 'task' ? { due: today() } : kind === 'event' ? { start: today(), end: today() } : {} });
  // Something shared in: a note (info) with the link, unless asked for something else.
  const body = [text, url && !text.includes(url) ? url : ''].filter(Boolean).join('\n');
  openSheet({ kind: kind || (url ? 'info' : 'task'), prefill: { title: title || (url ? url.replace(/^https?:\/\//, '').slice(0, 80) : text.slice(0, 80)), body: body || null, ...(kind === 'task' || (!kind && !url) ? { due: today() } : {}) } });
}
window.addEventListener('life:ready', launchParams, { once: true });

// Install: Chrome and Edge offer a prompt we can trigger from the sidebar.
let installEvt = null;
window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); installEvt = e; document.body.classList.add('can-install'); });
window.addEventListener('appinstalled', () => { installEvt = null; document.body.classList.remove('can-install'); toast('Installed. Life is in your apps now.'); });
document.addEventListener('click', async (e) => {
  if (!e.target.closest('[data-act=install]')) return;
  if (installEvt) { installEvt.prompt(); await installEvt.userChoice.catch(() => {}); installEvt = null; document.body.classList.remove('can-install'); }
});

// The number on the app icon: what's overdue or still due today.
export function updateBadge() {
  if (!('setAppBadge' in navigator) || !S.loaded) return;
  const t = today();
  const n = occurrences(live().filter((x) => x.kind === 'task'), t, t).filter((o) => !o.done && o.start.slice(0, 10) === t).length
    + live().filter((x) => matches(x, { kind: 'task', due: 'overdue' }, t)).length;
  (n ? navigator.setAppBadge(n) : navigator.clearAppBadge()).catch(() => {});
}
window.addEventListener('life:changed', () => setTimeout(updateBadge, 300));

// Offline: say so, and say when it's back.
window.addEventListener('offline', () => { document.body.classList.add('offline'); toast("You're offline. You can look around; changes need a connection."); });
window.addEventListener('online', () => { document.body.classList.remove('offline'); toast('Back online.'); window.dispatchEvent(new Event('life:reload')); });
if (!navigator.onLine) document.body.classList.add('offline');
