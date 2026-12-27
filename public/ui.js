// Shared app state and helpers.
import { relIndex, anchor, isTimed, addDay, addMin, pad, tagTop, tagLeaf, hasTag, normTag, REL, describeRule, dayDiff, liveItems, archivedBy } from '/core.js';

export const S = { items: [], rels: [], tags: {}, views: [], widgets: [], settings: {}, user: null, R: relIndex([]), byId: new Map(), loaded: false };

// ---------- auth + api ----------
let TOKEN = null;
try { TOKEN = localStorage.getItem('life-token'); } catch {}
const hashTok = new URLSearchParams(location.hash.split('?')[1] || '').get('token');
if (hashTok) { TOKEN = hashTok; try { localStorage.setItem('life-token', TOKEN); } catch {} history.replaceState(null, '', '#/'); }
export const setToken = (t) => { TOKEN = t; try { t ? localStorage.setItem('life-token', t) : localStorage.removeItem('life-token'); } catch {} };
export const hasToken = () => !!TOKEN;

export class AuthError extends Error {}
// Small line icons (24px grid, stroke = currentColor).
const ICONS = {
  plus: '<path d="M12 5v14M5 12h14"/>',
  table: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M3 10h18M3 15h18M9 4v16"/>',
  list: '<path d="M4 6h16M4 12h16M4 18h10"/>',
  board: '<rect x="3" y="4" width="5" height="16" rx="1.5"/><rect x="10" y="4" width="5" height="11" rx="1.5"/><rect x="17" y="4" width="4" height="7" rx="1.5"/>',
  search: '<circle cx="11" cy="11" r="6.5"/><path d="M20 20l-4.2-4.2"/>',
  check: '<path d="M5 12.5l4.5 4.5L19 7.5"/>',
  cols: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M9 4v16M15 4v16"/>',
  bookmark: '<path d="M6 3h12v18l-6-4-6 4z"/>',
  pin: '<path d="M12 21s-7-6.2-7-12a7 7 0 0 1 14 0c0 5.8-7 12-7 12z"/><circle cx="12" cy="9" r="2.5"/>',
  sidebar: '<rect x="3" y="4" width="18" height="16" rx="1"/><path d="M9 4v16"/>',
};
// Your color (Settings → You) is also your highlight. The softer tints are mixed from it in style.css.
export function applyAccent(c) {
  const ok = typeof c === 'string' && /^#[0-9a-f]{6}$/i.test(c);
  document.documentElement.style.setProperty('--accent-user', ok ? c : '');
  if (!ok) document.documentElement.style.removeProperty('--accent-user');
}
export const icon = (n, s = 16) => `<svg class="ic" width="${s}" height="${s}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[n] || ''}</svg>`;

export async function api(path, opts = {}) {
  const r = await fetch('/api/' + path, {
    ...opts,
    headers: { ...(TOKEN ? { authorization: 'Bearer ' + TOKEN } : {}), 'x-life': '1', 'content-type': 'application/json', ...(opts.headers || {}) },
    body: opts.body !== undefined && typeof opts.body !== 'string' ? JSON.stringify(opts.body) : opts.body,
  });
  if (r.status === 401) {
    // A saved key that no longer works: forget it and try once more on the sign-in session (cookie), if there is one.
    if (TOKEN && !opts._retry) { setToken(null); return api(path, { ...opts, _retry: true }); }
    throw new AuthError('unauthorized');
  }
  const data = r.headers.get('content-type')?.includes('json') ? await r.json() : await r.text();
  if (!r.ok) throw new Error(data?.error || r.statusText);
  return data;
}
export async function loadAll() {
  const d = await api('all');
  Object.assign(S, d, { loaded: true });
  reindex();
}
export function reindex() {
  S.R = relIndex(S.rels);
  S.byId = new Map(S.items.map((x) => [x.id, x]));
}
// Mutations keep local state in step so the screen updates without a reload.
export async function createItem(x) {
  const made = await api('items', { method: 'POST', body: x });
  const { rels = [], ...item } = made;
  S.items.push(item);
  S.rels.push(...rels.filter((r) => !S.rels.some((q) => q.id === r.id)));
  reindex();
  return item;
}
export async function patchItem(id, p) {
  const n = await api('items/' + encodeURIComponent(id), { method: 'PATCH', body: p });
  const { rels = [], ...item } = n;
  S.items = S.items.map((x) => (x.id === item.id ? item : x));
  for (const r of rels) if (!S.rels.some((q) => q.id === r.id)) S.rels.push(r);
  reindex();
  return item;
}
export async function deleteItem(id) {
  await api('items/' + encodeURIComponent(id), { method: 'DELETE' });
  S.items = S.items.filter((x) => x.id !== id);
  S.rels = S.rels.filter((r) => r.from_id !== id && r.to_id !== id);
  reindex();
}
export async function toggleDone(ref, done) {
  const [id, occ] = ref.split('@');
  const n = await api(`items/${encodeURIComponent(id)}/done`, { method: 'POST', body: { on: occ, undo: !done } });
  S.items = S.items.map((x) => (x.id === n.id ? n : x));
  reindex();
  return n;
}
export async function addRel(from, to, type, occ = null) {
  const r = await api('rels', { method: 'POST', body: { from, to, type, occ } });
  if (!S.rels.some((q) => q.id === r.id)) S.rels.push(r);
  reindex();
  return r;
}
export async function removeRel(id) {
  await api('rels/' + id, { method: 'DELETE' });
  S.rels = S.rels.filter((r) => r.id !== id);
  reindex();
}
export async function saveSetting(key, value) {
  await api('settings/' + encodeURIComponent(key), { method: 'PUT', body: JSON.stringify(value) }); // always JSON, even for a plain string
  S.settings[key] = value;
}
export async function saveTag(path, cfg) {
  await api('tags/' + path.split('/').map(encodeURIComponent).join('/'), { method: 'PUT', body: cfg });
  S.tags[path] = cfg;
}

