// Goals: points, level, habits (targets per day/week with streaks), rewards, and the points log.
import { S, $, esc, toast, api, allTags, fmtDay, icon } from '/ui.js';

export const WHY = { unplanned: 'not planned ahead', late: 'late: half', early: 'early: +50%', extra: 'extra work: +50%' };
const sign = (n) => (n > 0 ? '+' : n < 0 ? '−' : '') + Math.abs(n);
const per = (h) => (h.period === 'day' ? 'a day' : 'a week');
const unit = (h, n) => (h.period === 'day' ? (n === 1 ? 'day' : 'days') : n === 1 ? 'week' : 'weeks');

export function pips(h) {
  const n = Math.max(h.target, h.count);
  return `<span class="pips" aria-label="${h.count} of ${h.target}">${Array.from({ length: Math.min(n, 14) }, (_, i) => `<i class="${i < h.count ? (i >= h.target ? 'on extra' : 'on') : ''}"></i>`).join('')}</span>`;
}
export function habitLine(h) {
  return `<div class="hline ${h.at_risk ? 'risk' : ''}"><b>${esc(h.name)}</b>${pips(h)}<span class="muted small">${h.count}/${h.target} ${h.period === 'day' ? 'today' : 'this week'}</span>${h.streak ? `<span class="streak" title="Streak">${h.streak}</span>` : ''}</div>`;
}
export function entryRow(e, { mine = true, friend } = {}) {
  const why = [...(e.detail?.reasons || []).map((r) => WHY[r] || r)];
  if (e.kind === 'missed') why.push(`missed: ${e.detail?.got ?? 0} of ${e.detail?.target}`);
  if (e.kind === 'reward') why.push('reward');
  const off = e.status !== 'ok';
  const canDispute = !mine && friend && e.kind === 'done' && e.status === 'ok' && e.points > 0 && Date.now() - Date.parse(e.at) < 3 * 864e5;
  return `<div class="lrow ${off ? 'off' : ''} k-${e.kind}"><span class="lday">${esc(fmtDay(e.day))}</span><span class="grow">${esc(e.title || '')}${why.length ? ` <span class="why">${why.map(esc).join(' · ')}</span>` : ''}${e.status === 'disputed' ? ' <span class="why warn">disputed</span>' : e.status === 'undone' ? ' <span class="why">undone</span>' : ''}</span>
    ${canDispute ? `<button class="btn sm ghost" data-act="dispute" data-friend="${friend}" data-entry="${e.id}" title="Put these points on hold">Dispute</button>` : ''}
    ${!mine && e.status === 'disputed' && e.disputed_by === S.user ? `<button class="btn sm ghost" data-act="undispute" data-friend="${friend}" data-entry="${e.id}">Withdraw</button>` : ''}
    <span class="lpts ${e.points < 0 ? 'neg' : e.points > 0 ? 'pos' : ''}">${sign(e.points)}</span></div>`;
}

