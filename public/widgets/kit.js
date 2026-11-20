// Shared bits for widgets. A widget is a module in /widgets/ that exports
//   export const meta = { title, area };
//   export function render(el, ctx) { ... }
// ctx = { life (SDK client), items, of(form), byId, today, addDays, weekStart, colorOf, refresh(), toast(msg), esc, fmtDate }
// Read from ctx (the data the app already loaded through the API); write through ctx.life, then await ctx.refresh().

export const svg = (w, h, inner, cls = '') => `<svg class="wsvg ${cls}" viewBox="0 0 ${w} ${h}" preserveAspectRatio="none" role="img">${inner}</svg>`;

// Bars: values [{v, label, hi, c}] scaled to max; optional target line.
export function bars(vals, { h = 90, target = null, max = null } = {}) {
  const m = max ?? Math.max(1, target || 0, ...vals.map((x) => x.v));
  const w = 100 / vals.length;
  const rects = vals.map((x, i) => {
    const bh = (x.v / m) * (h - 14);
    return `<rect x="${i * w + w * 0.18}" y="${h - 14 - bh}" width="${w * 0.64}" height="${Math.max(bh, x.v ? 1.5 : 0)}" rx="1.2" fill="${x.c || 'var(--wc)'}" opacity="${x.hi ? 1 : 0.55}"><title>${x.label}: ${x.v}</title></rect>`;
  }).join('');
  const tl = target ? `<line x1="0" x2="100" y1="${h - 14 - (target / m) * (h - 14)}" y2="${h - 14 - (target / m) * (h - 14)}" stroke="var(--ink-3)" stroke-dasharray="1.5 1.5" stroke-width=".5" vector-effect="non-scaling-stroke"/>` : '';
  return svg(100, h - 14, tl + rects) + `<div class="wlabels">${vals.map((x) => `<span class="${x.hi ? 'hi' : ''}">${x.label}</span>`).join('')}</div>`;
}

// Line through points (sparkline), with the last point marked.
export function line(pts, { h = 60, pad = 4 } = {}) {
  if (pts.length < 2) return '';
  const xs = pts.map((p) => p.x), ys = pts.map((p) => p.y);
  const x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys);
  const X = (x) => ((x - x0) / (x1 - x0 || 1)) * 100, Y = (y) => pad + (1 - (y - y0) / (y1 - y0 || 1)) * (h - pad * 2);
  const d = pts.map((p, i) => `${i ? 'L' : 'M'}${X(p.x).toFixed(2)},${Y(p.y).toFixed(2)}`).join('');
  const l = pts.at(-1);
  return svg(100, h, `<path d="${d}" fill="none" stroke="var(--wc)" stroke-width="2" vector-effect="non-scaling-stroke" stroke-linejoin="round"/><circle cx="${X(l.x)}" cy="${Y(l.y)}" r="1.6" fill="var(--wc)"/>`);
}

// Calendar heatmap: weeks × 7 cells, value per day 0..1.
export function heat(days, { weeks = 10 } = {}) {
  const cell = 100 / weeks;
  return svg(100, 7 * cell * 0.62, days.map((d, i) => {
    const wk = Math.floor(i / 7), dw = i % 7;
    return `<rect x="${wk * cell + cell * 0.1}" y="${dw * cell * 0.62 + 0.3}" width="${cell * 0.8}" height="${cell * 0.52}" rx="1" fill="${d.v ? 'var(--wc)' : 'var(--surface-2)'}" opacity="${d.v ? 0.35 + d.v * 0.65 : 1}"><title>${d.label}</title></rect>`;
  }).join(''), 'heat');
}

export const btn = (label, act, extra = '') => `<button type="button" class="btn sm ghost" data-w-act="${act}" ${extra}>${label}</button>`;
export const ymdLabel = (ymd) => new Date(ymd + 'T12:00:00').toLocaleDateString(undefined, { weekday: 'narrow' });
