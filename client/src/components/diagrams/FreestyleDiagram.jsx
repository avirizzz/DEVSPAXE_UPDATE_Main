import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Pencil, Square, Circle, Type as TypeIcon, Eraser, ArrowUpRight, Minus, RotateCcw, RotateCw, Trash2, MousePointer2, LayoutTemplate, ZoomIn, ZoomOut, SlidersHorizontal } from 'lucide-react';
import { ArrowRightToLine, ArrowDownToLine, Scissors, Copy, ClipboardPaste, CopyPlus, BringToFront, SendToBack, Group, Ungroup, Palette, PaintBucket, Baseline, ALargeSmall, Image as ImageIcon, Download, BoxSelect, Pencil as EditIcon, Undo2, Redo2, Frame } from 'lucide-react';
import { useDiagram } from './context';
import { useContextMenu } from '../contextMenuUtils';
import { DIAGRAM_TEMPLATES, DIAGRAM_GROUPS } from './templates';
import { buildTemplate, avoidOverlap, naturalSpan, shapeSpan, TEMPLATE_TYPES } from './freestyleTemplates';
import { defaultParams, paramsToData, hasParams, syncParams, rebuildsOnSync } from './freestyleParams';
import FreestyleTemplateForm from './FreestyleTemplateForm';

// The canvas is deliberately always dark (a chalkboard) so the default
// light stroke colours read the same in both app themes.
const COLORS = ['#e8e6d9', '#ef4444', '#3b82f6', '#22c55e', '#f59e0b', '#a855f7', '#9ca3af'];
const COLOR_NAMES = ['Chalk', 'Red', 'Blue', 'Green', 'Amber', 'Purple', 'Grey'];
const BG = '#111113';
const TEXT_SIZES = [10, 12, 14, 18, 24, 32, 48];
const WIDTHS = [['Thin', 1], ['Medium', 2], ['Thick', 4], ['Heavy', 6]];
// Copied drawing pieces, shared by every freestyle canvas in the tab so you
// can copy from one diagram and paste into another.
let clipboard = null; // { strokes, shapes, labels, groups, bounds, pastes }
const DEFAULT_W = 720;
const DEFAULT_H = 400;
// Canvas presets: bigger canvases are drawn at the same on-screen width, so
// everything on them appears smaller — pick one that fits what you're drawing.
// Canvas sizing. "Fit to block" (the default for new drawings) makes the
// canvas exactly as big as the block, at 1:1 — resizing the block gives you
// more room rather than zooming. A fixed size can be anything up to
// MAX_CANVAS, shown fitted to the block or at a zoom level (it scrolls).
const MAX_CANVAS = 4000;
const MIN_CANVAS_W = 320;
const MIN_CANVAS_H = 200;
const EXTEND_BY = 240;
const ZOOMS = [['fit', 'Fit width'], [0.5, '50%'], [0.75, '75%'], [1, '100%'], [1.5, '150%'], [2, '200%']];
const CANVAS_SIZES = [
  ['720x400', 'Standard', 720, 400],
  ['720x560', 'Tall', 720, 560],
  ['1080x560', 'Wide', 1080, 560],
  ['1080x800', 'Large', 1080, 800],
  ['1440x900', 'Extra large', 1440, 900],
  ['1920x1200', 'Huge', 1920, 1200],
  ['2560x1600', 'Poster', 2560, 1600],
];
const TEMPLATE_SIZES = [['Small', 0.7], ['Medium', 1], ['Large', 1.5]];
const HANDLE_HIT = 11;
const MIN_SCALE = 0.1;
const MAX_SCALE = 10;
const clampScale = (v) => Math.max(MIN_SCALE, Math.min(MAX_SCALE, v));
const fontOf = (size) => `${size || 14}px Recursive, ui-sans-serif, system-ui, sans-serif`;

const bbox = (s) => ({
  x1: Math.min(s.x, s.x + s.w), y1: Math.min(s.y, s.y + s.h),
  x2: Math.max(s.x, s.x + s.w), y2: Math.max(s.y, s.y + s.h),
});

// Distance from p to the segment a-b.
const segDist = (p, a, b) => {
  const dx = b.x - a.x, dy = b.y - a.y;
  const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / (dx * dx + dy * dy || 1)));
  return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy));
};

const isLinear = (s) => s.type === 'arrow' || s.type === 'line';

// `solid`: anywhere inside counts (Select). Otherwise only the outline of an
// unfilled rectangle/ellipse counts (Eraser), so wiping across a drawing
// doesn't delete a big bracket just because the pointer is inside it.
const hitsShape = (s, p, { tol = 8, solid = true } = {}) => {
  if (isLinear(s)) return segDist(p, { x: s.x, y: s.y }, { x: s.x + s.w, y: s.y + s.h }) < tol;
  const b = bbox(s);
  const inside = solid || s.fill;
  if (s.type === 'circle') {
    const rx = (b.x2 - b.x1) / 2 || 1, ry = (b.y2 - b.y1) / 2 || 1;
    const nx = (p.x - (b.x1 + rx)) / rx, ny = (p.y - (b.y1 + ry)) / ry;
    const d = Math.hypot(nx, ny);
    return (inside && d < 1) || Math.abs(d - 1) * Math.min(rx, ry) < tol;
  }
  const within = p.x > b.x1 - tol && p.x < b.x2 + tol && p.y > b.y1 - tol && p.y < b.y2 + tol;
  if (!within) return false;
  if (inside) return true;
  return !(p.x > b.x1 + tol && p.x < b.x2 - tol && p.y > b.y1 + tol && p.y < b.y2 - tol);
};

const area = (s) => (isLinear(s) ? 0 : Math.abs(s.w * s.h));

const strokeHit = (s, p) => s.points?.some((q, i) => i > 0 && segDist(p, s.points[i - 1], q) < 10);

function drawShape(ctx, s, selected) {
  const color = selected ? '#facc15' : s.color || COLORS[0];
  ctx.strokeStyle = color;
  ctx.lineWidth = (s.width || 2) + (selected ? 1 : 0);
  ctx.lineCap = 'round';
  if (s.fill && (s.type === 'rect' || s.type === 'circle')) {
    ctx.save();
    ctx.globalAlpha = s.fillAlpha ?? 0.22;
    ctx.fillStyle = selected ? '#facc15' : s.fill;
    if (s.type === 'rect') ctx.fillRect(s.x, s.y, s.w, s.h);
    else { ctx.beginPath(); ctx.ellipse(s.x + s.w / 2, s.y + s.h / 2, Math.abs(s.w) / 2, Math.abs(s.h) / 2, 0, 0, Math.PI * 2); ctx.fill(); }
    ctx.restore();
  }
  if (s.type === 'rect') ctx.strokeRect(s.x, s.y, s.w, s.h);
  else if (s.type === 'circle') {
    ctx.beginPath();
    ctx.ellipse(s.x + s.w / 2, s.y + s.h / 2, Math.abs(s.w) / 2, Math.abs(s.h) / 2, 0, 0, Math.PI * 2);
    ctx.stroke();
  } else if (isLinear(s)) {
    const ex = s.x + s.w, ey = s.y + s.h;
    ctx.beginPath();
    ctx.moveTo(s.x, s.y);
    ctx.lineTo(ex, ey);
    if (s.type === 'arrow') {
      const a = Math.atan2(s.h, s.w);
      ctx.moveTo(ex, ey);
      ctx.lineTo(ex - 12 * Math.cos(a - Math.PI / 6), ey - 12 * Math.sin(a - Math.PI / 6));
      ctx.moveTo(ex, ey);
      ctx.lineTo(ex - 12 * Math.cos(a + Math.PI / 6), ey - 12 * Math.sin(a + Math.PI / 6));
    }
    ctx.stroke();
  }
}

const isBlank = (t) => !String(t.text ?? '').trim();

function drawLabel(ctx, t, selected) {
  ctx.font = fontOf(t.size);
  ctx.fillStyle = selected ? '#facc15' : t.color || COLORS[0];
  ctx.textAlign = t.align === 'center' || t.align === 'right' ? t.align : 'left';
  ctx.textBaseline = t.align === 'center' || t.align === 'right' ? 'middle' : 'alphabetic';
  if (isBlank(t)) {
    // an empty cell/node waiting for a value: a faint dot so there's something to aim at
    ctx.save();
    ctx.globalAlpha = 0.35;
    ctx.fillText('·', t.x, t.y);
    ctx.restore();
    return;
  }
  ctx.fillText(t.text, t.x, t.y);
}

// Bounding box of a label as drawn (needs a context to measure the text).
function labelBox(ctx, t) {
  ctx.font = fontOf(t.size);
  const size = t.size || 14;
  const w = Math.max(ctx.measureText(t.text).width, size);  // empty ones still need a target to click
  if (t.align === 'center') return { x1: t.x - w / 2, x2: t.x + w / 2, y1: t.y - size * 0.65, y2: t.y + size * 0.65 };
  if (t.align === 'right') return { x1: t.x - w, x2: t.x, y1: t.y - size * 0.65, y2: t.y + size * 0.65 };
  return { x1: t.x, x2: t.x + w, y1: t.y - size, y2: t.y + 4 };
}

