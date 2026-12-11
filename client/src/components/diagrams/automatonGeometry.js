// Shapes for state diagrams — arrows, loops, label placement, the canvas
// bounds — shared by the interactive canvas (AutomatonDiagram.jsx) and the
// static SVG that note exports embed, so an export looks like the note.
// Pure functions, no React.

import { isTocKind, labelLines, notationOf, stateRadius } from '../../lib/automata';

export const W = 640;
export const MIN_H = 300;
export const PAD = 48;
export const LINE = 14;
export const HEAD = 8;
export const FONT = 'ui-monospace, SFMono-Regular, Menlo, monospace';
const CHAR = 7.2;

export const f = (n) => Math.round(n * 10) / 10;
export const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const unit = (x, y) => { const l = Math.hypot(x, y) || 1; return { x: x / l, y: y / l }; };
const textW = (s) => Array.from(String(s)).length * CHAR;
export const segDist = (p, a, b) => {
  const dx = b.x - a.x, dy = b.y - a.y;
  const k = clamp(((p.x - a.x) * dx + (p.y - a.y) * dy) / (dx * dx + dy * dy || 1), 0, 1);
  return Math.hypot(p.x - (a.x + k * dx), p.y - (a.y + k * dy));
};

// An arrow between two states. `bend` is how far its middle sits off the
// straight line, to the left of travel (a left-to-right arrow bends up).
export function edgeGeometry(a, ra, b, rb, bend) {
  const dx = b.x - a.x, dy = b.y - a.y;
  const len = Math.hypot(dx, dy) || 1;
  const n = { x: dy / len, y: -dx / len };
  const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
  if (!bend) {
    const u = { x: dx / len, y: dy / len };
    const s = { x: a.x + u.x * ra, y: a.y + u.y * ra };
    const tip = { x: b.x - u.x * rb, y: b.y - u.y * rb };
    const end = { x: tip.x - u.x * HEAD * 0.8, y: tip.y - u.y * HEAD * 0.8 };
    return { d: `M${f(s.x)} ${f(s.y)}L${f(end.x)} ${f(end.y)}`, tip, dir: u, apex: mid, n, pts: [s, tip] };
  }
  const c = { x: mid.x + n.x * bend * 2, y: mid.y + n.y * bend * 2 };
  const su = unit(c.x - a.x, c.y - a.y);
  const eu = unit(c.x - b.x, c.y - b.y);
  const s = { x: a.x + su.x * ra, y: a.y + su.y * ra };
  const tip = { x: b.x + eu.x * rb, y: b.y + eu.y * rb };
  const dir = { x: -eu.x, y: -eu.y };
  const end = { x: tip.x - dir.x * HEAD * 0.8, y: tip.y - dir.y * HEAD * 0.8 };
  // the middle of the curve as drawn (its ends start on the circles, not the centres)
  const apex = { x: 0.25 * s.x + 0.5 * c.x + 0.25 * tip.x, y: 0.25 * s.y + 0.5 * c.y + 0.25 * tip.y };
  const pts = Array.from({ length: 17 }, (_, i) => {
    const k = i / 16;
    return { x: (1 - k) ** 2 * s.x + 2 * (1 - k) * k * c.x + k * k * tip.x, y: (1 - k) ** 2 * s.y + 2 * (1 - k) * k * c.y + k * k * tip.y };
  });
  return { d: `M${f(s.x)} ${f(s.y)}Q${f(c.x)} ${f(c.y)} ${f(end.x)} ${f(end.y)}`, tip, dir, apex, n: bend > 0 ? n : { x: -n.x, y: -n.y }, pts };
}

