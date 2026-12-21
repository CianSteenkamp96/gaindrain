// Tiny SVG charts: bars or a line around a zero baseline, coloured by the energy scale.
// Tap or hover a period to read its value.

import { level, formatSigned } from './model.js';

const NS = 'http://www.w3.org/2000/svg';

function s(tag, attrs = {}, ...kids) {
  const el = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) if (v != null) el.setAttribute(k, v);
  el.append(...kids);
  return el;
}

/** A bar from the baseline y0 to y1 with 4px rounded corners at the data end only. */
function barPath(x, w, y0, y1) {
  if (Math.abs(y1 - y0) < 2) y1 = y0 - 2;
  const up = y1 < y0;
  const r = Math.min(4, w / 2, Math.abs(y1 - y0));
  const yr = up ? y1 + r : y1 - r;
  return `M${x},${y0}V${yr}Q${x},${y1} ${x + r},${y1}H${x + w - r}Q${x + w},${y1} ${x + w},${yr}V${y0}Z`;
}

/**
 * series: [{ label, value (number | null), ... }]
 * Returns { svg, select(i) }. onSelect(datum) runs when a period is picked.
 */
export function renderChart(series, { style = 'bar', onSelect = () => {}, ariaLabel = '' } = {}) {
  const W = 340;
  const H = 168;
  const L = 30;
  const R = 6;
  const T = 12;
  const B = 22;
  const vals = series.map((d) => d.value).filter((v) => v != null);
  const dataMax = Math.max(0, ...vals);
  const dataMin = Math.min(0, ...vals);
  let max = dataMax;
  let min = dataMin;
  if (max === min) max = 1;
  const span = max - min;
  max += span * 0.08;
  if (min < 0) min -= span * 0.08;

  const y = (v) => T + ((max - v) / (max - min)) * (H - T - B);
  const band = (W - L - R) / series.length;
  const cx = (i) => L + band * (i + 0.5);

  const svg = s('svg', { class: 'chart', viewBox: `0 0 ${W} ${H}`, role: 'img', 'aria-label': ariaLabel });

  // Recessive axis: a zero line plus faint lines at the highest and lowest values.
  for (const v of new Set([dataMax, dataMin])) {
    if (Math.abs(y(v) - y(0)) < 12) continue; // would collide with the 0 label
    svg.append(
      s('line', { class: 'grid', x1: L, x2: W - R, y1: y(v), y2: y(v) }),
      s('text', { x: L - 6, y: y(v) + 3, 'text-anchor': 'end' }, formatSigned(v, Number.isInteger(v) ? 0 : 1)),
    );
  }
  svg.append(
    s('line', { class: 'axis', x1: L, x2: W - R, y1: y(0), y2: y(0) }),
    s('text', { x: L - 6, y: y(0) + 3, 'text-anchor': 'end' }, '0'),
  );

  const marks = [];
  if (style === 'line') {
    let d = '';
    let pen = false;
    series.forEach((p, i) => {
      if (p.value == null) return void (pen = false);
      d += `${pen ? 'L' : 'M'}${cx(i).toFixed(1)},${y(p.value).toFixed(1)}`;
      pen = true;
    });
    svg.append(s('path', { class: 'line', d }));
    series.forEach((p, i) => {
      marks[i] = p.value == null ? null : s('circle', { class: `dot fill-${level(p.value)}`, cx: cx(i), cy: y(p.value), r: 4 });
    });
  } else {
    const w = Math.max(2, Math.min(26, band - 2));
    series.forEach((p, i) => {
      marks[i] = p.value == null ? null : s('path', { class: `bar fill-${level(p.value)}`, d: barPath(cx(i) - w / 2, w, y(0), y(p.value)) });
    });
  }
  marks.forEach((m) => m && svg.append(m));

  // Sparse x labels, so they never collide.
  const every = Math.ceil(series.length / 7);
  series.forEach((p, i) => {
    if ((series.length - 1 - i) % every !== 0) return;
    const last = i === series.length - 1 && band < 40;
    svg.append(s('text', { x: last ? W - R : cx(i), y: H - 6, 'text-anchor': last ? 'end' : 'middle' }, p.label));
  });

  function select(i) {
    marks.forEach((m, j) => m?.classList.toggle('dim', j !== i));
    onSelect(series[i]);
  }

  // Hit targets: the full height of each period's slot, wider than the mark.
  series.forEach((p, i) => {
    const hit = s('rect', { class: 'hit', x: L + band * i, y: 0, width: band, height: H });
    hit.addEventListener('pointerenter', () => select(i));
    hit.addEventListener('pointerdown', () => select(i));
    svg.append(hit);
  });

  return { svg, select };
}