export async function goalsPage(root) {
  root.innerHTML = '<div class="page"><p class="muted">Loading…</p></div>';
  const p = await api('progress');
  S.progress = p;
  const tags = [...new Set(allTags())].sort();
  const tagOpts = (sel) => `<option value="">Any tag</option>${tags.map((t) => `<option ${sel === t ? 'selected' : ''}>${esc(t)}</option>`).join('')}`;
  const habitForm = (h = {}) => `<form class="gform" data-form="habit" data-id="${h.id || ''}">
    <input name="name" placeholder="Name, e.g. Gym" value="${esc(h.name || '')}" required>
    <span class="gf-row"><input name="target" type="number" min="1" max="50" value="${h.target || 1}" aria-label="How many"> <span>times</span>
      <select name="period"><option value="week" ${h.period !== 'day' ? 'selected' : ''}>a week</option><option value="day" ${h.period === 'day' ? 'selected' : ''}>a day</option></select></span>
    <label class="gf-row"><span>Tasks tagged</span><select name="tag">${tagOpts(h.tag)}</select></label>
    <label class="gf-row"><span>with the word</span><input name="query" placeholder="(optional)" value="${esc(h.query || '')}"></label>
    <label class="gf-row"><span>Missing one costs</span><input name="stake" type="number" min="0" max="10" step="0.5" value="${h.stake ?? 1}"> <span>pts</span></label>
    <span class="gf-row"><button class="btn sm primary">${h.id ? 'Save' : 'Add habit'}</button>${h.id ? '<span class="muted small">Changing the target or what counts starts the streak over.</span>' : ''}</span></form>`;
  const rewardForm = (r = {}) => `<form class="gform" data-form="reward" data-id="${r.id || ''}">
    <input name="name" placeholder="Reward, e.g. Boba run" value="${esc(r.name || '')}" required>
    <label class="gf-row"><span>Costs</span><input name="cost" type="number" min="0" step="1" value="${r.cost ?? ''}" placeholder="—"> <span>pts</span></label>
    <label class="gf-row"><span>and/or a streak of</span><input name="streak" type="number" min="1" value="${r.streak ?? ''}" placeholder="—"> <span>on</span>
      <select name="habit_id"><option value="">no habit</option>${p.habits.map((h) => `<option value="${h.id}" ${r.habit_id === h.id ? 'selected' : ''}>${esc(h.name)}</option>`).join('')}</select></label>
    <span class="gf-row"><button class="btn sm primary">${r.id ? 'Save' : 'Add reward'}</button></span></form>`;
  const pct = (a, b) => Math.max(0, Math.min(100, b ? (a / b) * 100 : 0));
  root.innerHTML = `<div class="page goals">
    <div class="ph"><h1>Goals</h1></div>
    <div class="gstats">
      <div class="gstat"><span>This week</span><b>${p.week}</b><small>points</small></div>
      <div class="gstat"><span>Today</span><b>${p.today_points}</b><small>points</small></div>
      <div class="gstat"><span>To spend</span><b class="${p.balance < 0 ? 'neg' : ''}">${p.balance}</b><small>on rewards</small></div>
      <div class="gstat lvl"><span>Level</span><b>${p.level}</b><div class="bar"><i style="width:${pct(p.level_progress, p.level_needs)}%"></i></div><small>${p.level_progress} / ${p.level_needs} to level ${p.level + 1}</small></div>
    </div>
    <section class="panel"><div class="sec-h"><h2>Habits</h2><span class="grow"></span><details class="add"><summary class="btn sm">${icon('plus', 14)} Habit</summary>${habitForm()}</details></div>
      ${p.habits.map((h) => `<div class="hcard ${h.at_risk ? 'risk' : ''}">
        <div class="hc-top"><b>${esc(h.name)}</b><span class="muted small">${h.target}× ${per(h)}${h.tag ? ' · #' + esc(h.tag) : ''}${h.query ? ' · "' + esc(h.query) + '"' : ''}${h.stake ? ` · miss = −${h.stake}` : ''}</span><span class="grow"></span>
          <details class="edit"><summary class="btn sm ghost">Edit</summary>${habitForm(h)}<button class="btn sm danger" data-act="rmhabit" data-id="${h.id}">Stop tracking</button></details></div>
        <div class="hc-mid">${pips(h)}<span>${h.count} of ${h.target} ${h.period === 'day' ? 'today' : 'this week'}${h.count > h.target ? ` · ${h.count - h.target} extra` : ''}</span></div>
        <div class="hc-bot">${h.streak ? `<span class="streak">${h.streak} ${unit(h, h.streak)}</span>` : '<span class="muted small">No streak yet</span>'}<span class="muted small">best ${h.best}</span>${h.at_risk ? `<span class="why warn">needs ${h.needed} more ${h.period === 'day' ? 'today' : `in ${h.days_left + 1} day${h.days_left ? 's' : ''}`}</span>` : h.needed === 0 ? '<span class="why ok">done for now: more counts as extra</span>' : ''}</div>
      </div>`).join('') || '<p class="muted">Habits are targets like <b>gym 3× a week</b> or <b>a job application every day</b>. Tasks under the tag count toward them.</p>'}
    </section>
    <section class="panel"><div class="sec-h"><h2>Rewards</h2><span class="grow"></span><details class="add"><summary class="btn sm">${icon('plus', 14)} Reward</summary>${rewardForm()}</details></div>
      <div class="rgrid">${p.rewards.map((r) => `<div class="rcard ${r.can_claim ? 'ready' : ''}">
        <div class="hc-top"><b>${esc(r.name)}</b><span class="grow"></span><details class="edit"><summary class="btn sm ghost">Edit</summary>${rewardForm(r)}<button class="btn sm danger" data-act="rmreward" data-id="${r.id}">Delete</button></details></div>
        ${r.cost != null ? `<div class="req"><span>${Math.max(0, Math.min(p.balance, r.cost))} / ${r.cost} pts</span><div class="bar"><i style="width:${pct(p.balance, r.cost)}%"></i></div></div>` : ''}
        ${r.streak != null ? `<div class="req"><span>${r.current_streak ?? 0} / ${r.streak} ${r.habit_period === 'day' ? 'days' : 'weeks'} of ${esc(r.habit || '?')}</span><div class="bar"><i style="width:${pct(r.current_streak, r.streak)}%"></i></div></div>` : ''}
        <div class="hc-bot"><button class="btn sm ${r.can_claim ? 'primary' : ''}" data-act="claim" data-id="${r.id}" ${r.can_claim ? '' : 'disabled'}>${r.can_claim ? 'Claim' : 'Locked'}</button>${r.claimed ? `<span class="muted small">claimed ${r.claimed}×</span>` : ''}</div>
      </div>`).join('') || '<p class="muted">Pick something real you want: a treat, a night out, something you\'ve been putting off buying. Set what it costs in points, or a streak you have to hit.</p>'}</div>
    </section>
    <section class="panel"><h2>Points log</h2>
      <details class="rules"><summary class="muted small">How points work</summary><ul class="small">
        <li>A finished task earns its points (1 unless you set more, up to 10).</li>
        <li>It only scores if it was planned at least an hour before you finished it.</li>
        <li>Late: half. Finished a day or more early, and planned a day ahead: +50%.</li>
        <li>Beyond a habit's target for the day or week: +50%.</li>
        <li>A day or week that misses a habit's target costs its stake for each one short, and breaks the streak.</li>
        <li>Friends can dispute anything you finished in the last 3 days; those points are on hold until they withdraw it.</li></ul></details>
      ${p.recent.map((e) => entryRow(e)).join('') || '<p class="muted">Finish a task to see points here.</p>'}
    </section>
  </div>`;
}

