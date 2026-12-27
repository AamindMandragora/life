import { habitLine, entryRow } from '/goals.js';
// Sharing in the app: the Together dashboard, joining through an invite, and friends' items on your calendar.
import { S, $, esc, api, toast, setToken, today, localYmd, fmtTime, fmtDay, fmtWhen, isTimed, ask } from '/ui.js';
import { occurrences, weekStartOf } from '/core.js';

// Every completion an item has produced: one-off done_at, plus each done occurrence of a repeating one.
export function completions(items) {
  const out = [];
  for (const x of items) {
    if (x.kind === 'info') continue;
    if (x.done_at && !x.rrule) out.push({ x, at: x.done_at, key: null });
    for (const [k, o] of Object.entries(x.occ || {})) if (o.done_at) out.push({ x, at: o.done_at, key: k });
  }
  return out.map((c) => ({ ...c, day: localYmd(new Date(c.at)) })).sort((a, b) => b.at.localeCompare(a.at));
}
// Days in a row (ending today, or yesterday if nothing yet today) with at least one thing done.
// The color someone picked for themselves (Settings), or a default by position (0 = you).
export const PERSON_COLORS = ['#7047eb', '#e5534b', '#2da44e', '#bf8700', '#4f7cff', '#d4558a', '#1b9aaa', '#e16f24'];
// Someone who never picked a color shows as the default purple, which is what they see on their own screen.
// Only if purple is already taken here (by you or a friend's chosen color, or an earlier friend without one) do they get a color by position.
export const personColor = (i, p) => {
  const me = p?.me || (!p && i === 0);
  const own = p?.color || (me ? S.settings?.color : null);
  if (own) return own;
  const def = PERSON_COLORS[0], same = (c) => String(c || '').toLowerCase() === def;
  if (me) return def;
  const fs = S.friends || [];
  const taken = same(S.settings?.color || def) || fs.some((f) => same(f.color)) || fs.findIndex((f) => !f.color) !== fs.findIndex((f) => f.id === p?.id);
  return taken ? PERSON_COLORS[i % PERSON_COLORS.length] : def;
};

function stats(p) {
  const t = today(), ws = weekStartOf(t, Number(S.settings.week_start ?? 0));
  const done = completions(p.items);
  const week = done.filter((c) => c.day >= ws);
  const onTime = week.filter((c) => c.x.kind === 'task' && c.x.due && !c.key && c.day <= c.x.due.slice(0, 10)).length;
  const weekTasks = week.filter((c) => c.x.kind === 'task' && !c.key).length;
  const overdue = p.items.filter((x) => x.kind === 'task' && !x.done_at && !x.rrule && x.due && x.due.slice(0, 10) < t).length;
  return { done, week: week.length, today: done.filter((c) => c.day === t).length, overdue, onTime: weekTasks ? Math.round((onTime / weekTasks) * 100) : null };
}
const ago = (iso) => {
  const m = Math.round((Date.now() - Date.parse(iso)) / 60000);
  return m < 1 ? 'just now' : m < 60 ? m + 'm ago' : m < 1440 ? Math.round(m / 60) + 'h ago' : Math.round(m / 1440) + 'd ago';
};

function chart(people, st) {
  const max = Math.max(1, ...st.flatMap((s) => s.perDay.map((x) => x.n)));
  const n = people.length, W = 14, gw = 100 / W;
  const bars = st.flatMap((s, pi) => s.perDay.map((x, i) => {
    const h = (x.n / max) * 56;
    const bw = (gw * 0.7) / n;
    return `<rect x="${i * gw + gw * 0.15 + pi * bw}" y="${60 - h}" width="${bw * 0.9}" height="${Math.max(h, x.n ? 1 : 0)}" rx="0.6" fill="${personColor(pi, people[pi])}"><title>${esc(people[pi].name)} · ${fmtDay(x.d)}: ${x.n}</title></rect>`;
  })).join('');
  const labels = st[0].perDay.map((x, i) => (i % 2 === 1 ? `<span style="left:${(i + 0.5) * gw}%">${new Date(x.d + 'T12:00').toLocaleDateString(undefined, { weekday: 'narrow' })}</span>` : '')).join('');
  return `<div class="chart"><svg viewBox="0 0 100 60" preserveAspectRatio="none">${bars}</svg><div class="clabels">${labels}</div></div>`;
}