// ---------- dom ----------
export const $ = (s, el = document) => el.querySelector(s);
export const $$ = (s, el = document) => [...el.querySelectorAll(s)];
export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
// An in-app "are you sure?". The browser's confirm() always answers no inside the iPhone app's web view.
export function ask(msg, ok = 'Delete') {
  let d = document.getElementById('ask');
  if (!d) { d = document.createElement('dialog'); d.id = 'ask'; document.body.appendChild(d); }
  d.innerHTML = `<form method="dialog"><p>${esc(msg)}</p><div class="ask-row"><button class="btn ghost" value="no">Cancel</button><button class="btn primary ${/delete|remove|stop|revoke|drop/i.test(ok) ? 'danger-fill' : ''}" value="yes">${esc(ok)}</button></div></form>`;
  return new Promise((res) => { d.onclose = () => res(d.returnValue === 'yes'); d.returnValue = ''; d.showModal(); d.querySelector('[value=yes]').focus(); });
}
export function toast(msg, action) {
  const t = $('#toast');
  t.innerHTML = esc(msg) + (action ? ` <button class="link" data-toast>${esc(action.label)}</button>` : '');
  t.hidden = false;
  clearTimeout(toast.t);
  if (action) t.querySelector('[data-toast]').onclick = () => { t.hidden = true; action.run(); };
  toast.t = setTimeout(() => (t.hidden = true), action ? 6000 : 2500);
}

// ---------- dates (browser local time) ----------
export const localYmd = (d = new Date()) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
export const today = () => localYmd();
export const nowLocal = () => { const d = new Date(); return `${localYmd(d)}T${pad(d.getHours())}:${pad(d.getMinutes())}`; };
export const weekStartDay = () => Number(S.settings.week_start ?? 0);
const D = (ymd) => new Date(ymd.slice(0, 10) + 'T12:00:00');
export function fmtTime(hhmm) {
  let [h, m] = hhmm.slice(0, 5).split(':').map(Number);
  if (S.settings.clock === '24') return `${pad(h)}:${pad(m)}`;
  const ap = h >= 12 ? 'pm' : 'am';
  h = h % 12 || 12;
  return m ? `${h}:${pad(m)}${ap}` : `${h}${ap}`;
}
export function fmtDay(ymd, opts = {}) {
  const n = dayDiff(today(), ymd);
  if (!opts.long) {
    if (n === 0) return 'Today';
    if (n === 1) return 'Tomorrow';
    if (n === -1) return 'Yesterday';
    if (n > 1 && n < 7) return D(ymd).toLocaleDateString(undefined, { weekday: 'long' });
  }
  return D(ymd).toLocaleDateString(undefined, { weekday: opts.long ? 'long' : 'short', month: 'short', day: 'numeric', year: ymd.slice(0, 4) !== today().slice(0, 4) ? 'numeric' : undefined });
}
export function fmtWhen(d) {
  if (!d) return '';
  return fmtDay(d.slice(0, 10)) + (isTimed(d) ? ' ' + fmtTime(d.slice(11, 16)) : '');
}
export function fmtSpan(x) {
  if (x.kind !== 'event') return fmtWhen(x.due);
  if (!isTimed(x.start)) return x.end && x.end !== x.start ? `${fmtDay(x.start)} – ${fmtDay(x.end)}` : fmtDay(x.start) + ', all day';
  const sameDay = x.start.slice(0, 10) === x.end.slice(0, 10);
  return `${fmtWhen(x.start)} – ${sameDay ? fmtTime(x.end.slice(11, 16)) : fmtWhen(x.end)}`;
}
export const monthName = (ymd) => D(ymd).toLocaleDateString(undefined, { month: 'long', year: 'numeric' });
export const minText = (m) => (m >= 60 ? `${Math.floor(m / 60)}h${m % 60 ? ' ' + (m % 60) + 'm' : ''}` : `${m}m`);

