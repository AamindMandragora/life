// Life on your iPhone home screen, through the free Scriptable app (scriptable.app).
// Setup: Settings → iPhone widget in Life explains it. In short: paste this into a new Scriptable script,
// add a Scriptable widget to your home screen, long-press it → Edit Widget → Script: this one,
// Parameter: an API key from Life (Settings → API keys). Small and medium sizes both work.
const BASE = '__BASE__';
const TOKEN = args.widgetParameter || '';

async function get(path) {
  const r = new Request(BASE + '/api/' + path);
  r.headers = { authorization: 'Bearer ' + TOKEN };
  return r.loadJSON();
}
const dark = Device.isUsingDarkAppearance();
const INK = new Color(dark ? '#f4f4f6' : '#0b0b0f');
const INK2 = new Color(dark ? '#a3a3ad' : '#55555f');
const PAPER = new Color(dark ? '#0a0a0c' : '#ffffff');
const serif = (n) => new Font('Georgia', n);
const sans = (n, w) => (w ? Font.semiboldSystemFont(n) : Font.systemFont(n));

const w = new ListWidget();
w.backgroundColor = PAPER;
w.url = BASE + '/#/';
w.setPadding(14, 16, 14, 16);
if (!TOKEN) {
  const t = w.addText('Add your Life API key as this widget’s Parameter.');
  t.font = sans(13); t.textColor = INK;
} else {
  try {
    const [day, pr, st] = await Promise.all([get('day'), get('progress'), get('settings')]);
    const ACC = new Color(/^#[0-9a-f]{6}$/i.test(st.accent || '') ? st.accent : '#5b2bff');
    const open = [...day.overdue.map((x) => ({ ...x, late: true })), ...day.due.filter((x) => !x.done)];
    const now = day.now.slice(11, 16);
    const next = day.events.find((e) => !e.all_day && (e.end || '').slice(11, 16) > now);
    const fam = config.widgetFamily || 'medium';
    const row = w.addStack(); row.layoutHorizontally(); row.topAlignContent();
    const left = row.addStack(); left.layoutVertically();
    const num = left.addText(String(Number(day.date.slice(8)))); num.font = serif(fam === 'small' ? 54 : 64); num.textColor = ACC; num.lineLimit = 1;
    const wd = left.addText(new Date(day.date + 'T12:00').toLocaleDateString(undefined, { weekday: 'long' })); wd.font = sans(12, true); wd.textColor = INK;
    left.addSpacer(6);
    const pts = left.addText(pr.today_points + ' pts today'); pts.font = sans(11); pts.textColor = INK2;
    const sum = left.addText(open.length ? open.length + ' to do' + (day.overdue.length ? ' · ' + day.overdue.length + ' late' : '') : 'All done'); sum.font = sans(11); sum.textColor = day.overdue.length ? new Color('#e5484d') : INK2;
    if (fam !== 'small') {
      row.addSpacer(18);
      const right = row.addStack(); right.layoutVertically();
      if (next) {
        const h = right.addText('Next · ' + next.start.slice(11, 16)); h.font = sans(10, true); h.textColor = ACC;
        const e = right.addText(next.title); e.font = sans(13, true); e.textColor = INK; e.lineLimit = 1;
        right.addSpacer(6);
      }
      for (const x of open.slice(0, next ? 3 : 4)) {
        const line = right.addStack(); line.centerAlignContent();
        const box = line.addText('□ '); box.font = sans(12); box.textColor = x.late ? new Color('#e5484d') : INK2;
        const t = line.addText(x.title); t.font = sans(13); t.textColor = INK; t.lineLimit = 1;
      }
      if (!open.length && !next) { const t = right.addText('Nothing due. Don’t get used to it.'); t.font = serif(16); t.textColor = INK; }
      row.addSpacer();
    }
  } catch (e) {
    const t = w.addText('Couldn’t reach Life: ' + e.message); t.font = sans(12); t.textColor = INK2;
  }
}
w.refreshAfterDate = new Date(Date.now() + 15 * 60000);
Script.setWidget(w);
if (config.runsInApp) await w.presentMedium();
Script.complete();
