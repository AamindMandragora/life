// Life on your iPhone home screen, through the free Scriptable app (scriptable.app).
// Get it from Life → Settings → iPhone → "Add Life to Scriptable": that copy has your server and key filled in.
// Add a Scriptable widget (small, medium or large), pick "Life", and type what it shows in Parameter:
//   today (the default) · todo · next · month · points · goals · habits · score · birthdays · a page name like school
//   "todo school" shows only that page's tasks. A long key in Parameter is used as your key instead.
const BASE = '__BASE__';
const KEY = '';
const PARAM = (args.widgetParameter || '').trim();
const looksLikeKey = /^[A-Za-z0-9_-]{24,}$/.test(PARAM) && !/\s/.test(PARAM);
const TOKEN = looksLikeKey ? PARAM : KEY;
const [MODE0, ...REST] = (looksLikeKey ? '' : PARAM).split(/\s+/);
const MODES = ['today', 'todo', 'next', 'month', 'points', 'goals', 'habits', 'score', 'birthdays'];
const ALIAS = { tasks: 'todo', agenda: 'next', events: 'next', calendar: 'month', level: 'points', friends: 'score', scoreboard: 'score', holidays: 'birthdays', coming: 'birthdays' };
let MODE = (ALIAS[(MODE0 || '').toLowerCase()] || (MODE0 || 'today').toLowerCase());
let PAGE = REST.join(' ') || null;
if (!MODES.includes(MODE)) { PAGE = PARAM; MODE = 'page'; }

const dark = Device.isUsingDarkAppearance();
const INK = new Color(dark ? '#f4f4f6' : '#0b0b0f');
const INK2 = new Color(dark ? '#a3a3ad' : '#55555f');
const LINE = new Color(dark ? '#2a2a30' : '#e4e4e8');
const PAPER = new Color(dark ? '#0a0a0c' : '#ffffff');
const RED = new Color('#e5484d');
const serif = (n) => new Font('Georgia', n);
const sans = (n, w) => (w ? Font.semiboldSystemFont(n) : Font.systemFont(n));
const fam = config.widgetFamily || 'large';
const big = fam === 'large' || fam === 'extraLarge';
const small = fam === 'small';

const w = new ListWidget();
w.backgroundColor = PAPER;
w.setPadding(14, 16, 14, 16);

