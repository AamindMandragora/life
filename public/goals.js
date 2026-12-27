// Goals: points, level, big goals (each with its own score and level), habits (targets per day/week with streaks), rewards, and the points log.
import { S, $, esc, toast, api, liveTags, fmtDay, icon, ask } from '/ui.js';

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
  const tags = [...new Set(liveTags())].sort();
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
  const goalForm = (g = {}) => `<form class="gform" data-form="goal" data-id="${g.id || ''}">
    <input name="name" placeholder="Goal, e.g. Get an internship" value="${esc(g.name || '')}" required>
    <label class="gf-row"><span>Work tagged</span><input name="tags" list="goal-tags" placeholder="jobs, school/cs 374" value="${esc((g.tags || []).join(', '))}"></label>
    <label class="gf-row"><span>or with the word</span><input name="query" placeholder="(optional)" value="${esc(g.query || '')}"></label>
    <label class="gf-row"><span>Why</span><input name="why" placeholder="(optional) what it gets you" value="${esc(g.why || '')}"></label>
    <label class="gf-row"><span>Level names</span><input name="levels" placeholder="(optional) Applying, Interviewing, Offer" value="${esc((g.levels || []).join(', '))}"></label>
    <span class="gf-row"><button class="btn sm primary">${g.id ? 'Save' : 'Add goal'}</button><span class="muted small">Points from that work count toward it, and so do stakes lost on its habits.</span></span></form>`;
  const pct = (a, b) => Math.max(0, Math.min(100, b ? (a / b) * 100 : 0));
  const goalCard = (g) => `<div class="gcard">
      <div class="gc-lvl"><span>Level</span><b>${g.level}</b></div>
      <div class="gc-body">
        <div class="hc-top"><b>${esc(g.name)}</b>${g.level_name ? `<span class="lname">${esc(g.level_name)}</span>` : ''}<span class="grow"></span>
          <details class="edit"><summary class="btn sm ghost">Edit</summary>${goalForm(g)}<button class="btn sm danger" data-act="rmgoal" data-id="${g.id}">Drop this goal</button></details></div>
        ${g.why ? `<p class="gwhy">${esc(g.why)}</p>` : ''}
        <div class="bar"><i style="width:${pct(g.level_progress, g.level_needs)}%"></i></div>
        <div class="gc-meta"><span>${g.level_progress} / ${g.level_needs} to ${g.next_name ? esc(g.next_name) : 'level ' + (g.level + 1)}</span><span><b>${g.week}</b> this week</span><span><b>${g.score}</b> all time</span><span class="muted">${[...g.tags.map((t) => '#' + esc(t)), g.query ? '"' + esc(g.query) + '"' : ''].filter(Boolean).join(' · ')}</span></div>
        ${g.habits.length ? `<div class="gc-habits">${p.habits.filter((h) => g.habits.includes(h.id)).map(habitLine).join('')}</div>` : ''}
      </div></div>`;
  root.innerHTML = `<div class="page goals">
    <div class="ph"><h1>Goals</h1></div>
    <div class="gstats">
      <div class="gstat"><span>This week</span><b>${p.week}</b><small>points</small></div>
      <div class="gstat"><span>Today</span><b>${p.today_points}</b><small>points</small></div>
      <div class="gstat"><span>To spend</span><b class="${p.balance < 0 ? 'neg' : ''}">${p.balance}</b><small>on rewards</small></div>
      <div class="gstat lvl"><span>Level</span><b>${p.level}</b><div class="bar"><i style="width:${pct(p.level_progress, p.level_needs)}%"></i></div><small>${p.level_progress} / ${p.level_needs} to level ${p.level + 1}</small></div>
    </div>
    <section class="panel"><div class="sec-h"><h2>Big goals</h2><span class="grow"></span><details class="add"><summary class="btn sm">${icon('plus', 14)} Goal</summary>${goalForm()}</details></div>
      <datalist id="goal-tags">${tags.map((t) => `<option value="${esc(t)}">`).join('')}</datalist>
      ${(p.goals || []).map(goalCard).join('') || '<p class="muted">Big goals are things like <b>get an internship</b> or <b>lose 10 lb</b>. Point one at the tags its work lives under and it levels up on its own as you finish things.</p>'}
    </section>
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
  } else if (a === 'rmhabit') { if (!(await ask('Stop tracking this habit? Its points history stays.', 'Stop tracking'))) return; await api('habits/' + b.dataset.id, { method: 'DELETE' }); }
  else if (a === 'rmgoal') { if (!(await ask('Drop this goal? Your points stay; only its score card goes.', 'Drop goal'))) return; await api('goals/' + b.dataset.id, { method: 'DELETE' }); }
  else if (a === 'rmreward') { if (!(await ask('Delete this reward?', 'Delete'))) return; await api('rewards/' + b.dataset.id, { method: 'DELETE' }); }
  else if (a === 'dispute') {
    if (!(await ask("Dispute this? Their points for it are on hold until you withdraw. Tell them why!", 'Dispute'))) return;
    await api(`friends/${b.dataset.friend}/dispute`, { method: 'POST', body: { entry: b.dataset.entry } }); toast('Disputed');
  } else if (a === 'undispute') { await api(`friends/${b.dataset.friend}/dispute`, { method: 'POST', body: { entry: b.dataset.entry, on: false } }); toast('Withdrawn'); }
  window.dispatchEvent(new Event('life:changed'));
}

export async function goalsSubmit(form) {
  const f = Object.fromEntries(new FormData(form));
  const id = form.dataset.id;
  if (form.dataset.form === 'goal') {
    const body = { name: f.name, tags: f.tags, query: f.query || null, why: f.why || null, levels: f.levels };
    await api(id ? 'goals/' + id : 'goals', { method: id ? 'PUT' : 'POST', body });
    toast('Saved');
  } else if (form.dataset.form === 'habit') {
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
  const up = before ? (p.goals || []).find((g) => { const o = (before.goals || []).find((b) => b.id === g.id); return o && g.level > o.level; }) : null;
  let msg = e.points > 0 ? `+${e.points} pts${why ? ' · ' + why : ''}` : `No points: ${why || 'not counted'}`;
  if (hit) msg = `${hit.name} done ${hit.period === 'day' ? 'for today' : 'for the week'}! 🔥 ${hit.streak} ${hit.period === 'day' ? (hit.streak === 1 ? 'day' : 'days') : hit.streak === 1 ? 'week' : 'weeks'} · ` + msg;
  if (up) msg = `${up.name}: level ${up.level}${up.level_name ? ' · ' + up.level_name : ''}! ` + msg;
  return { msg, hit, up };
}