// A loop on one state, pointing out at `angle` degrees (−90 = straight up).
export function loopGeometry(c, r, angle) {
  const th = (angle * Math.PI) / 180;
  const at = (a, d) => ({ x: c.x + Math.cos(a) * d, y: c.y + Math.sin(a) * d });
  const p1 = at(th - 0.45, r);
  const p2 = at(th + 0.45, r);
  const c1 = at(th - 0.72, r + 60);
  const c2 = at(th + 0.72, r + 60);
  const dir = unit(p2.x - c2.x, p2.y - c2.y);
  const end = { x: p2.x - dir.x * HEAD * 0.8, y: p2.y - dir.y * HEAD * 0.8 };
  const apex = {
    x: 0.125 * p1.x + 0.375 * c1.x + 0.375 * c2.x + 0.125 * p2.x,
    y: 0.125 * p1.y + 0.375 * c1.y + 0.375 * c2.y + 0.125 * p2.y,
  };
  const pts = Array.from({ length: 17 }, (_, i) => {
    const k = i / 16, m = 1 - k;
    return { x: m ** 3 * p1.x + 3 * m * m * k * c1.x + 3 * m * k * k * c2.x + k ** 3 * p2.x, y: m ** 3 * p1.y + 3 * m * m * k * c1.y + 3 * m * k * k * c2.y + k ** 3 * p2.y };
  });
  return { d: `M${f(p1.x)} ${f(p1.y)}C${f(c1.x)} ${f(c1.y)} ${f(c2.x)} ${f(c2.y)} ${f(end.x)} ${f(end.y)}`, tip: p2, dir, apex, n: { x: Math.cos(th), y: Math.sin(th) }, pts };
}

// Where an arrow's label goes: just off its middle, on the outside of the bend.
export function labelBox(apex, n, lines) {
  const gap = 6;
  const p = { x: apex.x + n.x * gap, y: apex.y + n.y * gap };
  const anchor = n.x > 0.38 ? 'start' : n.x < -0.38 ? 'end' : 'middle';
  const h = Math.max(1, lines.length) * LINE;
  const top = n.y < -0.38 ? p.y - h : n.y > 0.38 ? p.y : p.y - h / 2;
  const w = Math.max(12, ...lines.map(textW));
  const left = anchor === 'start' ? p.x : anchor === 'end' ? p.x - w : p.x - w / 2;
  return { x: p.x, top, anchor, w, h, left, cx: left + w / 2, cy: top + h / 2 };
}

export const arrowHead = (tip, dir) => {
  const px = -dir.y, py = dir.x;
  const bx = tip.x - dir.x * HEAD, by = tip.y - dir.y * HEAD;
  return `${f(tip.x)},${f(tip.y)} ${f(bx + px * 4.5)},${f(by + py * 4.5)} ${f(bx - px * 4.5)},${f(by - py * 4.5)}`;
};

// Every arrow's shape and label box, with an optional state or arrow mid-drag.
export function buildScene(kind, states, transitions, live, notation = 'slash') {
  const byId = Object.fromEntries(states.map((s) => [s.id, s]));
  const P = (s) => (live?.move?.id === s.id ? { x: live.move.x, y: live.move.y } : { x: s.x, y: s.y });
  const pairs = new Set(transitions.map((t) => `${t.from}>${t.to}`));
  const edges = [];
  transitions.forEach((t) => {
    const a = byId[t.from], b = byId[t.to];
    if (!a || !b) return;
    const lines = labelLines(kind, t.label, notation);
    let g;
    if (t.from === t.to) {
      const angle = live?.bend?.id === t.id ? live.bend.angle : (t.angle ?? -90);
      g = loopGeometry(P(a), stateRadius(a.name), angle);
    } else {
      const set = live?.bend?.id === t.id ? live.bend.bend : t.bend;
      let bend = set ?? (pairs.has(`${t.to}>${t.from}`) ? 26 : 0);
      g = edgeGeometry(P(a), stateRadius(a.name), P(b), stateRadius(b.name), bend);
      // Not bent by hand: curve around any state the arrow would run through.
      if (set == null) {
        const others = states.filter((o) => o.id !== a.id && o.id !== b.id);
        const blocked = (geo) => others.some((o) => {
          const c = P(o);
          const r = stateRadius(o.name) + 8;
          return geo.pts.some((q, i) => i > 0 && segDist(c, geo.pts[i - 1], q) < r);
        });
        for (let k = 0; k < 8 && blocked(g); k++) {
          bend += bend ? 22 : 40;
          g = edgeGeometry(P(a), stateRadius(a.name), P(b), stateRadius(b.name), bend);
        }
      }
    }
    edges.push({ t, g, lines, box: labelBox(g.apex, g.n, lines.length ? lines : ['?']) });
  });
  return { byId, P, edges };
}

