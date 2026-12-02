// Inline SVG charts (no library). Colorblind-safe: the Okabe-Ito palette plus a different MARKER SHAPE per series, direct value labels, and every chart is
// meant to be shown with a table fallback (see screens.js). Text only: no sound, nothing is stored.
const NS = 'http://www.w3.org/2000/svg';
export const PALETTE = Object.freeze(['#0072B2', '#E69F00', '#009E73', '#CC79A7', '#D55E00', '#56B4E9', '#000000']);
const MARKERS = ['circle', 'square', 'triangle', 'diamond', 'cross'];

function el(tag, attrs = {}, ...children) {
  const e = globalThis.document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) if (v !== null && v !== undefined) e.setAttribute(k, String(v));
  for (const c of children.flat()) if (c !== null && c !== undefined) e.append(c instanceof globalThis.Node ? c : globalThis.document.createTextNode(String(c)));
  return e;
}
const text = (x, y, s, attrs = {}) => el('text', { x, y, 'font-size': 12, fill: 'currentColor', ...attrs }, s);

/** One bar per item { label, value, valueText? }, scale 0..max. Labels sit ABOVE each bar, so narrow screens need no side space. */
export function barChart({ items, max = 100, title }) {
  const W = 320; const rowH = 44; const left = 8; const right = 52; const H = Math.max(1, items.length) * rowH + 8;
  const svg = el('svg', { viewBox: `0 0 ${W} ${H}`, class: 'chart chart-bar', role: 'img', 'aria-label': `${title}: ${items.map((i) => `${i.label} ${i.valueText ?? i.value}`).join(', ')}`, preserveAspectRatio: 'xMinYMin meet' }, el('title', {}, title));
  items.forEach((it, i) => {
    const y = 4 + i * rowH; const w = Math.max(0, Math.min(1, it.value / max)) * (W - left - right);
    svg.append(text(left, y + 14, it.label),
      el('rect', { x: left, y: y + 20, width: W - left - right, height: 14, fill: '#e6e6e6' }),
      el('rect', { x: left, y: y + 20, width: w, height: 14, fill: PALETTE[0] }),
      text(left + (W - left - right) + 6, y + 32, it.valueText ?? String(Math.round(it.value)), { 'font-weight': 700 }));
  });
  return svg;
}

const marker = (shape, x, y, color) => {
  const r = 4.5;
  if (shape === 'square') return el('rect', { x: x - r, y: y - r, width: 2 * r, height: 2 * r, fill: color });
  if (shape === 'triangle') return el('polygon', { points: `${x},${y - r - 1} ${x - r - 1},${y + r} ${x + r + 1},${y + r}`, fill: color });
  if (shape === 'diamond') return el('polygon', { points: `${x},${y - r - 1} ${x + r + 1},${y} ${x},${y + r + 1} ${x - r - 1},${y}`, fill: color });
  if (shape === 'cross') return el('path', { d: `M${x - r} ${y - r}L${x + r} ${y + r}M${x + r} ${y - r}L${x - r} ${y + r}`, stroke: color, 'stroke-width': 2.5, fill: 'none' });
  return el('circle', { cx: x, cy: y, r, fill: color });
};
export const markerOf = (i) => MARKERS[i % MARKERS.length];
export const colorOf = (i) => PALETTE[i % PALETTE.length];

/** Lines over `days` (strings); series = [{ id, name, points: [{ day, value }] }]; y scale 0..yMax. */
export function lineChart({ days, series, yMax = 100, title, unit = '' }) {
  const W = 320; const H = 200; const L = 34; const R = 12; const T = 10; const B = 40;
  const xOf = (i) => (days.length <= 1 ? L + (W - L - R) / 2 : L + (i * (W - L - R)) / (days.length - 1));
  const yOf = (v) => T + (1 - Math.max(0, Math.min(1, v / yMax))) * (H - T - B);
  const svg = el('svg', { viewBox: `0 0 ${W} ${H}`, class: 'chart chart-line', role: 'img', 'aria-label': `${title}: ${series.map((s) => `${s.name} ${s.points.map((p) => `${p.day} ${Math.round(p.value)}${unit}`).join(', ')}`).join('; ')}`, preserveAspectRatio: 'xMinYMin meet' }, el('title', {}, title));
  for (const f of [0, 0.5, 1]) { const y = yOf(f * yMax); svg.append(el('line', { x1: L, x2: W - R, y1: y, y2: y, stroke: '#cfcfcf', 'stroke-width': 1 }), text(2, y + 4, Math.round(f * yMax))); }
  days.forEach((d, i) => { if (days.length <= 6 || i % Math.ceil(days.length / 6) === 0 || i === days.length - 1) svg.append(text(xOf(i), H - B + 16, d.slice(5), { 'text-anchor': 'middle', 'font-size': 11 })); });
  series.forEach((s, si) => {
    const pts = s.points.map((p) => [xOf(days.indexOf(p.day)), yOf(p.value)]);
    if (pts.length > 1) svg.append(el('polyline', { points: pts.map((p) => p.join(',')).join(' '), fill: 'none', stroke: colorOf(si), 'stroke-width': 2 }));
    for (const [x, y] of pts) svg.append(marker(markerOf(si), x, y, colorOf(si)));
  });
  return svg;
}

/** The legend as plain HTML nodes is built by the caller; this gives the shape name for the text legend. */
export const MARKER_NAME = Object.freeze({ circle: '●', square: '■', triangle: '▲', diamond: '◆', cross: '✕' });