const keyOf = (k, i) => `${k}:${i}`;
const KINDS = ['strokes', 'shapes', 'labels'];
const meets = (a, b) => a.x1 <= b.x2 && a.x2 >= b.x1 && a.y1 <= b.y2 && a.y2 >= b.y1;
const strokeBox = (s) => ({
  x1: Math.min(...s.points.map((q) => q.x)), y1: Math.min(...s.points.map((q) => q.y)),
  x2: Math.max(...s.points.map((q) => q.x)), y2: Math.max(...s.points.map((q) => q.y)),
});
const newGroupId = () => `g${Date.now().toString(36)}${Math.floor(Math.random() * 1e6).toString(36)}`;

function drawStroke(ctx, s, color) {
  ctx.strokeStyle = color;
  ctx.lineWidth = s.width || 2;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.beginPath();
  ctx.moveTo(s.points[0].x, s.points[0].y);
  s.points.slice(1).forEach((p) => ctx.lineTo(p.x, p.y));
  ctx.stroke();
}

// Swap a template's pieces for freshly built ones in the same array slots, so
// every other index (and the open text editor's Tab order) stays put.
function placeInto(arr, gid, items) {
  const idx = arr.flatMap((q, i) => (q.g === gid ? [i] : []));
  if (idx.length !== items.length) return [...arr.filter((q) => q.g !== gid), ...items];
  const out = arr.slice();
  idx.forEach((i, k) => { out[i] = items[k]; });
  return out;
}
const HISTORY_LIMIT = 80;

// Scale one item about an anchor point. Labels grow their font with the
// overall scale `sf`; line widths stay as drawn.
function scaleItem(kind, item, { ax, ay, sx, sy, sf }) {
  const X = (v) => ax + (v - ax) * sx;
  const Y = (v) => ay + (v - ay) * sy;
  if (kind === 'strokes') return { ...item, points: item.points.map((q) => ({ x: X(q.x), y: Y(q.y) })) };
  if (kind === 'labels') return { ...item, x: X(item.x), y: Y(item.y), size: Math.max(6, Math.round((item.size || 14) * sf * 10) / 10) };
  return { ...item, x: X(item.x), y: Y(item.y), w: item.w * sx, h: item.h * sy };
}

const CORNERS = [['nw', 'x1', 'y1', 'x2', 'y2'], ['ne', 'x2', 'y1', 'x1', 'y2'], ['sw', 'x1', 'y2', 'x2', 'y1'], ['se', 'x2', 'y2', 'x1', 'y1']];

