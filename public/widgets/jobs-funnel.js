import { btn } from './kit.js';
export const meta = { title: 'Pipeline', area: 'jobs' };
// Applications by stage and this week's outreach, with a one-tap "sent today's DM".
export function render(el, c) {
  const st = ['applied', 'oa', 'interview', 'offer'];
  const n = st.map((s) => c.of('application').filter((a) => a.status === s).length);
  const max = Math.max(1, ...n);
  const t = c.today(), ws = c.weekStart(t);
  const days = Array.from({ length: 7 }, (_, i) => c.addDays(ws, i));
  const sent = new Set(c.of('person').map((p) => p.data?.messaged_on).filter(Boolean));
  const dm = c.items.find((x) => x.type === 'task' && /^DM /.test(x.title) && x.status !== 'done' && x.date?.slice(0, 10) === t);
  el.innerHTML = `<div class="funnel">${st.map((s, i) => `<div class="fn-r"><span>${s === 'oa' ? 'OA' : s[0].toUpperCase() + s.slice(1)}</span><i style="width:${Math.max(3, (n[i] / max) * 100)}%"></i><b>${n[i]}</b></div>`).join('')}</div>
    <p class="w-k">Outreach this week</p>
    <div class="dots">${days.map((d) => `<span class="${sent.has(d) ? 'on' : ''} ${d === t ? 'today' : ''}" title="${c.fmtDate(d)}"></span>`).join('')}</div>
    <div class="w-acts">${dm ? btn(`Sent: ${c.esc(dm.title)}`, 'dm') : '<span class="w-muted">No DM due today</span>'}</div>`;
  el.onclick = async (e) => {
    if (!e.target.closest('[data-w-act=dm]')) return;
    await c.life.done(dm.id);
    const who = dm.title.replace(/^DM\s+/, '').toLowerCase();
    const p = c.of('person').find((x) => x.title.toLowerCase() === who || x.title.toLowerCase().startsWith(who));
    if (p) await c.life.update(p.id, { status: p.status === 'to-reach' ? 'messaged' : p.status, data: { messaged_on: t } });
    c.toast(`Marked ${dm.title} sent`); await c.refresh();
  };
}