// ---------- tags and colors ----------
export const PALETTE = ['#4f7cff', '#e5534b', '#2da44e', '#bf8700', '#8250df', '#d4558a', '#1b9aaa', '#e16f24', '#6e7781'];
function hash(s) { let h = 0; for (const c of s) h = (h * 31 + c.charCodeAt(0)) | 0; return Math.abs(h); }
export const tagCfg = (t) => S.tags[t] || {};
export const tagLabel = (t) => tagCfg(t).label || tagLeaf(t);
export const tagColor = (t) => tagCfg(t).color || tagCfg(tagTop(t)).color || PALETTE[hash(tagTop(t)) % PALETTE.length];
export const itemColor = (x) => (x.fields?.color) || (x.tags?.length ? tagColor(x.tags[0]) : 'var(--ink-3)');
export function allTags() {
  const set = new Set(Object.keys(S.tags));
  for (const x of S.items) for (const t of x.tags || []) { set.add(t); const parts = t.split('/'); for (let i = 1; i < parts.length; i++) set.add(parts.slice(0, i).join('/')); }
  return [...set].sort();
}
// Archived pages: live() is your items without them (or with, when you ask for an archived tag).
export const live = (tag) => liveItems(S.items, S.tags, tag);
export const isArchived = (t) => !!archivedBy(S.tags, t);
export const liveTags = () => allTags().filter((t) => !isArchived(t));
export async function archiveTag(path, on) {
  const { archived, ...cfg } = tagCfg(path);
  await saveTag(path, on ? { ...cfg, archived: true } : cfg);
}
export const topTags = () => [...new Set(allTags().map(tagTop))].sort((a, b) => (tagCfg(a).order ?? 50) - (tagCfg(b).order ?? 50) || a.localeCompare(b));
export function fieldKeys(items = S.items) {
  const ks = new Set();
  for (const x of items) for (const k of Object.keys(x.fields || {})) ks.add(k);
  return [...ks].sort();
}
// Field definitions from the tags an item (or a page) carries: [{key, label, type, options}]
export function fieldDefs(tags) {
  const out = new Map();
  for (const t of tags || []) {
    const parts = t.split('/');
    for (let i = 1; i <= parts.length; i++) for (const f of tagCfg(parts.slice(0, i).join('/')).fields || []) if (!out.has(f.key)) out.set(f.key, f);
  }
  return [...out.values()];
}

// ---------- items ----------
export const kindLabel = { task: 'Task', event: 'Event', info: 'Info' };
export const relsOut = (id, type) => S.R.out(id, type);
export const relsIn = (id, type, occ) => S.R.in(id, type, occ);
export const other = (r, id) => S.byId.get(r.from_id === id ? r.to_id : r.from_id);
export function repeatText(x) { return x.rrule ? describeRule(x.rrule) : ''; }
export function occDone(x, key) { return key ? !!x.occ?.[key]?.done_at : !!x.done_at; }
export function blockedBy(x) {
  return relsOut(x.id, 'requires').map((r) => S.byId.get(r.to_id)).filter((t) => t && !t.done_at);
}

// Tiny markdown for info bodies: headings, lists, checkboxes, bold, italics, links, code.
export function md(src) {
  const inline = (s) => esc(s)
    .replace(/`([^`]+)`/g, '<code>$1</code>')
    .replace(/\*\*([^*]+)\*\*/g, '<b>$1</b>')
    .replace(/(^|\W)_([^_]+)_(?=\W|$)/g, '$1<i>$2</i>')
    .replace(/\[([^\]]+)\]\((https?:[^)\s]+)\)/g, '<a href="$2" target="_blank" rel="noopener">$1</a>')
    .replace(/(^|\s)(https?:\/\/[^\s<]+)/g, '$1<a href="$2" target="_blank" rel="noopener">$2</a>');
  const out = [];
  let list = null;
  const close = () => { if (list) { out.push(`</${list}>`); list = null; } };
  for (const line of String(src || '').split('\n')) {
    let m;
    if ((m = line.match(/^(#{1,3})\s+(.*)/))) { close(); out.push(`<h${m[1].length + 2}>${inline(m[2])}</h${m[1].length + 2}>`); }
    else if ((m = line.match(/^\s*[-*]\s+\[( |x)\]\s+(.*)/i))) { if (list !== 'ul') { close(); out.push('<ul class="md-check">'); list = 'ul'; } out.push(`<li><span class="mdbox ${m[1] !== ' ' ? 'on' : ''}"></span>${inline(m[2])}</li>`); }
    else if ((m = line.match(/^\s*[-*]\s+(.*)/))) { if (list !== 'ul') { close(); out.push('<ul>'); list = 'ul'; } out.push(`<li>${inline(m[1])}</li>`); }
    else if ((m = line.match(/^\s*\d+[.)]\s+(.*)/))) { if (list !== 'ol') { close(); out.push('<ol>'); list = 'ol'; } out.push(`<li>${inline(m[1])}</li>`); }
    else if (!line.trim()) close();
    else { close(); out.push(`<p>${inline(line)}</p>`); }
  }
  close();
  return out.join('');
}

export { REL, anchor, isTimed, addDay, addMin, pad, tagTop, tagLeaf, hasTag, normTag };