export function FreestyleDiagram({ data, updateData: saveData }) {
  const { readOnly, blockHeight, setBlockHeight } = useDiagram();
  const canvasRef = useRef(null);
  const [tool, setTool] = useState('pen');
  const [color, setColor] = useState(COLORS[0]);
  const [lineWidth, setLineWidth] = useState(2);
  const [selection, setSelection] = useState([]); // [{ k, i }]
  const [templatesOpen, setTemplatesOpen] = useState(false);
  const [tplSize, setTplSize] = useState(1);
  // The open template form: { type, params, gid?, error } — gid when editing one already drawn.
  const [form, setForm] = useState(null);
  // Inline text editor: { i, value, cx, cy, size, w, scale } for an existing label, or { create: {x, y}, ... } for a new one
  const [editing, setEditing] = useState(null);
  const editRef = useRef(null);
  // ── canvas size ──
  const rootRef = useRef(null);
  const toolbarRef = useRef(null);
  const hintRef = useRef(null);
  const [room, setRoom] = useState({ w: 0, chrome: 0 }); // block width available; height taken by toolbar + hint
  useEffect(() => {
    const root = rootRef.current;
    if (!root || typeof ResizeObserver === 'undefined') return undefined;
    const measure = () => setRoom((r) => {
      const next = {
        w: Math.floor(root.clientWidth),
        chrome: (toolbarRef.current?.offsetHeight || 0) + (hintRef.current?.offsetHeight || 0) + 24,
      };
      return next.w === r.w && next.chrome === r.chrome ? r : next;
    });
    const ro = new ResizeObserver(measure);
    ro.observe(root);
    if (toolbarRef.current) ro.observe(toolbarRef.current);
    measure();
    return () => ro.disconnect();
  }, [readOnly]);
  const fit = data.fit ?? !data.cw; // drawings that never picked a size follow the block
  const zoom = data.zoom ?? 'fit';
  // Never smaller than what's drawn, so shrinking the block can't cut a drawing off.
  const extent = useMemo(() => {
    let x2 = 0, y2 = 0;
    (data.shapes || []).forEach((q) => { x2 = Math.max(x2, q.x, q.x + q.w); y2 = Math.max(y2, q.y, q.y + q.h); });
    (data.strokes || []).forEach((q) => (q.points || []).forEach((pt) => { x2 = Math.max(x2, pt.x); y2 = Math.max(y2, pt.y); }));
    (data.labels || []).forEach((q) => { x2 = Math.max(x2, q.x + String(q.text || '').length * (q.size || 14) * 0.6); y2 = Math.max(y2, q.y + (q.size || 14)); });
    return { x2: Math.ceil(x2 + 16), y2: Math.ceil(y2 + 16) };
  }, [data.shapes, data.strokes, data.labels]);
  const stageH = blockHeight ? blockHeight - 40 - room.chrome : null; // 40 = the stage's padding
  const W = fit ? Math.min(MAX_CANVAS, Math.max(MIN_CANVAS_W, room.w || data.cw || DEFAULT_W, extent.x2)) : (data.cw || DEFAULT_W);
  const H = fit ? Math.min(MAX_CANVAS, Math.max(MIN_CANVAS_H, stageH ?? (data.ch || DEFAULT_H), extent.y2)) : (data.ch || DEFAULT_H);
  // On-screen size: 1:1 when fitted to the block; a fixed size is fitted to the width or zoomed (and scrolls).
  const dispW = fit ? W : zoom === 'fit' ? Math.min(W, room.w || W) : W * zoom;
  const dispH = (H * dispW) / W;
  const [customOpen, setCustomOpen] = useState(false);
  const [custom, setCustom] = useState({ w: '', h: '' });
  // In-progress drawing/dragging lives here, not in saved data — committed
  // once on pointer up instead of writing (and autosaving) on every move.
  const live = useRef(null);
  const [, repaint] = useState(0);

  // Undo/redo history: a snapshot of the drawing before every change —
  // drawing, moving, resizing, editing text, deleting, clearing, resizing the
  // canvas — so Undo puts back exactly what was there.
  const history = useRef({ past: [], future: [] });
  const [, setHistoryTick] = useState(0);
  const snapshot = () => ({ strokes: data.strokes || [], shapes: data.shapes || [], labels: data.labels || [], groups: data.groups || {}, cw: data.cw, ch: data.ch, fit: data.fit, zoom: data.zoom });
  const updateData = (patch) => {
    const h = history.current;
    h.past.push(snapshot());
    if (h.past.length > HISTORY_LIMIT) h.past.shift();
    h.future = [];
    setHistoryTick((n) => n + 1);
    saveData(patch);
  };
  const travel = (from, to) => {
    const h = history.current;
    const snap = h[from].pop();
    if (!snap) return;
    h[to].push(snapshot());
    setSelection([]);
    setHistoryTick((n) => n + 1);
    saveData(snap);
  };
  const undo = () => travel('past', 'future');
  const redo = () => travel('future', 'past');

  const strokes = useMemo(() => data.strokes || [], [data.strokes]);
  const shapes = useMemo(() => data.shapes || [], [data.shapes]);
  const labels = useMemo(() => data.labels || [], [data.labels]);
  const groups = useMemo(() => data.groups || {}, [data.groups]);
  const selSet = useMemo(() => new Set(selection.map((s) => keyOf(s.k, s.i))), [selection]);
  const isEmpty = !strokes.length && !shapes.length && !labels.length;
  // The stamped template the selection belongs to, if it's exactly one.
  const selectedGroup = useMemo(() => {
    const gids = new Set(selection.map(({ k, i }) => (k === 'shapes' ? shapes[i]?.g : k === 'labels' ? labels[i]?.g : null)));
    if (gids.size !== 1) return null;
    const [gid] = gids;
    return gid && groups[gid] && hasParams(groups[gid].type) ? { gid, ...groups[gid] } : null;
  }, [selection, shapes, labels, groups]);

  // Bounding box of the current selection (as drawn via `shown`).
  const boundsOf = useCallback((ctx, sel, shown = (k, i, item) => item) => {
    let x1 = Infinity, y1 = Infinity, x2 = -Infinity, y2 = -Infinity;
    const add = (ax, ay) => { x1 = Math.min(x1, ax); y1 = Math.min(y1, ay); x2 = Math.max(x2, ax); y2 = Math.max(y2, ay); };
    sel.forEach(({ k, i }) => {
      const src = { strokes, shapes, labels }[k][i];
      if (!src) return;
      const it = shown(k, i, src);
      if (k === 'strokes') it.points.forEach((q) => add(q.x, q.y));
      else if (k === 'shapes') { const b = bbox(it); add(b.x1, b.y1); add(b.x2, b.y2); }
      else { const b = labelBox(ctx, it); add(b.x1, b.y1); add(b.x2, b.y2); }
    });
    return x1 === Infinity ? null : { x1, y1, x2, y2 };
  }, [strokes, shapes, labels]);

  const redraw = useCallback(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    const dpr = window.devicePixelRatio || 1;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, W, H);
    const l = live.current;
    const erased = l?.kind === 'erase' ? l.erased : null;
    const gone = (k, i) => erased?.has(keyOf(k, i));
    // What an item looks like right now, mid-move or mid-resize.
    const shown = (k, i, item) => {
      if (l?.kind === 'move' && l.keys.has(keyOf(k, i))) {
        if (k === 'strokes') return { ...item, points: item.points.map((q) => ({ x: q.x + l.dx, y: q.y + l.dy })) };
        return { ...item, x: item.x + l.dx, y: item.y + l.dy };
      }
      if (l?.kind === 'scale' && l.keys.has(keyOf(k, i))) return scaleItem(k, item, l);
      return item;
    };

    strokes.forEach((s0, i) => {
      if (!s0.points || s0.points.length < 2 || gone('strokes', i)) return;
      const s = shown('strokes', i, s0);
      drawStroke(ctx, s, selSet.has(keyOf('strokes', i)) ? '#facc15' : s.color || COLORS[0]);
    });
    shapes.forEach((s, i) => {
      if (gone('shapes', i)) return;
      drawShape(ctx, shown('shapes', i, s), selSet.has(keyOf('shapes', i)));
    });
    labels.forEach((t, i) => {
      if (gone('labels', i)) return;
      drawLabel(ctx, shown('labels', i, t), selSet.has(keyOf('labels', i)));
    });

    // Selection frame with corner handles (not while moving or erasing).
    if (selection.length && !readOnly && (!l || l.kind === 'scale')) {
      const b = boundsOf(ctx, selection, shown);
      if (b) {
        ctx.save();
        ctx.strokeStyle = '#facc15';
        ctx.lineWidth = 1;
        ctx.setLineDash([4, 4]);
        ctx.strokeRect(b.x1, b.y1, b.x2 - b.x1, b.y2 - b.y1);
        ctx.setLineDash([]);
        ctx.fillStyle = '#111113';
        CORNERS.forEach(([, hx, hy]) => { ctx.fillRect(b[hx] - 4, b[hy] - 4, 8, 8); ctx.strokeRect(b[hx] - 4, b[hy] - 4, 8, 8); });
        ctx.restore();
      }
    }

    if (l?.kind === 'marquee') {
      ctx.save();
      ctx.fillStyle = 'rgba(250, 204, 21, 0.08)';
      ctx.strokeStyle = '#facc15';
      ctx.lineWidth = 1;
      ctx.setLineDash([4, 3]);
      ctx.fillRect(Math.min(l.x0, l.x), Math.min(l.y0, l.y), Math.abs(l.x - l.x0), Math.abs(l.y - l.y0));
      ctx.strokeRect(Math.min(l.x0, l.x), Math.min(l.y0, l.y), Math.abs(l.x - l.x0), Math.abs(l.y - l.y0));
      ctx.restore();
    }

    if (l?.kind === 'pen' && l.points.length > 1) {
      ctx.strokeStyle = color;
      ctx.lineWidth = lineWidth;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.beginPath();
      ctx.moveTo(l.points[0].x, l.points[0].y);
      l.points.slice(1).forEach((p) => ctx.lineTo(p.x, p.y));
      ctx.stroke();
    } else if (l?.kind === 'shape') {
      ctx.setLineDash([5, 5]);
      drawShape(ctx, { type: tool, x: l.x0, y: l.y0, w: l.x - l.x0, h: l.y - l.y0, color, width: lineWidth }, false);
      ctx.setLineDash([]);
    }
  }, [strokes, shapes, labels, selSet, selection, readOnly, color, lineWidth, tool, W, H, boundsOf]);

  // Crisp on high-DPI screens: back the canvas with devicePixelRatio pixels
  // while keeping all drawing in the canvas's logical W×H space.
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const dpr = window.devicePixelRatio || 1;
    canvas.width = W * dpr;
    canvas.height = H * dpr;
    redraw();
  }, [redraw, W, H]);

  const pointFrom = (e) => {
    const rect = canvasRef.current.getBoundingClientRect();
    return { x: ((e.clientX - rect.left) * W) / rect.width, y: ((e.clientY - rect.top) * H) / rect.height };
  };

  const inLabel = (ctx, t, p) => {
    const b = labelBox(ctx, t);
    return p.x > b.x1 - 4 && p.x < b.x2 + 4 && p.y > b.y1 - 4 && p.y < b.y2 + 4;
  };

  // Everything under the pointer: labels first, then shapes (smallest first,
  // so a cell beats the bracket drawn around it), then strokes.
  const hitAt = (p) => {
    const ctx = canvasRef.current.getContext('2d');
    for (let i = labels.length - 1; i >= 0; i--) if (inLabel(ctx, labels[i], p)) return { k: 'labels', i };
    let best = null;
    shapes.forEach((s, i) => {
      if (!hitsShape(s, p, { solid: true })) return;
      if (!best || area(s) <= best.area) best = { i, area: area(s) };
    });
    if (best) return { k: 'shapes', i: best.i };
    for (let i = strokes.length - 1; i >= 0; i--) if (strokeHit(strokes[i], p)) return { k: 'strokes', i };
    return null;
  };

  // A hit on a template piece selects the whole drawing it belongs to.
  const expandGroup = (hit) => {
    const g = { strokes, shapes, labels }[hit.k][hit.i]?.g;
    if (!g) return [{ k: hit.k, i: hit.i }];
    return [
      ...strokes.flatMap((s, i) => (s.g === g ? [{ k: 'strokes', i }] : [])),
      ...shapes.flatMap((s, i) => (s.g === g ? [{ k: 'shapes', i }] : [])),
      ...labels.flatMap((t, i) => (t.g === g ? [{ k: 'labels', i }] : [])),
    ];
  };

  // Everything touched by a dragged selection box (whole drawings, not parts of them).
  const itemsInRect = (r) => {
    const box = { x1: Math.min(r.x0, r.x), y1: Math.min(r.y0, r.y), x2: Math.max(r.x0, r.x), y2: Math.max(r.y0, r.y) };
    const ctx = canvasRef.current.getContext('2d');
    const hits = [
      ...strokes.flatMap((s, i) => (s.points?.length && meets(strokeBox(s), box) ? [{ k: 'strokes', i }] : [])),
      ...shapes.flatMap((s, i) => (meets(bbox(s), box) ? [{ k: 'shapes', i }] : [])),
      ...labels.flatMap((t, i) => (meets(labelBox(ctx, t), box) ? [{ k: 'labels', i }] : [])),
    ];
    return uniqueSel(hits.flatMap(expandGroup));
  };
  const uniqueSel = (list) => {
    const seen = new Set();
    return list.filter(({ k, i }) => { const key = keyOf(k, i); if (seen.has(key)) return false; seen.add(key); return true; });
  };

  // The resize handle under the pointer, if any, with the opposite corner as anchor.
  const handleAt = (p) => {
    if (!selection.length) return null;
    const b = boundsOf(canvasRef.current.getContext('2d'), selection);
    if (!b) return null;
    for (const [id, hx, hy, ox, oy] of CORNERS) {
      if (Math.hypot(p.x - b[hx], p.y - b[hy]) < HANDLE_HIT) return { id, hx: b[hx], hy: b[hy], ax: b[ox], ay: b[oy] };
    }
    return null;
  };

  const eraseAt = (p) => {
    const erased = live.current.erased;
    const ctx = canvasRef.current.getContext('2d');
    strokes.forEach((s, i) => { if (strokeHit(s, p)) erased.add(keyOf('strokes', i)); });
    shapes.forEach((s, i) => { if (hitsShape(s, p, { solid: false })) erased.add(keyOf('shapes', i)); });
    labels.forEach((t, i) => { if (inLabel(ctx, t, p)) erased.add(keyOf('labels', i)); });
  };

  const onDown = (e) => {
    if (readOnly || e.button > 0) return;
    const p = pointFrom(e);
    e.currentTarget.setPointerCapture?.(e.pointerId);
    setTemplatesOpen(false);
    setForm(null);

    if (tool === 'select') {
      const grab = handleAt(p);
      if (grab) {
        const items = new Set(selection.map((q) => keyOf(q.k, q.i)));
        live.current = { kind: 'scale', keys: items, ax: grab.ax, ay: grab.ay, hx: grab.hx, hy: grab.hy, sx: 1, sy: 1, sf: 1, uniform: selection.length > 1 || e.shiftKey };
        return;
      }
      const hit = hitAt(p);
      const additive = e.shiftKey || e.metaKey || e.ctrlKey;
      const startMove = (sel, extra = {}) => {
        live.current = { kind: 'move', keys: new Set(sel.map((q) => keyOf(q.k, q.i))), sx: p.x, sy: p.y, dx: 0, dy: 0, ...extra };
      };
      // Inside the selection's frame — even on empty space between the
      // pieces — grabs the whole selection, like any drawing app.
      if (!hit && selection.length) {
        const b = boundsOf(canvasRef.current.getContext('2d'), selection);
        if (b && p.x >= b.x1 - 6 && p.x <= b.x2 + 6 && p.y >= b.y1 - 6 && p.y <= b.y2 + 6) { startMove(selection); return; }
      }
      // Empty space: drag out a selection box (Shift/Cmd adds to what's selected).
      if (!hit) {
        if (!additive) setSelection([]);
        live.current = { kind: 'marquee', x0: p.x, y0: p.y, x: p.x, y: p.y, additive, base: additive ? selection : [] };
        return;
      }
      const items = expandGroup(hit);
      const already = selSet.has(keyOf(hit.k, hit.i));
      if (additive) {
        // Shift/Cmd held: a click toggles the drawing in or out of the
        // selection, but dragging still moves everything selected.
        if (already) { startMove(selection, { toggleOff: items }); return; }
        const next = uniqueSel([...selection, ...items]);
        setSelection(next);
        startMove(next);
        return;
      }
      // Dragging something already selected moves the whole selection.
      if (already) { startMove(selection); return; }
      setSelection(items);
      startMove(items);
      return;
    }
    if (tool === 'text') {
      // one tick later: the browser focuses the canvas right after pointerdown, which would otherwise steal focus back from the editor
      setTimeout(() => openEditor({ create: { x: p.x, y: p.y, color }, value: '', cx: p.x, cy: p.y, size: 14, w: 60, align: 'left' }), 0);
      return;
    }
    if (tool === 'eraser') {
      live.current = { kind: 'erase', erased: new Set() };
      eraseAt(p);
      redraw();
      return;
    }
    live.current = tool === 'pen' ? { kind: 'pen', points: [p] } : { kind: 'shape', x0: p.x, y0: p.y, x: p.x, y: p.y };
    repaint((n) => n + 1);
  };

  const onMove = (e) => {
    const l = live.current;
    if (!l) {
      // hover feedback for the resize handles
      if (!readOnly && tool === 'select' && selection.length) {
        const q = pointFrom(e);
        const h = handleAt(q);
        const b = !h && boundsOf(canvasRef.current.getContext('2d'), selection);
        const inside = b && q.x >= b.x1 - 6 && q.x <= b.x2 + 6 && q.y >= b.y1 - 6 && q.y <= b.y2 + 6;
        canvasRef.current.style.cursor = h ? (h.id === 'nw' || h.id === 'se' ? 'nwse-resize' : 'nesw-resize') : inside ? 'move' : 'default';
      }
      return;
    }
    const p = pointFrom(e);
    if (l.kind === 'pen') l.points.push(p);
    else if (l.kind === 'shape') { l.x = p.x; l.y = p.y; }
    else if (l.kind === 'move') { l.dx = p.x - l.sx; l.dy = p.y - l.sy; }
    else if (l.kind === 'marquee') {
      l.x = p.x; l.y = p.y;
      setSelection(uniqueSel([...l.base, ...itemsInRect(l)]));
    }
    else if (l.kind === 'erase') eraseAt(p);
    else if (l.kind === 'scale') {
      const fx = Math.abs(l.hx - l.ax) < 1 ? 1 : (p.x - l.ax) / (l.hx - l.ax);
      const fy = Math.abs(l.hy - l.ay) < 1 ? 1 : (p.y - l.ay) / (l.hy - l.ay);
      if (l.uniform) { l.sx = l.sy = l.sf = clampScale((fx + fy) / 2); }
      else { l.sx = clampScale(fx); l.sy = clampScale(fy); l.sf = Math.sqrt(l.sx * l.sy); }
    }
    redraw();
  };

  const moveItems = (keys, dx, dy) => {
    updateData({
      strokes: strokes.map((s, i) => (keys.has(keyOf('strokes', i)) ? { ...s, points: s.points.map((q) => ({ x: q.x + dx, y: q.y + dy })) } : s)),
      shapes: shapes.map((s, i) => (keys.has(keyOf('shapes', i)) ? { ...s, x: s.x + dx, y: s.y + dy } : s)),
      labels: labels.map((t, i) => (keys.has(keyOf('labels', i)) ? { ...t, x: t.x + dx, y: t.y + dy } : t)),
    });
  };

  const scaleItems = (keys, f) => {
    updateData({
      strokes: strokes.map((q, i) => (keys.has(keyOf('strokes', i)) ? scaleItem('strokes', q, f) : q)),
      shapes: shapes.map((q, i) => (keys.has(keyOf('shapes', i)) ? scaleItem('shapes', q, f) : q)),
      labels: labels.map((q, i) => (keys.has(keyOf('labels', i)) ? scaleItem('labels', q, f) : q)),
    });
  };

  // Bigger / smaller about the selection's centre (buttons, +/- keys, menu).
  const scaleSel = (sel, factor) => {
    if (!sel.length) return;
    const b = boundsOf(canvasRef.current.getContext('2d'), sel);
    if (!b) return;
    const sc = clampScale(factor);
    scaleItems(new Set(sel.map((q) => keyOf(q.k, q.i))), { ax: (b.x1 + b.x2) / 2, ay: (b.y1 + b.y2) / 2, sx: sc, sy: sc, sf: sc });
  };
  const resizeBy = (factor) => scaleSel(selection, factor);

  const removeKeys = (keys) => {
    updateData({
      strokes: strokes.filter((_, i) => !keys.has(keyOf('strokes', i))),
      shapes: shapes.filter((_, i) => !keys.has(keyOf('shapes', i))),
      labels: labels.filter((_, i) => !keys.has(keyOf('labels', i))),
    });
    setSelection([]);
  };

  // ── selection actions (menus + shortcuts). Each takes the selection it
  // acts on explicitly: a right-click selects and acts in the same moment.
  const keysOf = (sel) => new Set(sel.map((q) => keyOf(q.k, q.i)));
  const pick = (sel) => {
    const keys = keysOf(sel);
    const out = {};
    KINDS.forEach((k) => { out[k] = ({ strokes, shapes, labels })[k].filter((_, i) => keys.has(keyOf(k, i))); });
    return out;
  };

  const copyItems = (sel) => {
    if (!sel.length || !canvasRef.current) return;
    const items = pick(sel);
    const gids = new Set(KINDS.flatMap((k) => items[k].map((q) => q.g)).filter(Boolean));
    clipboard = {
      ...JSON.parse(JSON.stringify(items)),
      groups: Object.fromEntries([...gids].filter((g) => groups[g]).map((g) => [g, groups[g]])),
      bounds: boundsOf(canvasRef.current.getContext('2d'), sel),
      pastes: 0,
    };
  };

  // Add copies of `src` (clipboard-shaped), centred on `at` or nudged from the
  // originals, each copied drawing with a group of its own; selects them.
  const insertCopies = (src, at) => {
    if (!src) return;
    const b = src.bounds || { x1: 0, y1: 0, x2: 0, y2: 0 };
    const step = 16 * (src.pastes + 1);
    const dx = at ? at.x - (b.x1 + b.x2) / 2 : step;
    const dy = at ? at.y - (b.y1 + b.y2) / 2 : step;
    const remap = new Map();
    const gid = (g) => { if (!g) return g; if (!remap.has(g)) remap.set(g, newGroupId()); return remap.get(g); };
    const t = Date.now();
    const moved = {
      strokes: src.strokes.map((q) => ({ ...q, g: gid(q.g), t, points: q.points.map((pt) => ({ x: pt.x + dx, y: pt.y + dy })) })),
      shapes: src.shapes.map((q) => ({ ...q, g: gid(q.g), t, x: q.x + dx, y: q.y + dy })),
      labels: src.labels.map((q) => ({ ...q, g: gid(q.g), t, x: q.x + dx, y: q.y + dy })),
    };
    const nextGroups = { ...groups };
    remap.forEach((to, from) => { if (src.groups?.[from]) nextGroups[to] = src.groups[from]; });
    updateData({
      strokes: [...strokes, ...moved.strokes],
      shapes: [...shapes, ...moved.shapes],
      labels: [...labels, ...moved.labels],
      groups: nextGroups,
    });
    setSelection(KINDS.flatMap((k) => moved[k].map((_, j) => ({ k, i: ({ strokes, shapes, labels })[k].length + j }))));
    setTool('select');
  };

  const paste = (at) => {
    if (!clipboard) return;
    insertCopies(clipboard, at);
    if (!at) clipboard.pastes += 1;
  };
  const duplicate = (sel) => {
    if (!sel.length) return;
    const saved = clipboard;
    copyItems(sel);
    insertCopies(clipboard);
    clipboard = saved;
  };
  const cut = (sel) => { copyItems(sel); removeKeys(keysOf(sel)); };

  // Restyle the selected pieces: `fn(kind, item)` returns the changes for one item.
  const restyle = (sel, fn) => {
    const keys = keysOf(sel);
    const patch = {};
    KINDS.forEach((k) => {
      patch[k] = ({ strokes, shapes, labels })[k].map((q, i) => (keys.has(keyOf(k, i)) ? { ...q, ...fn(k, q) } : q));
    });
    updateData(patch);
  };
  const colorItems = (sel, c) => restyle(sel, (k, q) => (k === 'shapes' && q.fill ? { color: c, fill: c } : { color: c }));
  const fillItems = (sel, c) => restyle(sel, (k, q) => (k === 'shapes' && (q.type === 'rect' || q.type === 'circle') ? { fill: c || undefined, fillAlpha: c ? (q.fillAlpha ?? 0.35) : undefined } : {}));
  const widthItems = (sel, w) => restyle(sel, (k) => (k === 'labels' ? {} : { width: w }));
  const textSizeItems = (sel, size) => restyle(sel, (k) => (k === 'labels' ? { size } : {}));

  // Front/back within each kind (text always draws above shapes, shapes above pen strokes).
  const reorder = (sel, toFront) => {
    const keys = keysOf(sel);
    const patch = {};
    const nextSel = [];
    KINDS.forEach((k) => {
      const arr = ({ strokes, shapes, labels })[k];
      const chosen = arr.filter((_, i) => keys.has(keyOf(k, i)));
      const rest = arr.filter((_, i) => !keys.has(keyOf(k, i)));
      patch[k] = toFront ? [...rest, ...chosen] : [...chosen, ...rest];
      chosen.forEach((_, j) => nextSel.push({ k, i: toFront ? rest.length + j : j }));
    });
    updateData(patch);
    setSelection(nextSel);
  };

  // Group: the pieces move and select as one. Ungroup: back to loose pieces
  // (a template stops being editable through "Edit data" once ungrouped).
  const groupItems = (sel) => { const g = newGroupId(); restyle(sel, () => ({ g })); };
  const ungroupItems = (sel) => restyle(sel, () => ({ g: undefined }));
  const groupInfo = (sel) => {
    const items = pick(sel);
    const all = KINDS.flatMap((k) => items[k]);
    const gids = new Set(all.map((q) => q.g || null));
    return {
      canGroup: all.length > 1 && !(gids.size === 1 && !gids.has(null)),
      canUngroup: all.some((q) => q.g),
      kinds: items,
    };
  };

  // PNG of the drawing (or just the selection, cropped to it) on the chalkboard.
  const renderPng = (sel) => new Promise((resolve) => {
    const ctx0 = canvasRef.current.getContext('2d');
    const only = sel?.length ? keysOf(sel) : null;
    const b = only ? boundsOf(ctx0, sel) : { x1: 0, y1: 0, x2: W, y2: H };
    const pad = only ? 16 : 0;
    const scale = 2;
    const off = document.createElement('canvas');
    off.width = Math.ceil((b.x2 - b.x1 + pad * 2) * scale);
    off.height = Math.ceil((b.y2 - b.y1 + pad * 2) * scale);
    const ctx = off.getContext('2d');
    ctx.fillStyle = BG;
    ctx.fillRect(0, 0, off.width, off.height);
    ctx.setTransform(scale, 0, 0, scale, (pad - b.x1) * scale, (pad - b.y1) * scale);
    const keep = (k, i) => !only || only.has(keyOf(k, i));
    strokes.forEach((q, i) => { if (keep('strokes', i) && q.points?.length > 1) drawStroke(ctx, q, q.color || COLORS[0]); });
    shapes.forEach((q, i) => { if (keep('shapes', i)) drawShape(ctx, q, false); });
    labels.forEach((q, i) => { if (keep('labels', i) && !isBlank(q)) drawLabel(ctx, q, false); });
    off.toBlob(resolve, 'image/png');
  });
  const [notice, setNotice] = useState('');
  const flash = (msg) => { setNotice(msg); setTimeout(() => setNotice(''), 1800); };
  const copyImage = async (sel) => {
    try {
      const blob = await renderPng(sel);
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
      flash('Image copied');
    } catch {
      flash('Couldn’t copy the image — try Download instead');
    }
  };
  const downloadImage = async (sel) => {
    const blob = await renderPng(sel);
    if (!blob) return;
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'drawing.png';
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  };

  const allItems = () => KINDS.flatMap((k) => ({ strokes, shapes, labels })[k].map((_, i) => ({ k, i })));

  // Commit using the last position we actually saw — never a made-up
  // (0, 0), which is where shapes used to land when the pointer left the canvas.
  const onUp = () => {
    const l = live.current;
    live.current = null;
    if (!l) return;
    const t = Date.now();
    if (l.kind === 'pen' && l.points.length > 1) updateData({ strokes: [...strokes, { points: l.points, color, width: lineWidth, t }] });
    else if (l.kind === 'shape' && (Math.abs(l.x - l.x0) > 3 || Math.abs(l.y - l.y0) > 3)) {
      updateData({ shapes: [...shapes, { type: tool, x: l.x0, y: l.y0, w: l.x - l.x0, h: l.y - l.y0, color, width: lineWidth, t }] });
    } else if (l.kind === 'move' && (Math.abs(l.dx) > 0.5 || Math.abs(l.dy) > 0.5)) {
      moveItems(l.keys, l.dx, l.dy);
    } else if (l.kind === 'move' && l.toggleOff) {
      // a Shift/Cmd-click (no drag) on something selected takes it out
      const off = new Set(l.toggleOff.map((q) => keyOf(q.k, q.i)));
      setSelection(selection.filter((q) => !off.has(keyOf(q.k, q.i))));
      redraw();
    } else if (l.kind === 'marquee') {
      if (Math.abs(l.x - l.x0) < 3 && Math.abs(l.y - l.y0) < 3) setSelection(l.base);
      else setSelection(uniqueSel([...l.base, ...itemsInRect(l)]));
      redraw();
    } else if (l.kind === 'erase' && l.erased.size) {
      removeKeys(l.erased);
    } else if (l.kind === 'scale' && (Math.abs(l.sx - 1) > 0.005 || Math.abs(l.sy - 1) > 0.005)) {
      scaleItems(l.keys, l);
    } else redraw();
  };

  // ── inline text editing ──
  const slotsOf = (i) => {
    const g = labels[i]?.g;
    return g ? labels.flatMap((t, j) => (t.g === g && t.slot ? [j] : [])) : [i];
  };

  const openEditor = (info) => {
    const canvas = canvasRef.current;
    const next = { scale: canvas ? canvas.clientWidth / W : 1, ...info };
    editRef.current = next;
    setEditing(next);
  };

  const openLabel = (i, { selectText = true } = {}) => {
    const t = labels[i];
    if (!t || !canvasRef.current) return;
    const b = labelBox(canvasRef.current.getContext('2d'), t);
    openEditor({ i, value: isBlank(t) ? '' : t.text, cx: (b.x1 + b.x2) / 2, cy: (b.y1 + b.y2) / 2, size: t.size || 14, w: b.x2 - b.x1, align: t.align, selectText });
  };

  // Save the edit, then optionally hop to the next/previous value cell of the same drawing.
  const finishEdit = (step) => {
    const ed = editRef.current;
    if (!ed) return;
    editRef.current = null;
    setEditing(null);
    const text = ed.value;
    if (ed.create) {
      if (text.trim()) updateData({ labels: [...labels, { x: ed.create.x, y: ed.create.y, text, color: ed.create.color, t: Date.now() }] });
      return;
    }
    const old = labels[ed.i];
    if (!old) return;
    if (text !== (isBlank(old) ? '' : old.text)) {
      // a value cell may be emptied; a loose caption can't be (that deletes it)
      const nextLabels = !old.slot && !text.trim() ? labels.filter((_, j) => j !== ed.i) : labels.map((t, j) => (j === ed.i ? { ...t, text } : t));
      let nextGroups = groups;
      let finalLabels = nextLabels, nextShapes = null;
      const g = old.g;
      if (g && groups[g]) {
        const { type, params: oldParams } = groups[g];
        const slotLabels = nextLabels.filter((t) => t.g === g && t.slot);
        const params = syncParams(type, oldParams, slotLabels);
        if (params !== oldParams) {
          nextGroups = { ...groups, [g]: { ...groups[g], params } };
          // derived parts (bar heights, sums, the heap's second copy) follow the new values
          if (rebuildsOnSync(type)) {
            try {
              const built = rebuildGroup(g, type, oldParams, params);
              nextShapes = placeInto(shapes, g, built.shapes);
              finalLabels = placeInto(nextLabels, g, built.labels);
            } catch { /* keep the typed text as is */ }
          }
        }
      }
      updateData({ labels: finalLabels, ...(nextShapes ? { shapes: nextShapes } : {}), ...(nextGroups !== groups ? { groups: nextGroups } : {}) });
    }
    // Slot labels are never deleted, so indices are stable here: hop to the neighbouring value cell.
    if (step && old.slot) {
      const target = slotsOf(ed.i)[slotsOf(ed.i).indexOf(ed.i) + step];
      if (target !== undefined) openLabel(target);
    }
  };

  const cancelEdit = () => { editRef.current = null; setEditing(null); canvasRef.current?.focus(); };

  const onDoubleClick = (e) => {
    if (readOnly || tool !== 'select') return;
    const p = pointFrom(e);
    const hit = hitAt(p);
    if (!hit) return;
    if (hit.k === 'labels') { openLabel(hit.i); return; }
    if (hit.k === 'shapes') {
      // a double-click on a cell edits the value inside it
      const b = bbox(shapes[hit.i]);
      const ctx = canvasRef.current.getContext('2d');
      const inside = labels.flatMap((t, j) => {
        const lb = labelBox(ctx, t);
        const cx = (lb.x1 + lb.x2) / 2, cy = (lb.y1 + lb.y2) / 2;
        return t.slot && cx >= b.x1 && cx <= b.x2 && cy >= b.y1 && cy <= b.y2 ? [{ j, d: Math.hypot(cx - p.x, cy - p.y) }] : [];
      }).sort((a, c) => a.d - c.d);
      if (inside.length) openLabel(inside[0].j);
    }
  };

  const onKeyDown = (e) => {
    if (readOnly) return;
    const mod = e.metaKey || e.ctrlKey;
    const key = e.key.toLowerCase();
    const take = (fn) => { e.preventDefault(); e.stopPropagation(); fn(); };
    if (mod && key === 'z') { take(() => (e.shiftKey ? redo() : undo())); return; }
    if (mod && key === 'y') { take(redo); return; }
    if (mod && key === 'a') { take(() => { setTool('select'); setSelection(allItems()); }); return; }
    if (mod && key === 'v') { take(() => paste()); return; }
    if (!selection.length) return;
    if (mod && key === 'c') { take(() => copyItems(selection)); return; }
    if (mod && key === 'x') { take(() => cut(selection)); return; }
    if (mod && key === 'd') { take(() => duplicate(selection)); return; }
    if (e.key === 'Enter') {
      const lab = selection.find((q) => q.k === 'labels' && labels[q.i]?.slot) || selection.find((q) => q.k === 'labels');
      if (lab) take(() => openLabel(lab.i));
      return;
    }
    if (mod && key === 'g') { take(() => (e.shiftKey ? ungroupItems(selection) : groupInfo(selection).canGroup && groupItems(selection))); return; }
    if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); removeKeys(selSet); }
    else if (e.key === 'Escape') setSelection([]);
    else if (e.key === '+' || e.key === '=') { e.preventDefault(); resizeBy(1.15); }
    else if (e.key === '-' || e.key === '_') { e.preventDefault(); resizeBy(1 / 1.15); }
    else if (e.key.startsWith('Arrow')) {
      e.preventDefault();
      const step = e.shiftKey ? 12 : 4;
      moveItems(selSet, e.key === 'ArrowLeft' ? -step : e.key === 'ArrowRight' ? step : 0, e.key === 'ArrowUp' ? -step : e.key === 'ArrowDown' ? step : 0);
    }
  };

  const openForm = (type) => setForm({ type, params: defaultParams(type), error: '' });
  const editSelected = () => {
    if (!selectedGroup) return;
    setTemplatesOpen(true);
    setForm({ type: selectedGroup.type, params: selectedGroup.params, gid: selectedGroup.gid, error: '' });
  };
  const closeForm = () => { setForm(null); setTemplatesOpen(false); };
  const editGroup = (gid) => {
    if (!groups[gid] || !hasParams(groups[gid].type)) return;
    setTemplatesOpen(true);
    setForm({ type: groups[gid].type, params: groups[gid].params, gid, error: '' });
  };

  // ── canvas size actions ──
  const fitToBlock = () => updateData({ fit: true, ch: data.ch || H });
  const fixedSize = (w, h) => updateData({ fit: false, cw: w, ch: h });
  const openCustom = () => { setCustom({ w: String(W), h: String(H) }); setCustomOpen(true); };
  const customError = (() => {
    const w = Number(custom.w), h = Number(custom.h);
    if (!customOpen) return '';
    if (!Number.isInteger(w) || !Number.isInteger(h)) return 'Whole numbers, please.';
    if (w < MIN_CANVAS_W || w > MAX_CANVAS || h < MIN_CANVAS_H || h > MAX_CANVAS) return `Width ${MIN_CANVAS_W}–${MAX_CANVAS}, height ${MIN_CANVAS_H}–${MAX_CANVAS}.`;
    return '';
  })();
  const applyCustom = () => { if (customError) return; fixedSize(Number(custom.w), Number(custom.h)); setCustomOpen(false); };
  // More room on the right: a fitted canvas becomes a fixed one that scrolls, at the same 1:1 scale.
  const addSpaceRight = () => updateData(fit
    ? { fit: false, cw: Math.min(MAX_CANVAS, W + EXTEND_BY), ch: H, zoom: 1 }
    : { cw: Math.min(MAX_CANVAS, W + EXTEND_BY) });
  // More room below: a fitted canvas in a block with a set height grows the block itself.
  const addSpaceBelow = () => {
    if (fit && blockHeight && setBlockHeight) setBlockHeight(Math.min(4000, blockHeight + EXTEND_BY));
    else updateData({ ch: Math.min(MAX_CANVAS, H + EXTEND_BY) });
  };
  const sizeId = `${W}x${H}`;

  // ── right-click ──
  const menu = useContextMenu();
  const onContextMenu = (e) => {
    const p = pointFrom(e);
    const imageItems = (sel) => [
      { label: sel ? 'Copy selection as image' : 'Copy drawing as image', icon: ImageIcon, onSelect: () => copyImage(sel) },
      { label: sel ? 'Download selection as PNG' : 'Download drawing as PNG', icon: Download, onSelect: () => downloadImage(sel) },
    ];
    if (readOnly) { menu.open(e, imageItems(null)); return; }
    live.current = null;
    const hit = hitAt(p);

    if (!hit) {
      menu.open(e, [
        { label: 'Paste here', icon: ClipboardPaste, shortcut: 'Mod+V', disabled: !clipboard, onSelect: () => paste(p) },
        { label: 'Select all', icon: BoxSelect, shortcut: 'Mod+A', disabled: isEmpty, onSelect: () => { setTool('select'); setSelection(allItems()); } },
        '-',
        { label: 'Add text here', icon: TypeIcon, onSelect: () => setTimeout(() => openEditor({ create: { x: p.x, y: p.y, color }, value: '', cx: p.x, cy: p.y, size: 14, w: 60, align: 'left' }), 0) },
        {
          label: 'Insert template', icon: LayoutTemplate,
          submenu: DIAGRAM_GROUPS.flatMap((g) => {
            const types = g.types.filter((t) => TEMPLATE_TYPES.includes(t));
            return types.length ? [{ heading: g.name }, ...types.map((t) => ({ label: DIAGRAM_TEMPLATES[t].label, onSelect: () => { setTemplatesOpen(true); openForm(t); } }))] : [];
          }),
        },
        { label: 'Tool', icon: EditIcon, submenu: tools.map(([id, Icon, tip]) => ({ label: tip.split(' (')[0], icon: Icon, checked: tool === id ? true : undefined, onSelect: () => setTool(id) })) },
        '-',
        { label: 'Undo', icon: Undo2, shortcut: 'Mod+Z', disabled: !history.current.past.length, onSelect: undo },
        { label: 'Redo', icon: Redo2, shortcut: 'Mod+Shift+Z', disabled: !history.current.future.length, onSelect: redo },
        {
          label: 'Canvas size', icon: Frame,
          submenu: [
            { label: 'Fit to block', checked: fit ? true : undefined, onSelect: fitToBlock },
            { heading: 'Fixed size' },
            ...CANVAS_SIZES.map(([id, label, w, h]) => ({ label: `${label} ${w}×${h}`, checked: !fit && sizeId === id ? true : undefined, onSelect: () => fixedSize(w, h) })),
            { label: 'Custom size…', onSelect: openCustom },
          ],
        },
        { label: 'Add space on the right', icon: ArrowRightToLine, disabled: W >= MAX_CANVAS, onSelect: addSpaceRight },
        { label: 'Add space below', icon: ArrowDownToLine, disabled: H >= MAX_CANVAS, onSelect: addSpaceBelow },
        '-',
        ...imageItems(null).map((it) => ({ ...it, disabled: isEmpty })),
        '-',
        { label: 'Clear drawing', icon: Trash2, danger: true, disabled: isEmpty, onSelect: () => { updateData({ strokes: [], shapes: [], labels: [] }); setSelection([]); } },
      ]);
      return;
    }

    // On a drawing: act on the selection it's part of, or select it.
    const sel = selSet.has(keyOf(hit.k, hit.i)) ? selection : expandGroup(hit);
    if (sel !== selection) setSelection(sel);
    setTool('select');
    const { canGroup, canUngroup, kinds } = groupInfo(sel);
    const gids = new Set(KINDS.flatMap((k) => kinds[k].map((q) => q.g || null)));
    const [onlyG] = gids;
    const editable = gids.size === 1 && onlyG && groups[onlyG] && hasParams(groups[onlyG].type);
    const hasFillable = kinds.shapes.some((q) => q.type === 'rect' || q.type === 'circle');
    const hasLines = kinds.shapes.length > 0 || kinds.strokes.length > 0;
    const count = KINDS.reduce((n, k) => n + kinds[k].length, 0);

    menu.open(e, [
      // Same entries every time; ones that don't fit what's selected are greyed out.
      { label: 'Edit text', icon: TypeIcon, shortcut: 'Enter', disabled: hit.k !== 'labels', onSelect: () => openLabel(hit.i) },
      { label: 'Edit template data…', icon: SlidersHorizontal, disabled: !editable, onSelect: () => editGroup(onlyG) },
      '-',
      { label: 'Cut', icon: Scissors, shortcut: 'Mod+X', onSelect: () => cut(sel) },
      { label: 'Copy', icon: Copy, shortcut: 'Mod+C', onSelect: () => copyItems(sel) },
      { label: 'Paste here', icon: ClipboardPaste, disabled: !clipboard, onSelect: () => paste(p) },
      { label: 'Duplicate', icon: CopyPlus, shortcut: 'Mod+D', onSelect: () => duplicate(sel) },
      '-',
      { label: 'Colour', icon: Palette, submenu: COLORS.map((c, i) => ({ label: COLOR_NAMES[i], swatch: c, onSelect: () => colorItems(sel, c) })) },
      { label: 'Fill', disabled: !hasFillable, icon: PaintBucket, submenu: [{ label: 'No fill', onSelect: () => fillItems(sel, null) }, '-', ...COLORS.map((c, i) => ({ label: COLOR_NAMES[i], swatch: c, onSelect: () => fillItems(sel, c) }))] },
      { label: 'Line width', disabled: !hasLines, icon: Baseline, submenu: WIDTHS.map(([n, w]) => ({ label: n, onSelect: () => widthItems(sel, w) })) },
      { label: 'Text size', disabled: !kinds.labels.length, icon: ALargeSmall, submenu: TEXT_SIZES.map((sz) => ({ label: `${sz}`, checked: kinds.labels.every((q) => (q.size || 14) === sz) ? true : undefined, onSelect: () => textSizeItems(sel, sz) })) },
      { label: 'Bigger', icon: ZoomIn, shortcut: '+', onSelect: () => scaleSel(sel, 1.2) },
      { label: 'Smaller', icon: ZoomOut, shortcut: '-', onSelect: () => scaleSel(sel, 1 / 1.2) },
      '-',
      { label: 'Bring to front', icon: BringToFront, onSelect: () => reorder(sel, true) },
      { label: 'Send to back', icon: SendToBack, onSelect: () => reorder(sel, false) },
      { label: 'Group', icon: Group, shortcut: 'Mod+G', disabled: !canGroup, onSelect: () => groupItems(sel) },
      { label: 'Ungroup', disabled: !canUngroup, icon: Ungroup, shortcut: 'Mod+Shift+G', onSelect: () => ungroupItems(sel) },
      '-',
      ...imageItems(sel),
      '-',
      { label: count > 1 ? `Delete (${count} items)` : 'Delete', icon: Trash2, shortcut: 'Delete', danger: true, onSelect: () => removeKeys(keysOf(sel)) },
    ]);
  };

  // Redraw template `gid` from new inputs, where it is and at the scale it was resized to.
  const rebuildGroup = (gid, type, oldParams, params) => {
    const span = shapeSpan(shapes.filter((q) => q.g === gid));
    let ratio = 1;
    try {
      const nat = naturalSpan(type, paramsToData(type, oldParams));
      if (span && nat && nat.w > 1) ratio = span.w / nat.w;
    } catch { /* keep 1 */ }
    return buildTemplate(type, { data: paramsToData(type, params), W, H, gid, center: span ? { x: span.cx, y: span.cy } : undefined, ratio });
  };

  // Stamp a new template, or redraw an existing one in place from edited inputs.
  const submitForm = () => {
    const { type, params, gid } = form;
    let built;
    try {
      built = gid
        ? rebuildGroup(gid, type, groups[gid].params, params)
        : avoidOverlap(buildTemplate(type, { data: paramsToData(type, params), W, H, size: tplSize }), shapes, labels, { W, H });
    } catch (err) {
      setForm((f) => ({ ...f, error: err.message }));
      return;
    }
    const keptShapes = shapes.filter((q) => q.g !== gid || !gid);
    const keptLabels = labels.filter((q) => q.g !== gid || !gid);
    const nextShapes = [...keptShapes, ...built.shapes];
    const nextLabels = [...keptLabels, ...built.labels];
    const alive = new Set([...nextShapes, ...nextLabels].map((q) => q.g).filter(Boolean));
    const nextGroups = Object.fromEntries(Object.entries({ ...groups, [built.g]: { type, params } }).filter(([k]) => alive.has(k)));
    updateData({ shapes: nextShapes, labels: nextLabels, groups: nextGroups });
    setSelection([
      ...built.shapes.map((_, i) => ({ k: 'shapes', i: keptShapes.length + i })),
      ...built.labels.map((_, i) => ({ k: 'labels', i: keptLabels.length + i })),
    ]);
    setTool('select');
    closeForm();
    // Fresh empty cells? Start typing into the first one straight away (Tab moves on).
    const firstBlank = built.labels.findIndex((l) => l.slot && isBlank(l));
    if (firstBlank >= 0 && canvasRef.current) {
      const l = built.labels[firstBlank];
      const b = labelBox(canvasRef.current.getContext('2d'), l);
      openEditor({ i: keptLabels.length + firstBlank, value: '', cx: (b.x1 + b.x2) / 2, cy: (b.y1 + b.y2) / 2, size: l.size || 14, w: b.x2 - b.x1, align: l.align });
    } else canvasRef.current?.focus();
  };

  const tools = [
    ['select', MousePointer2, 'Select & move (double-click text to edit)'],
    ['pen', Pencil, 'Pen'],
    ['line', Minus, 'Line'],
    ['rect', Square, 'Rectangle'],
    ['circle', Circle, 'Ellipse'],
    ['arrow', ArrowUpRight, 'Arrow'],
    ['text', TypeIcon, 'Text'],
    ['eraser', Eraser, 'Eraser'],
  ];

  return (
    <div ref={rootRef} className="flex w-full min-w-0 flex-col items-center gap-3">
      {!readOnly && (
        <div ref={toolbarRef} className="flex flex-wrap items-center justify-center gap-1.5">
          <div className="flex items-center gap-0.5 rounded-lg border border-divider bg-surface p-1" role="toolbar" aria-label="Drawing tools">
            {tools.map(([id, Icon, tip]) => (
              <button key={id} type="button" onClick={() => setTool(id)} title={tip} aria-label={tip} aria-pressed={tool === id}
                className={`rounded-md p-1.5 transition-colors ${tool === id ? 'bg-primary/20 text-primary' : 'text-ink-muted hover:bg-surface-sunk hover:text-ink'}`}>
                <Icon size={14} />
              </button>
            ))}
          </div>
          <button type="button" onClick={() => setTemplatesOpen((o) => !o)} aria-expanded={templatesOpen} title="Insert a data-structure template"
            className={`flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-[11px] font-medium transition-colors ${templatesOpen ? 'border-primary/50 bg-primary/15 text-primary' : 'border-divider bg-surface text-ink-soft hover:border-divider-strong hover:text-ink'}`}>
            <LayoutTemplate size={13} aria-hidden="true" /> Templates
          </button>
          <div className="flex items-center gap-1 rounded-lg border border-divider bg-surface p-1" role="radiogroup" aria-label="Colour">
            {COLORS.map((c) => (
              <button key={c} type="button" role="radio" aria-checked={color === c} aria-label={`Colour ${c}`} onClick={() => setColor(c)}
                className={`h-[18px] w-[18px] rounded-full border-2 transition-transform ${color === c ? 'scale-110 border-ink' : 'border-transparent hover:scale-105'}`}
                style={{ backgroundColor: c }} />
            ))}
          </div>
          <div className="flex items-center gap-1 rounded-lg border border-divider bg-surface p-1" role="radiogroup" aria-label="Stroke width">
            {[1, 2, 4].map((w) => (
              <button key={w} type="button" role="radio" aria-checked={lineWidth === w} aria-label={`Width ${w}`} onClick={() => setLineWidth(w)}
                className={`flex h-6 w-6 items-center justify-center rounded ${lineWidth === w ? 'bg-primary/20 text-primary' : 'text-ink-muted hover:text-ink'}`}>
                <span className="rounded-full bg-current" style={{ width: w + 2, height: w + 2 }} />
              </button>
            ))}
          </div>
          <div className="flex items-center gap-0.5 rounded-lg border border-divider bg-surface p-1">
            <button type="button" onClick={() => resizeBy(1 / 1.2)} disabled={!selection.length} title="Make the selection smaller (−)" aria-label="Make selection smaller" className="rounded-md p-1.5 text-ink-muted hover:bg-surface-sunk hover:text-ink disabled:pointer-events-none disabled:opacity-35"><ZoomOut size={14} /></button>
            <button type="button" onClick={() => resizeBy(1.2)} disabled={!selection.length} title="Make the selection bigger (+)" aria-label="Make selection bigger" className="rounded-md p-1.5 text-ink-muted hover:bg-surface-sunk hover:text-ink disabled:pointer-events-none disabled:opacity-35"><ZoomIn size={14} /></button>
            <button type="button" onClick={editSelected} disabled={!selectedGroup} title="Edit this template's values — add or remove elements" aria-label="Edit template data" className="rounded-md p-1.5 text-ink-muted hover:bg-surface-sunk hover:text-ink disabled:pointer-events-none disabled:opacity-35"><SlidersHorizontal size={14} /></button>
            <button type="button" onClick={undo} disabled={!history.current.past.length} title="Undo (Ctrl/Cmd+Z)" aria-label="Undo" className="rounded-md p-1.5 text-ink-muted hover:bg-surface-sunk hover:text-ink disabled:pointer-events-none disabled:opacity-35"><RotateCcw size={14} /></button>
            <button type="button" onClick={redo} disabled={!history.current.future.length} title="Redo (Ctrl/Cmd+Shift+Z)" aria-label="Redo" className="rounded-md p-1.5 text-ink-muted hover:bg-surface-sunk hover:text-ink disabled:pointer-events-none disabled:opacity-35"><RotateCw size={14} /></button>
            {/* Always rendered so selecting something never reflows the toolbar and shifts the canvas. */}
            <button type="button" onClick={() => removeKeys(selSet)} disabled={!selection.length} title="Delete selection (Delete key)" aria-label="Delete selection" className="rounded-md px-1.5 py-1 text-[11px] font-medium text-ink-muted hover:bg-danger-wash hover:text-danger disabled:pointer-events-none disabled:opacity-35">Delete</button>
            <button type="button" onClick={() => { updateData({ strokes: [], shapes: [], labels: [] }); setSelection([]); }} title="Clear all" aria-label="Clear all" className="rounded-md p-1.5 text-ink-muted hover:bg-danger-wash hover:text-danger"><Trash2 size={14} /></button>
          </div>
          <div className="flex items-center gap-0.5 rounded-lg border border-divider bg-surface p-1" role="group" aria-label="Canvas size">
            <select
              aria-label="Canvas size"
              title={fit ? 'The canvas fills the block — resize the block for more room' : 'Fixed canvas size'}
              value={fit ? 'fit' : CANVAS_SIZES.some((q) => q[0] === sizeId) ? sizeId : 'current'}
              onChange={(e) => {
                const v = e.target.value;
                if (v === 'fit') fitToBlock();
                else if (v === 'custom') openCustom();
                else { const c = CANVAS_SIZES.find((q) => q[0] === v); if (c) fixedSize(c[2], c[3]); }
              }}
              className="rounded-md bg-transparent px-1 py-0.5 text-[11px] text-ink-soft outline-none"
            >
              <option value="fit">Fit to block{fit ? ` (${W}×${H})` : ''}</option>
              <optgroup label="Fixed size">
                {CANVAS_SIZES.map(([id, label, w, h]) => <option key={id} value={id}>{label} {w}×{h}</option>)}
                {!fit && !CANVAS_SIZES.some((q) => q[0] === sizeId) && <option value="current">Custom {W}×{H}</option>}
              </optgroup>
              <option value="custom">Custom size…</option>
            </select>
            {!fit && (
              <select
                aria-label="Zoom"
                title="How big the canvas shows — zoomed canvases scroll"
                value={String(zoom)}
                onChange={(e) => updateData({ zoom: e.target.value === 'fit' ? 'fit' : Number(e.target.value) })}
                className="rounded-md border-l border-divider bg-transparent px-1 py-0.5 text-[11px] text-ink-soft outline-none"
              >
                {ZOOMS.map(([v, label]) => <option key={label} value={String(v)}>{label}</option>)}
              </select>
            )}
            <button type="button" onClick={addSpaceRight} disabled={W >= MAX_CANVAS} title={fit ? 'Add space on the right (the canvas then scrolls sideways)' : 'Add space on the right'} aria-label="Add space on the right"
              className="rounded-md px-1.5 py-1 text-[11px] font-medium text-ink-muted hover:bg-surface-sunk hover:text-ink disabled:pointer-events-none disabled:opacity-35">+ Right</button>
            <button type="button" onClick={addSpaceBelow} disabled={H >= MAX_CANVAS} title="Add space below" aria-label="Add space below"
              className="rounded-md px-1.5 py-1 text-[11px] font-medium text-ink-muted hover:bg-surface-sunk hover:text-ink disabled:pointer-events-none disabled:opacity-35">+ Below</button>
          </div>
          {customOpen && (
            <form
              onSubmit={(e) => { e.preventDefault(); applyCustom(); }}
              onKeyDown={(e) => { if (e.key === 'Escape') { e.preventDefault(); setCustomOpen(false); } }}
              className="flex w-full flex-wrap items-center justify-center gap-2 text-[11px] text-ink-soft"
            >
              <label className="flex items-center gap-1">Width
                <input autoFocus inputMode="numeric" value={custom.w} onChange={(e) => setCustom((c) => ({ ...c, w: e.target.value.replace(/\D/g, '') }))}
                  className="w-16 rounded-md border border-divider-strong bg-paper px-1.5 py-0.5 text-ink outline-none focus:border-primary" aria-invalid={!!customError || undefined} />
              </label>
              <span aria-hidden="true">×</span>
              <label className="flex items-center gap-1">Height
                <input inputMode="numeric" value={custom.h} onChange={(e) => setCustom((c) => ({ ...c, h: e.target.value.replace(/\D/g, '') }))}
                  className="w-16 rounded-md border border-divider-strong bg-paper px-1.5 py-0.5 text-ink outline-none focus:border-primary" aria-invalid={!!customError || undefined} />
              </label>
              <button type="submit" disabled={!!customError} className="rounded-md bg-primary px-2.5 py-1 font-semibold text-accent-ink hover:bg-primary/85 disabled:opacity-40">Set size</button>
              <button type="button" onClick={() => setCustomOpen(false)} className="rounded-md px-2 py-1 text-ink-muted hover:text-ink">Cancel</button>
              {customError && <span role="alert" className="w-full text-center text-danger">{customError}</span>}
            </form>
          )}
        </div>
      )}

      {!readOnly && templatesOpen && (
        <div className="flex w-full max-w-[720px] flex-col gap-3 rounded-xl border border-divider bg-surface p-3" role="region" aria-label="Templates">
          {!form?.gid && (
            <>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-[11px] text-ink-muted">Pick a structure, fill in your own values, and it's drawn as an editable picture you can move, resize and annotate.</p>
                <div className="flex items-center gap-0.5 rounded-lg border border-divider bg-surface-sunk p-0.5" role="radiogroup" aria-label="Template size">
                  {TEMPLATE_SIZES.map(([label, v]) => (
                    <button key={label} type="button" role="radio" aria-checked={tplSize === v} onClick={() => setTplSize(v)}
                      className={`rounded-md px-2 py-0.5 text-[11px] font-medium ${tplSize === v ? 'bg-primary/15 text-primary' : 'text-ink-muted hover:text-ink'}`}>{label}</button>
                  ))}
                </div>
              </div>
              <div className="flex flex-col gap-2.5">
                {DIAGRAM_GROUPS.map((group) => {
                  const types = group.types.filter((t) => TEMPLATE_TYPES.includes(t));
                  if (!types.length) return null;
                  return (
                    <div key={group.name}>
                      <p className="mb-1 text-[10px] font-semibold uppercase tracking-wider text-ink-muted">{group.name}</p>
                      <div className="flex flex-wrap gap-1.5">
                        {types.map((t) => (
                          <button key={t} type="button" onClick={() => openForm(t)} title={DIAGRAM_TEMPLATES[t].description} aria-pressed={form?.type === t}
                            className={`rounded-md border px-2.5 py-1 text-[11px] font-medium transition-colors ${form?.type === t ? 'border-primary/60 bg-primary/15 text-primary' : 'border-divider bg-surface-sunk text-ink-soft hover:border-primary/50 hover:text-ink'}`}>
                            {DIAGRAM_TEMPLATES[t].label}
                          </button>
                        ))}
                      </div>
                    </div>
                  );
                })}
              </div>
            </>
          )}
          {form && (
            <FreestyleTemplateForm
              type={form.type}
              title={form.gid ? `Edit ${DIAGRAM_TEMPLATES[form.type].label}` : DIAGRAM_TEMPLATES[form.type].label}
              params={form.params}
              error={form.error}
              submitLabel={form.gid ? 'Update drawing' : 'Insert'}
              onChange={(params) => setForm((f) => ({ ...f, params, error: '' }))}
              onSubmit={submitForm}
              onCancel={form.gid ? closeForm : () => setForm(null)}
            />
          )}
        </div>
      )}

      {/* Wider/taller than the block (a big fixed size, or zoomed in): it scrolls here. */}
      <div className="max-w-full overflow-auto">
      <div className="relative" style={{ width: dispW, height: dispH }}>
        <canvas
          ref={canvasRef}
          role="img"
          tabIndex={readOnly ? -1 : 0}
          aria-label={`Drawing with ${strokes.length} strokes, ${shapes.length} shapes and ${labels.length} labels`}
          className="block h-full w-full rounded-xl border border-divider bg-[#111113] outline-none focus-visible:ring-2 focus-visible:ring-primary/50"
          style={{ touchAction: 'none', cursor: readOnly ? 'default' : tool === 'select' ? 'default' : 'crosshair' }}
          onPointerDown={onDown}
          onPointerMove={onMove}
          onPointerUp={onUp}
          onPointerCancel={onUp}
          onDoubleClick={onDoubleClick}
          onContextMenu={onContextMenu}
          onKeyDown={onKeyDown}
          onDragStart={(e) => e.preventDefault()}
        />
        {editing && !readOnly && (
          <input
            key={editing.create ? 'new' : `label-${editing.i}`}
            autoFocus
            aria-label={editing.create ? 'New text' : 'Edit text'}
            value={editing.value}
            onFocus={(e) => e.target.select()}
            onChange={(e) => {
              const value = e.target.value;
              if (editRef.current) editRef.current = { ...editRef.current, value };
              setEditing((ed) => (ed ? { ...ed, value } : ed));
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter') { e.preventDefault(); finishEdit(editing.create ? 0 : 1); }
              else if (e.key === 'Tab') { e.preventDefault(); finishEdit(editing.create ? 0 : e.shiftKey ? -1 : 1); }
              else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); cancelEdit(); }
            }}
            onBlur={() => { const cur = editRef.current; if (cur && cur.i === editing.i && !!cur.create === !!editing.create) finishEdit(0); }}
            style={{
              left: `${(editing.cx / W) * 100}%`,
              top: `${(editing.cy / H) * 100}%`,
              transform: 'translate(-50%, -50%)',
              width: Math.max(64, (editing.w + 30) * editing.scale),
              fontSize: Math.max(11, editing.size * editing.scale),
            }}
            className="absolute z-10 rounded-md border border-primary bg-[#111113] px-1.5 py-0.5 text-center font-mono text-white shadow-lg outline-none"
          />
        )}
        {isEmpty && !readOnly && !templatesOpen && (
          <p className="pointer-events-none absolute inset-0 flex items-center justify-center px-6 text-center text-xs text-white/40">
            Draw with the tools above, or stamp a ready-made structure from Templates
          </p>
        )}
        {notice && (
          <p role="status" className="pointer-events-none absolute bottom-3 left-1/2 -translate-x-1/2 rounded-md bg-black/70 px-2.5 py-1 text-[11px] text-white">{notice}</p>
        )}
      </div>
      </div>
      {!readOnly && (
        <p ref={hintRef} className="text-[11px] text-ink-muted">
          Drag on empty space to select several · Shift-click to add · Right-click for more
        </p>
      )}
      {menu.element}
    </div>
  );
}