const text = (st, s, font, color, lines = 1) => { const t = st.addText(String(s)); t.font = font; t.textColor = color || INK; t.lineLimit = lines; return t; };
const hstack = (st) => { const h = st.addStack(); h.layoutHorizontally(); h.centerAlignContent(); return h; };
const header = (st, title, acc, right) => { const h = hstack(st); text(h, title.toUpperCase(), sans(10, true), acc); h.addSpacer(); if (right) text(h, right, sans(10, true), INK2); st.addSpacer(5); };
const pts = (v) => (Math.round(v * 10) / 10).toString();
const pad = (n) => String(n).padStart(2, '0');
const addDay = (ymd, n) => { const d = new Date(ymd + 'T12:00'); d.setDate(d.getDate() + n); return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()); };
const daysBetween = (a, b) => Math.round((new Date(b.slice(0, 10) + 'T12:00') - new Date(a.slice(0, 10) + 'T12:00')) / 864e5);
const weekday = (ymd, opt = 'long') => new Date(ymd.slice(0, 10) + 'T12:00').toLocaleDateString(undefined, { weekday: opt });
const clock = (iso, c) => { const [h, m] = iso.slice(11, 16).split(':').map(Number); if (c === 24) return iso.slice(11, 16); const hh = h % 12 || 12; return (m ? hh + ':' + pad(m) : String(hh)) + (h < 12 ? 'am' : 'pm'); };
const dayLabel = (ymd, today) => { const n = daysBetween(today, ymd); return n === 0 ? 'Today' : n === 1 ? 'Tomorrow' : n > 1 && n < 7 ? weekday(ymd) : new Date(ymd.slice(0, 10) + 'T12:00').toLocaleDateString(undefined, { month: 'short', day: 'numeric' }); };
const when = (e, D) => (e.all_day ? (e.start.slice(0, 10) === D.date ? 'all day' : dayLabel(e.start, D.date)) : (e.start.slice(0, 10) === D.date ? '' : dayLabel(e.start, D.date) + ' ') + clock(e.start, D.clock));
const due = (t, D) => { const d = t.due.slice(0, 10); if (d === D.date) return t.due.length > 10 ? clock(t.due, D.clock) : 'today'; if (d < D.date) { const n = daysBetween(d, D.date); return n + ' day' + (n > 1 ? 's' : '') + ' late'; } return dayLabel(d, D.date).toLowerCase(); };
const col = (hex, fb) => (/^#[0-9a-f]{6}$/i.test(hex || '') ? new Color(hex) : fb);

function todoRow(st, t, D, showDue = true, size = 13) {
  const r = hstack(st);
  text(r, '□ ', sans(size), t.late ? RED : col(t.color, INK2));
  text(r, t.title, sans(size));
  r.addSpacer();
  if (showDue) text(r, due(t, D), sans(size - 3), t.late ? RED : INK2);
  st.addSpacer(4);
}
function eventRow(st, e, D, size = 13) {
  const r = hstack(st);
  const bar = r.addStack(); bar.size = new Size(3, size + 3); bar.backgroundColor = col(e.color, col(D.color, INK2)); bar.cornerRadius = 1;
  r.addSpacer(7);
  text(r, when(e, D), sans(size - 2, true), INK2);
  r.addSpacer(6);
  text(r, e.title, sans(size));
  r.addSpacer();
  st.addSpacer(4);
}
function bar(st, v, acc, width, h = 5) {
  const b = st.addStack(); b.size = new Size(width, h); b.backgroundColor = LINE; b.layoutHorizontally();
  const f = b.addStack(); f.size = new Size(Math.max(1, Math.min(1, v) * width), h); f.backgroundColor = acc;
  b.addSpacer();
}
const empty = (st, s) => text(st, s, serif(15), INK2, 2);
const W = big || fam === 'medium' ? 300 : 130;

const views = {
  today(D, A) {
    const late = D.todo.filter((t) => t.late).length;
    const open = D.todo.filter((t) => t.late || t.due.slice(0, 10) <= D.date);
    const next = D.events.find((e) => !e.all_day && e.start.slice(0, 10) === D.date);
    if (big) {
      const top = hstack(w); top.bottomAlignContent();
      text(top, Number(D.date.slice(8)), serif(52), A); top.addSpacer(8);
      const s = top.addStack(); s.layoutVertically(); text(s, weekday(D.date), sans(15, true)); text(s, new Date(D.date + 'T12:00').toLocaleDateString(undefined, { month: 'long' }), sans(12), INK2);
      top.addSpacer();
      const p = top.addStack(); p.layoutVertically(); text(p, pts(D.points.today), serif(26)); text(p, 'pts today', sans(10), INK2);
      w.addSpacer(8);
      const evs = D.events.filter((e) => e.start.slice(0, 10) <= addDay(D.date, 1)).slice(0, 4);
      if (evs.length) { header(w, 'Coming up', A); evs.forEach((e) => eventRow(w, e, D)); w.addSpacer(4); }
      header(w, 'To do', A, late ? late + ' late' : null);
      D.todo.slice(0, evs.length ? Math.max(3, 8 - evs.length) : 9).forEach((t) => todoRow(w, t, D));
      if (!D.todo.length) empty(w, 'Nothing due. Don’t get used to it.');
      w.addSpacer();
      return;
    }
    const row = hstack(w); row.topAlignContent();
    const left = row.addStack(); left.layoutVertically();
    text(left, Number(D.date.slice(8)), serif(small ? 54 : 64), A);
    text(left, weekday(D.date), sans(12, true));
    left.addSpacer(6);
    text(left, pts(D.points.today) + ' pts today', sans(11), INK2);
    text(left, open.length ? open.length + ' to do' + (late ? ' · ' + late + ' late' : '') : 'All done', sans(11), late ? RED : INK2);
    if (!small) {
      row.addSpacer(18);
      const right = row.addStack(); right.layoutVertically();
      if (next) { text(right, 'NEXT · ' + clock(next.start, D.clock), sans(10, true), A); text(right, next.title, sans(13, true)); right.addSpacer(6); }
      D.todo.slice(0, next ? 3 : 4).forEach((t) => todoRow(right, t, D, false));
      if (!D.todo.length && !next) empty(right, 'Nothing due. Don’t get used to it.');
      row.addSpacer();
    }
  },
  todo(D, A) {
    const list = D.page ? D.page.todo : D.todo;
    const late = list.filter((t) => t.late).length;
    const c = D.page ? col(D.page.color, A) : A;
    header(w, D.page ? D.page.label : 'To do', c, list.length + ' open' + (late ? ' · ' + late + ' late' : ''));
    list.slice(0, big ? 13 : small ? 4 : 5).forEach((t) => todoRow(w, t, D, !small, small ? 12 : 13));
    if (!list.length) empty(w, 'Nothing due. Don’t get used to it.');
    w.addSpacer();
  },
  next(D, A) {
    header(w, 'Up next', A);
    if (small) {
      const e = D.events[0];
      if (!e) return empty(w, 'A clear calendar.');
      text(w, when(e, D), serif(24), col(e.color, A)); text(w, e.title, sans(14, true), INK, 2);
      if (e.location) text(w, e.location, sans(11), INK2);
      w.addSpacer();
      if (D.events[1]) text(w, 'then ' + D.events[1].title + ' · ' + when(D.events[1], D), sans(10), INK2, 2);
      return;
    }
    if (!big) { D.events.slice(0, 5).forEach((e) => eventRow(w, e, D)); if (!D.events.length) empty(w, 'A clear calendar.'); w.addSpacer(); return; }
    let last = null, n = 0;
    for (const e of D.events) {
      const d = e.start.slice(0, 10);
      if (d !== last) { if (n > 11) break; w.addSpacer(3); text(w, dayLabel(d, D.date), sans(11, true), d === D.date ? A : INK); w.addSpacer(3); last = d; }
      eventRow(w, e, D); n++;
      if (n >= 13) break;
    }
    if (!D.events.length) empty(w, 'Two clear weeks. Suspicious.');
    w.addSpacer();
  },
  month(D, A) {
    const first = D.month.first, ws = D.week_start || 0;
    const lead = (new Date(first + 'T12:00').getDay() - ws + 7) % 7;
    const [y, m] = D.date.split('-').map(Number);
    const len = new Date(y, m, 0).getDate();
    const t = hstack(w); text(t, new Date(D.date + 'T12:00').toLocaleDateString(undefined, { month: 'long' }), serif(small ? 16 : 22)); t.addSpacer(); text(t, D.todo.length + ' to do', sans(11, true), INK2);
    w.addSpacer(6);
    const cw = small ? 17 : big ? 40 : 38;
    const heads = hstack(w);
    for (let i = 0; i < 7; i++) { const c = heads.addStack(); c.size = new Size(cw, 12); text(c, 'SMTWTFS'[(i + ws) % 7], sans(9, true), INK2); }
    const cells = [...Array(lead).fill(null), ...Array.from({ length: len }, (_, i) => first.slice(0, 8) + pad(i + 1))];
    let rows = [];
    for (let i = 0; i < cells.length; i += 7) rows.push(cells.slice(i, i + 7));
    if (!big) { const wk = rows.findIndex((r) => r.includes(D.date)); rows = [rows[wk]]; }
    for (const r of rows) {
      const h = hstack(w);
      for (const d of r) {
        const c = h.addStack(); c.size = new Size(cw, small ? 20 : 30); c.layoutVertically(); c.centerAlignContent();
        if (!d) continue;
        const n = D.month.counts[d] || 0;
        const num = c.addStack(); num.size = new Size(small ? 16 : 24, small ? 16 : 24); num.cornerRadius = small ? 8 : 12; num.centerAlignContent();
        if (d === D.date) num.backgroundColor = A;
        text(num, Number(d.slice(8)), sans(small ? 10 : 13, d === D.date), d === D.date ? Color.white() : d < D.date ? INK2 : INK);
        if (!small) text(c, n ? '•'.repeat(Math.min(n, 3)) : ' ', sans(8), A);
      }
    }
    w.addSpacer();
    if (!small) D.events.filter((e) => big || e.start.slice(0, 10) === D.date).slice(0, 2).forEach((e) => eventRow(w, e, D, 12));
  },
  points(D, A) {
    const p = D.points;
    const top = hstack(w);
    const l = top.addStack(); l.layoutVertically();
    text(l, 'LEVEL', sans(9, true), INK2); text(l, p.level, serif(small ? 44 : 50), A);
    top.addSpacer(14);
    if (!small) {
      for (const [v, k] of [[p.today, 'today'], [p.week, 'this week'], [p.balance, 'to spend']]) { const s = top.addStack(); s.layoutVertically(); text(s, pts(v), serif(20)); text(s, k, sans(9), INK2); top.addSpacer(12); }
    }
    top.addSpacer();
    w.addSpacer(4);
    bar(w, p.level_needs ? p.level_progress / p.level_needs : 0, A, W, 6);
    w.addSpacer(3);
    text(w, pts(p.level_needs - p.level_progress) + ' to level ' + (p.level + 1) + (small ? '' : ' · ' + pts(p.lifetime) + ' all time'), sans(10), INK2);
    if (small) { w.addSpacer(); text(w, pts(p.today) + ' today · ' + pts(p.week) + ' week', sans(11), INK2); return; }
    w.addSpacer(8);
    const mx = Math.max(1, ...p.per_day);
    const chart = hstack(w); chart.bottomAlignContent();
    p.per_day.forEach((v, i) => { const b = chart.addStack(); b.size = new Size((W - 13 * 3) / 14, Math.max(2, (v / mx) * 40)); b.backgroundColor = i === 13 ? A : new Color(A.hex, 0.45); b.cornerRadius = 1.5; if (i < 13) chart.addSpacer(3); });
    if (big) {
      w.addSpacer(10); header(w, 'Big goals', A);
      D.goals.slice(0, 3).forEach((g) => goalRow(g, A));
      w.addSpacer(4); header(w, 'Rewards', A);
      D.rewards.slice(0, 3).forEach((r) => { const h = hstack(w); text(h, r.name, sans(13)); h.addSpacer(); text(h, r.can_claim ? 'ready' : r.cost != null ? pts(r.cost) + ' pts' : 'locked', sans(11, r.can_claim), r.can_claim ? A : INK2); w.addSpacer(3); });
    }
    w.addSpacer();
  },
  goals(D, A) {
    if (small && D.goals[0]) {
      const g = D.goals[0];
      header(w, 'Goal', A); text(w, g.name, sans(14, true), INK, 2);
      const h = hstack(w); h.bottomAlignContent(); text(h, g.level, serif(40), A); h.addSpacer(4); text(h, g.level_name || 'level', sans(11, true), INK2);
      w.addSpacer(); bar(w, g.needs ? g.progress / g.needs : 0, A, W); w.addSpacer(3);
      text(w, pts(g.needs - g.progress) + ' to ' + (g.next_name || 'level ' + (g.level + 1)), sans(10), INK2);
      return;
    }
    header(w, 'Big goals', A, 'level ' + D.points.level + ' overall');
    D.goals.slice(0, big ? 7 : 3).forEach((g) => { goalRow(g, A); if (big) { text(w, pts(g.progress) + ' / ' + pts(g.needs) + ' to ' + (g.next_name || 'level ' + (g.level + 1)) + ' · ' + pts(g.score) + ' all time', sans(10), INK2); w.addSpacer(6); } });
    if (!D.goals.length) empty(w, 'Add a big goal on the Goals page.');
    w.addSpacer();
  },
  habits(D, A) {
    const risk = D.habits.filter((h) => h.at_risk).length;
    header(w, 'Habits', A, risk ? risk + ' at risk' : null);
    for (const h of D.habits.slice(0, big ? 8 : small ? 3 : 4)) {
      const r = hstack(w);
      text(r, h.name, sans(13, true), h.at_risk ? RED : INK); r.addSpacer(8);
      if (!small) text(r, '●'.repeat(Math.min(h.count, 10)) + '○'.repeat(Math.max(0, Math.min(h.target, 10) - h.count)), sans(9), h.at_risk ? RED : A);
      r.addSpacer();
      text(r, small ? h.count + '/' + h.target : h.streak ? h.streak + ' ' + (h.period === 'day' ? 'day' : 'wk') + ' streak' : 'no streak', sans(10, true), small ? INK2 : h.streak ? A : INK2);
      if (big || (h.at_risk && !small)) text(w, h.at_risk ? 'needs ' + h.needed + ' more ' + (h.period === 'day' ? 'today' : 'this week') : h.count + ' of ' + h.target + ' ' + (h.period === 'day' ? 'today' : 'this week') + ' · best ' + h.best, sans(10), h.at_risk ? RED : INK2);
      w.addSpacer(big ? 8 : 5);
    }
    if (!D.habits.length) empty(w, 'No habits yet.');
    w.addSpacer();
  },
  score(D, A) {
    header(w, small ? 'This week' : 'Scoreboard · this week', A);
    const mx = Math.max(1, ...D.people.map((p) => p.week));
    D.people.slice(0, big ? 8 : 3).forEach((p, i) => {
      const c = col(p.color, INK2);
      const r = hstack(w);
      text(r, i === 0 ? '★ ' : (i + 1) + ' ', sans(11, true), c);
      text(r, p.me ? 'You' : p.name, sans(small ? 13 : 14, true));
      if (!small) { r.addSpacer(6); text(r, 'lv ' + p.level, sans(10), INK2); }
      r.addSpacer();
      if (!small) { text(r, '+' + pts(p.today) + ' today  ', sans(10), INK2); }
      text(r, pts(p.week), serif(i === 0 ? 22 : 18));
      if (!small) { w.addSpacer(3); bar(w, p.week / mx, c, W, big ? 7 : 5); }
      w.addSpacer(big ? 10 : 6);
    });
    if (D.people.length < 2) text(w, 'Add a friend on Together to compete.', sans(11), INK2, 2);
    w.addSpacer();
  },
  birthdays(D, A) {
    const icon = (k) => (k === 'anniversary' ? '♥' : k === 'birthday' ? '✱' : '✦');
    const whenS = (s) => (s.days === 0 ? 'today' : s.days === 1 ? 'tomorrow' : 'in ' + s.days + ' days');
    if (small && D.special[0]) {
      const s = D.special[0];
      header(w, 'Coming up', A); w.addSpacer();
      text(w, s.days === 0 ? 'Today' : s.days, serif(44), A); if (s.days) text(w, s.days === 1 ? 'day' : 'days', sans(11), INK2);
      text(w, icon(s.kind) + ' ' + s.title, sans(13, true), INK, 2); if (s.label) text(w, s.label, sans(11), INK2);
      return;
    }
    header(w, 'Birthdays and holidays', A);
    D.special.slice(0, big ? 11 : 4).forEach((s) => { const r = hstack(w); text(r, icon(s.kind) + '  ', sans(13), A); text(r, s.title, sans(13, s.days <= 7)); if (s.label) { r.addSpacer(6); text(r, s.label, sans(10), INK2); } r.addSpacer(); text(r, whenS(s), sans(11), s.days <= 7 ? A : INK2); w.addSpacer(6); });
    if (!D.special.length) empty(w, 'Add birthdays in Settings.');
    w.addSpacer();
  },
  page(D, A) {
    const pg = D.page;
    if (!pg) return empty(w, 'No page called ' + PAGE + '.');
    const c = col(pg.color, A);
    const h = hstack(w); const sw = h.addStack(); sw.size = new Size(10, 10); sw.backgroundColor = c; sw.cornerRadius = 2; h.addSpacer(6); text(h, pg.label, serif(small ? 18 : 20)); h.addSpacer(); if (!small) text(h, pg.todo.length + ' to do', sans(10, true), INK2);
    w.addSpacer(6);
    if (big && pg.why) { text(w, pg.why, serif(12), INK2, 2); w.addSpacer(6); }
    pg.todo.slice(0, big ? 7 : small ? 3 : 4).forEach((t) => todoRow(w, t, D, !small, small ? 12 : 13));
    if (!pg.todo.length) empty(w, 'Nothing to do here.');
    if (!small && pg.events.length) { w.addSpacer(4); header(w, 'Coming up', c); pg.events.slice(0, big ? 5 : 2).forEach((e) => eventRow(w, e, D)); }
    w.addSpacer();
  },
};
function goalRow(g, A) {
  const r = hstack(w);
  text(r, g.level + ' ', serif(17), A); text(r, g.name, sans(13, true));
  if (g.level_name) { r.addSpacer(6); text(r, g.level_name, sans(10, true), A); }
  r.addSpacer(); text(r, '+' + pts(g.week) + ' wk', sans(10), INK2);
  w.addSpacer(3); bar(w, g.needs ? g.progress / g.needs : 0, A, W); w.addSpacer(7);
}

if (!TOKEN) {
  text(w, 'Add your Life API key as this widget’s Parameter.', sans(13), INK, 3);
} else {
  try {
    const q = PAGE ? '?tag=' + encodeURIComponent(PAGE) : '';
    const r = new Request(BASE + '/api/widget' + q);
    r.headers = { authorization: 'Bearer ' + TOKEN };
    const D = await r.loadJSON();
    if (D.error) throw new Error(D.error);
    const A = col(D.color, new Color('#7047eb'));
    w.url = BASE + '/#' + ({ today: '/', todo: PAGE ? '/t/' + encodeURIComponent(PAGE) : '/tasks', next: '/cal', month: '/cal/month', points: '/goals', goals: '/goals', habits: '/goals', score: '/together', birthdays: '/settings', page: '/t/' + encodeURIComponent((D.page && D.page.tag) || PAGE || '') })[MODE];
    views[MODE](D, A);
  } catch (e) {
    text(w, 'Couldn’t reach Life: ' + e.message, sans(12), INK2, 3);
  }
}
w.refreshAfterDate = new Date(Date.now() + 15 * 60000);
Script.setWidget(w);
if (config.runsInApp) await w.presentLarge();
Script.complete();