function personToday(p, i) {
  const t = today();
  const occ = occurrences(p.items, t, t);
  const evs = occ.filter((o) => o.x.kind === 'event');
  const tasks = occ.filter((o) => o.x.kind === 'task');
  const row = (o) => `<div class="trow ${o.done ? 'done' : ''}" ${p.me ? `data-ref="${o.ref}"` : ''}>${o.x.kind === 'task' ? (p.me ? `<button class="cb ${o.done ? 'on' : ''}" data-act="done" data-ref="${o.ref}"></button>` : `<span class="cb ${o.done ? 'on' : ''}"></span>`) : `<span class="when">${o.allDay ? 'all day' : fmtTime(o.start.slice(11))}</span>`}<span class="grow t">${esc(o.x.title)}</span></div>`;
  return `<section class="panel person" style="--pc:${personColor(i, p)}"><h2><span class="pdot"></span>${esc(p.me ? 'You' : p.name)}<span class="muted small">today</span></h2>
    ${evs.map(row).join('')}${tasks.map(row).join('')}${!evs.length && !tasks.length ? '<p class="muted small">Nothing today.</p>' : ''}</section>`;
}

export async function togetherPage(root) {
  root.innerHTML = '<div class="page"><p class="muted">Loading…</p></div>';
  const { people } = await api('together');
  if (people.length < 2) {
    root.innerHTML = `<div class="page narrow"><div class="ph"><h1>Together</h1></div>
      <p class="lede">Add a friend to see each other's tasks and events, and compete on what you get done.</p>${friendsPanel()}</div>`;
    return;
  }
  const st = people.map((p) => { const s = stats(p), g = p.progress; return { ...s, pts: g.week, ptsToday: g.today_points, level: g.level, habits: g.habits, perDay: g.per_day.map((x) => ({ d: x.day, n: Math.max(0, x.points) })) }; });
  const order = people.map((p, i) => i).sort((a, b) => st[b].pts - st[a].pts);
  const lead = st[order[0]].pts > st[order[1]].pts ? people[order[0]] : null;
  const feed = people.flatMap((p, i) => p.progress.recent.filter((e) => e.kind !== 'missed' || e.points).slice(0, 30).map((e) => ({ p, i, e }))).sort((a, b) => b.e.at.localeCompare(a.e.at)).slice(0, 30);
  const when = (e) => (e.kind === 'missed' ? fmtDay(e.day) : ago(e.at));
  root.innerHTML = `<div class="page together">
    <div class="ph"><h1>Together</h1><span class="grow"></span><a class="btn sm ghost" href="#/friends">Friends${S.requests?.incoming?.length ? ` <span class="count">${S.requests.incoming.length}</span>` : ''}</a></div>
    ${S.requests?.incoming?.length ? `<div class="banner">${S.requests.incoming.map((p) => `<span><b>${esc(p.name)}</b> wants to be friends</span><button class="btn sm primary" data-act="facc" data-id="${p.id}">Accept</button><button class="btn sm ghost" data-act="fdrop" data-id="${p.id}">Decline</button>`).join('')}</div>` : ''}
    <p class="lede">${lead ? `<b>${esc(lead.me ? 'You are' : lead.name + ' is')}</b> ahead this week.` : "It's a tie this week."}</p>
    <pre id="inv-out" class="tokout" hidden></pre>
    <div class="score">${order.map((i, rank) => `<div class="scard" style="--pc:${personColor(i, people[i])}">
      <div class="sname"><span class="pdot"></span>${esc(people[i].me ? 'You' : people[i].name)}${rank === 0 && lead ? ' <span class="crown" title="Leading">★</span>' : ''}</div>
      <div class="sbig">${st[i].pts}<small> pts this week</small></div>
      <div class="sstats"><span><b>${st[i].ptsToday}</b> pts today</span><span><b>${st[i].week}</b> done</span><span>level <b>${st[i].level}</b></span><span><b>${st[i].onTime ?? '–'}${st[i].onTime != null ? '%' : ''}</b> on time</span><span class="${st[i].overdue ? 'warn' : ''}"><b>${st[i].overdue}</b> overdue</span></div>
      ${st[i].habits.length ? `<div class="shabits">${st[i].habits.map(habitLine).join('')}</div>` : ''}
    </div>`).join('')}</div>
    <section class="panel"><h2>Points, last 14 days</h2>${chart(people, st)}<div class="legend">${people.map((p, i) => `<span><span class="pdot" style="--pc:${personColor(i, p)}"></span>${esc(p.me ? 'You' : p.name)}</span>`).join('')}</div></section>
    <div class="cols2">
      <div>${people.map(personToday).join('')}</div>
      <section class="panel"><h2>Activity</h2><p class="muted small">Something look off? You can dispute a friend's points for 3 days.</p>${feed.map(({ p, i, e }) => `<div class="feed"><span class="pdot" style="--pc:${personColor(i, p)}"></span><b>${esc(p.me ? 'You' : p.name)}</b>${entryRow(e, { mine: p.me, friend: p.id })}<span class="muted small">${when(e)}</span></div>`).join('') || '<p class="muted small">Nothing done yet. Go!</p>'}</section>
    </div>
  </div>`;
}