export async function goalsAction(a, b) {
  if (a === 'claim') {
    const r = await api(`rewards/${b.dataset.id}/claim`, { method: 'POST', body: {} });
    toast(`Enjoy it: ${r.claimed}!${r.spent ? ` (−${r.spent} pts)` : ''}`);
  } else if (a === 'rmhabit') { if (!confirm('Stop tracking this habit? Its points history stays.')) return; await api('habits/' + b.dataset.id, { method: 'DELETE' }); }
  else if (a === 'rmreward') { if (!confirm('Delete this reward?')) return; await api('rewards/' + b.dataset.id, { method: 'DELETE' }); }
  else if (a === 'dispute') {
    if (!confirm("Dispute this? Their points for it are on hold until you withdraw. Tell them why!")) return;
    await api(`friends/${b.dataset.friend}/dispute`, { method: 'POST', body: { entry: b.dataset.entry } }); toast('Disputed');
  } else if (a === 'undispute') { await api(`friends/${b.dataset.friend}/dispute`, { method: 'POST', body: { entry: b.dataset.entry, on: false } }); toast('Withdrawn'); }
  window.dispatchEvent(new Event('life:changed'));
}

export async function goalsSubmit(form) {
  const f = Object.fromEntries(new FormData(form));
  const id = form.dataset.id;
  if (form.dataset.form === 'habit') {
    const body = { name: f.name, target: Number(f.target), period: f.period, tag: f.tag || null, query: f.query || null, stake: Number(f.stake || 0) };
    const r = await api(id ? 'habits/' + id : 'habits', { method: id ? 'PUT' : 'POST', body });
    toast(r.restarted ? 'Saved. The streak starts over.' : 'Saved');
  } else {
    const body = { name: f.name, cost: f.cost === '' ? null : Number(f.cost), streak: f.streak === '' ? null : Number(f.streak), habit_id: f.habit_id || null };
    await api(id ? 'rewards/' + id : 'rewards', { method: id ? 'PUT' : 'POST', body });
    toast('Saved');
  }
  window.dispatchEvent(new Event('life:changed'));
}

// ---------- feedback when you finish something ----------
export function navBadge() {
  const el = document.getElementById('nav-pts');
  if (!el || !S.progress) return;
  el.textContent = S.progress.week;
  el.hidden = false;
}
export async function refreshProgress() {
  S.progress = await api('progress').catch(() => S.progress);
  navBadge();
  return S.progress;
}
function pop(anchor, text, cls = '') {
  if (!anchor?.getBoundingClientRect) return;
  const r = anchor.getBoundingClientRect();
  const el = document.createElement('div');
  el.className = 'ptspop ' + cls;
  el.textContent = text;
  el.style.left = r.left + r.width / 2 + 'px';
  el.style.top = r.top + 'px';
  document.body.appendChild(el);
  setTimeout(() => el.remove(), 1300);
}
// Called right after a task is ticked off: shows what it scored, and any habit it just completed.
export async function celebrate(ref, anchor) {
  const [id, occ] = ref.split('@');
  const before = S.progress;
  const p = await refreshProgress();
  if (!p) return null;
  const e = p.recent.find((x) => x.kind === 'done' && x.item_id === id && (x.occ || '') === (occ || '') && x.status === 'ok');
  if (!e) return null;
  const why = (e.detail?.reasons || []).map((r) => WHY[r] || r).join(' · ');
  pop(anchor, e.points > 0 ? '+' + e.points : '0', e.points > 0 ? '' : 'zero');
  document.getElementById('nav-pts')?.classList.add('bump');
  setTimeout(() => document.getElementById('nav-pts')?.classList.remove('bump'), 600);
  const hit = before ? p.habits.find((h) => { const o = before.habits.find((b) => b.id === h.id); return o && o.count < h.target && h.count >= h.target; }) : null;
  let msg = e.points > 0 ? `+${e.points} pts${why ? ' · ' + why : ''}` : `No points: ${why || 'not counted'}`;
  if (hit) msg = `${hit.name} done ${hit.period === 'day' ? 'for today' : 'for the week'}! 🔥 ${hit.streak} ${hit.period === 'day' ? (hit.streak === 1 ? 'day' : 'days') : hit.streak === 1 ? 'week' : 'weeks'} · ` + msg;
  return { msg, hit };
}