export function sceneBounds(scene, states, start) {
  let minX = 0, minY = 0, maxX = W, maxY = MIN_H;
  states.forEach((s) => {
    const r = stateRadius(s.name);
    minX = Math.min(minX, s.x - r - (s.id === start ? 44 : 8));
    minY = Math.min(minY, s.y - r - 8);
    maxX = Math.max(maxX, s.x + r + PAD);
    maxY = Math.max(maxY, s.y + r + PAD);
  });
  scene.edges.forEach(({ g, box }) => {
    minX = Math.min(minX, box.left - 8, g.apex.x - 8);
    maxX = Math.max(maxX, box.left + box.w + 12, g.apex.x + 12);
    minY = Math.min(minY, box.top - 8, g.apex.y - 8);
    maxY = Math.max(maxY, box.top + box.h + 16, g.apex.y + 16);
  });
  return { x: Math.floor(minX), y: Math.floor(minY), w: Math.ceil(maxX - minX), h: Math.ceil(maxY - minY) };
}

// ─── Static SVG for exports ──────────────────────────────────────────────────

export const EXPORT_PALETTES = {
  dark: { bg: '#000000', state: '#f2f2f2', fill: '#0d0d0d', edge: '#b5b5b5', text: '#ffffff', muted: '#9a9a9a' },
  light: { bg: '#ffffff', state: '#222222', fill: '#ffffff', edge: '#555555', text: '#111111', muted: '#666666' },
};

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

/** The diagram as a standalone SVG string (null when it has no states). */
export function automatonSvg(data, { theme = 'dark' } = {}) {
  const kind = isTocKind(data?.kind) ? data.kind : 'dfa';
  const states = data?.states || [];
  if (!states.length) return null;
  const transitions = data.transitions || [];
  const C = EXPORT_PALETTES[theme] || EXPORT_PALETTES.dark;
  const scene = buildScene(kind, states, transitions, null, notationOf(data));
  const vb = sceneBounds(scene, states, data.start);
  const out = [];
  out.push(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="${vb.x} ${vb.y} ${vb.w} ${vb.h}" width="${vb.w}" height="${vb.h}" font-family="${FONT}">`);
  out.push(`<rect x="${vb.x}" y="${vb.y}" width="${vb.w}" height="${vb.h}" fill="${C.bg}"/>`);
  scene.edges.forEach(({ g, lines, box }) => {
    out.push(`<path d="${g.d}" fill="none" stroke="${C.edge}" stroke-width="1.5" stroke-linecap="round"/>`);
    out.push(`<polygon points="${arrowHead(g.tip, g.dir)}" fill="${C.edge}"/>`);
    if (lines.length) {
      const spans = lines.map((l, i) => `<tspan x="${f(box.x)}" y="${f(box.top + (i + 1) * LINE - 3.5)}">${esc(l)}</tspan>`).join('');
      out.push(`<text text-anchor="${box.anchor}" font-size="12" fill="${C.text}" stroke="${C.bg}" stroke-width="4" stroke-linejoin="round" paint-order="stroke">${spans}</text>`);
    }
  });
  const start = scene.byId[data.start];
  if (start) {
    const r = stateRadius(start.name);
    out.push(`<path d="M${f(start.x - r - 34)} ${f(start.y)}L${f(start.x - r - HEAD * 0.8)} ${f(start.y)}" stroke="${C.state}" stroke-width="1.6"/>`);
    out.push(`<polygon points="${arrowHead({ x: start.x - r, y: start.y }, { x: 1, y: 0 })}" fill="${C.state}"/>`);
  }
  states.forEach((s) => {
    const r = stateRadius(s.name);
    const reject = kind === 'tm' && s.reject;
    out.push(`<circle cx="${s.x}" cy="${s.y}" r="${r}" fill="${C.fill}" stroke="${reject ? '#ef4444' : C.state}" stroke-width="1.6"${reject ? ' stroke-dasharray="4 3"' : ''}/>`);
    if (s.accept) out.push(`<circle cx="${s.x}" cy="${s.y}" r="${r - 4}" fill="none" stroke="${C.state}" stroke-width="1.4"/>`);
    const long = Array.from(s.name).length > 9;
    out.push(`<text x="${s.x}" y="${s.y + 4}" text-anchor="middle" font-size="${long ? 10 : 12}" font-weight="600" fill="${C.text}">${esc(s.name)}</text>`);
  });
  out.push('</svg>');
  return out.join('');
}