export async function makeInvite() {
  const r = await api('invites', { method: 'POST', body: {} });
  const o = $('#inv-out');
  if (o) { o.hidden = false; o.textContent = r.url; }
  try { await navigator.clipboard.writeText(r.url); toast('Invite link copied. It works once, for 7 days.'); } catch { toast('Send them this link. It works once, for 7 days.'); }
  return r.url;
}

// #/join/<code>: signed out makes an account; signed in adds a friend.
export async function joinPage(root, code, signedIn) {
  const info = await fetch('/api/join/' + code).then((r) => r.json()).catch(() => ({ error: 'Could not load the invite.' }));
  if (info.error) { root.innerHTML = `<div class="login"><h1>Life</h1><p class="warn">${esc(info.error)}</p><a href="/">Open Life</a></div>`; return; }
  if (signedIn) {
    root.innerHTML = `<div class="page narrow"><h1>${esc(info.from)} invited you</h1><p class="lede">You'll see each other's tasks and events, and compete on Together.</p><button class="btn primary" id="acc">Accept</button></div>`;
    $('#acc').onclick = async () => { try { await api(`invites/${code}/accept`, { method: 'POST', body: {} }); location.hash = '#/together'; window.dispatchEvent(new Event('life:reload')); } catch (e) { toast(e.message); } };
    return;
  }
  let providers = [];
  try { providers = (await (await fetch('/auth/providers')).json()).providers || []; } catch {}
  root.innerHTML = `<div class="login"><h1>Join ${esc(info.from)} on Life</h1><p class="muted">Tasks, events and everything else. You'll see each other's progress.</p>
    ${providers.map((p) => `<a class="btn wide" href="/auth/${p}?invite=${code}">Continue with Google</a>`).join('')}
    <form id="join-form"><input name="name" placeholder="Your name" required autocomplete="given-name" aria-label="Your name"><button class="btn wide primary">Create my account</button></form>
    <p class="muted small">On this device you'll stay signed in. To use another device, open Settings → "Sign in on another device".</p></div>`;
  $('#join-form').onsubmit = async (e) => {
    e.preventDefault();
    const r = await fetch('/api/join/' + code, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name: new FormData(e.target).get('name') }) }).then((x) => x.json());
    if (r.error) return toast(r.error);
    setToken(r.token);
    location.href = '/#/';
    location.reload();
  };
}

// Friends' items on your calendar (read-only).
export async function loadFriend(id) {
  S.foreign ||= new Map();
  const d = await api('friends/' + encodeURIComponent(id));
  for (const [k, x] of S.foreign) if (x._who === id) S.foreign.delete(k);
  for (const x of d.items) S.foreign.set(x.id, { ...x, _who: id, _whoName: d.name });
  return d;
}
export function overlayItems() {
  const on = new Set(JSON.parse(localStorage.getItem('life-overlay') || '[]'));
  return [...(S.foreign?.values() || [])].filter((x) => on.has(x._who));
}
export function foreignSheet(x, occ) {
  const d = $('#sheet');
  const when = x.kind === 'event' ? (isTimed(x.start) ? fmtWhen(occ ? occ + x.start.slice(10) : x.start) : fmtDay(occ || x.start)) : x.kind === 'task' ? 'Due ' + fmtWhen(x.due) : '';
  d.innerHTML = `<div class="sheet"><div class="sh-top"><span class="kind-pill">${esc(x._whoName)}'s ${x.kind}</span><span class="grow"></span><button class="x big" data-close>×</button></div>
    <h2 class="${x.done_at ? 'done' : ''}">${esc(x.title)}</h2><p class="muted">${esc(when)}${x.done_at ? ' · done' : ''}</p>${x.body ? `<p>${esc(x.body)}</p>` : ''}
    <p class="muted small">${x.tags.map((t) => '#' + esc(t)).join(' ')}</p></div>`;
  d.onclick = (e) => { if (e.target === d || e.target.closest('[data-close]')) d.close(); };
  if (!d.open) d.showModal();
}

// ---------- friends: handles, requests, invite links ----------
const reloadSoon = () => window.dispatchEvent(new Event('life:reload'));
export function friendsPanel() {
  const req = S.requests || { incoming: [], outgoing: [] };
  const who = (p) => `<span class="grow"><b>${esc(p.name)}</b> <span class="muted small">${p.handle ? '@' + esc(p.handle) : ''}</span></span>`;
  return `<section class="panel friends"><h2>Friends</h2>
    <form class="addfriend" data-form="freq"><input name="handle" placeholder="Their @handle" autocomplete="off" autocapitalize="off" spellcheck="false" aria-label="Friend's handle"><button class="btn sm primary">Send request</button></form>
    <p class="muted small">Your handle is <b>@${esc(S.handle || '…')}</b>: tell people to add you with it. Not on Life yet? <button class="link" data-act="invite">Make an invite link</button>.</p>
    <pre id="inv-out" class="tokout" hidden></pre>
    ${req.incoming.length ? `<h3 class="sub">Wants to be friends</h3>${req.incoming.map((p) => `<div class="trow">${who(p)}<button class="btn sm primary" data-act="facc" data-id="${p.id}">Accept</button><button class="btn sm ghost" data-act="fdrop" data-id="${p.id}">Decline</button></div>`).join('')}` : ''}
    ${req.outgoing.length ? `<h3 class="sub">Waiting on</h3>${req.outgoing.map((p) => `<div class="trow">${who(p)}<button class="btn sm ghost" data-act="fdrop" data-id="${p.id}">Cancel</button></div>`).join('')}` : ''}
    <h3 class="sub">Your friends</h3>${(S.friends || []).map((p, i) => `<div class="trow"><span class="pdot" style="--pc:${personColor(i + 1, p)}"></span>${who(p)}<button class="btn sm ghost danger" data-act="rmfriend" data-id="${p.id}">Remove</button></div>`).join('') || '<p class="muted small">None yet.</p>'}
    <p class="muted small">Friends see your items read-only. Mark a tag private in its page settings, or give an item a <code>private</code> field, to keep things to yourself.</p>
  </section>`;
}
export async function friendAction(a, b) {
  if (a === 'facc') { const r = await api(`requests/${b.dataset.id}/accept`, { method: 'POST', body: {} }); toast(`You and ${r.friend.name} are friends`); }
  else if (a === 'fdrop') await api('requests/' + b.dataset.id, { method: 'DELETE' });
  else if (a === 'rmfriend') { if (!(await ask('Stop sharing with this person? You both stop seeing each other.', 'Stop sharing'))) return; await api('friends/' + b.dataset.id, { method: 'DELETE' }); }
  reloadSoon();
}
export async function sendRequest(handle) {
  const r = await api('requests', { method: 'POST', body: { handle } });
  toast(r.status === 'friends' ? `You and ${r.friend.name} are friends` : `Request sent to ${r.to.name}`);
  reloadSoon();
}
