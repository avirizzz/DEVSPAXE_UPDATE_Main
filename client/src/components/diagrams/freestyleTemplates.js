// Ready-made drawings for the Freestyle canvas: every data structure and
// algorithm diagram, stamped as ordinary editable shapes + labels (not a
// live diagram), so they can be moved, recoloured, erased and annotated.
//
// Each builder works in its own local pixel space and returns
// { shapes, labels }. `buildTemplate` then scales it to fit the canvas,
// centres it, and tags every piece with one group id so the Select tool
// moves the whole drawing as a unit.
//
// Pure functions — no React, no canvas.

import { DIAGRAM_TEMPLATES, cloneData } from './templates.js';
import { binaryTreeFromArray, layoutTree } from './treeLayout.js';
import { buildSegmentTree, parseGraph } from '../../lib/simulator.js';
import { placeEntries } from '../../lib/simulatorVariants.js';

const INK = '#e8e6d9';
const MUTED = '#9ca3af';
const BLUE = '#3b82f6';
const GREEN = '#22c55e';
const RED = '#ef4444';
const AMBER = '#f59e0b';
const PURPLE = '#a855f7';

// ── primitives ────────────────────────────────────────────────────────────
const rect = (x, y, w, h, o = {}) => ({ type: 'rect', x, y, w, h, color: INK, width: 2, ...o });
const circle = (cx, cy, r, o = {}) => ({ type: 'circle', x: cx - r, y: cy - r, w: r * 2, h: r * 2, color: INK, width: 2, ...o });
const line = (x1, y1, x2, y2, o = {}) => ({ type: 'line', x: x1, y: y1, w: x2 - x1, h: y2 - y1, color: MUTED, width: 2, ...o });
const arrow = (x1, y1, x2, y2, o = {}) => ({ type: 'arrow', x: x1, y: y1, w: x2 - x1, h: y2 - y1, color: INK, width: 2, ...o });
// `slot` marks a value you can type into (cell contents, node names…) as
// opposed to a caption like "head" or an index; Tab on the canvas walks the
// slots of a drawing in order.
const text = (x, y, str, o = {}) => ({ x, y, text: String(str), color: INK, size: 14, align: 'center', slot: o.color === undefined, ...o });
const note = (x, y, str, o = {}) => text(x, y, str, { color: MUTED, size: 11, ...o });

const str = (v) => (v === '' || v == null ? '' : String(v));

// A row of boxes, each holding its value, with an index under it. Long
// rows wrap after `perRow` cells (`rowGap` is the extra space between
// rows, for pointers drawn above them); `at(i)` is cell i's top-left corner.
const WRAP = 16;
function cellRow(items, { x = 0, y = 0, w = 46, h = 40, indexes = true, fills = {}, perRow = Infinity, rowGap = 0 } = {}) {
  const shapes = [], labels = [];
  const pitch = h + (indexes ? 24 : 12) + rowGap;
  const at = (i) => ({ x: x + (i % perRow) * w, y: y + Math.floor(i / perRow) * pitch });
  items.forEach((v, i) => {
    const c = at(i);
    shapes.push(rect(c.x, c.y, w, h, fills[i] ? { fill: fills[i] } : {}));
    labels.push(text(c.x + w / 2, c.y + h / 2, str(v)));
    if (indexes) labels.push(note(c.x + w / 2, c.y + h + 12, i));
  });
  return { shapes, labels, at };
}

function cellGrid(cells, { x = 0, y = 0, w = 44, h = 38, indexes = true, fillAt } = {}) {
  const shapes = [], labels = [];
  cells.forEach((row, r) => row.forEach((v, c) => {
    const fill = fillAt?.(r, c);
    shapes.push(rect(x + c * w, y + r * h, w, h, fill ? { fill } : {}));
    labels.push(text(x + c * w + w / 2, y + r * h + h / 2, str(v)));
  }));
  if (indexes) {
    cells[0]?.forEach((_, c) => labels.push(note(x + c * w + w / 2, y - 10, c)));
    cells.forEach((_, r) => labels.push(note(x - 12, y + r * h + h / 2, r)));
  }
  return { shapes, labels };
}

// Lay a nested tree out and draw it. `node(entry)` returns the shapes and
// labels for one node; edges are plain lines trimmed to the node outline.
function drawTree(root, { nodeWidth = 40, nodeHeight = 40, gapX = 14, gapY = 38, shape, edgeStyle } = {}) {
  const L = layoutTree(root, { nodeWidth, nodeHeight, gapX, gapY, padding: 0 });
  const shapes = [], labels = [];
  L.edges.forEach((e) => {
    const a = e.from, b = e.to;
    const dx = b.x - a.x, dy = b.y - a.y, len = Math.hypot(dx, dy) || 1;
    const trim = (nodeHeight / 2) + 1;
    shapes.push(line(a.x + (dx / len) * trim, a.y + (dy / len) * trim, b.x - (dx / len) * trim, b.y - (dy / len) * trim, edgeStyle?.(e) || {}));
  });
  L.nodes.forEach((n) => {
    const out = shape(n);
    if (!out) return;
    shapes.push(...(out.shapes || []));
    labels.push(...(out.labels || []));
  });
  return { shapes, labels };
}

const circleNode = (n, label, o = {}) => ({
  shapes: [circle(n.x, n.y, 17, o)],
  labels: [text(n.x, n.y, label, { ref: n.node.index })],
});

// Drop ghost placeholder nodes the editor uses for empty child slots.
const stripGhosts = (node) => (node ? { ...node, children: (node.children || []).filter((c) => !c.ghost).map(stripGhosts) } : node);

const bucketOf = (key, buckets) => [...String(key)].reduce((s, ch) => s + ch.charCodeAt(0), 0) % buckets;

// ── builders (receive the type's sample data) ─────────────────────────────
const BUILDERS = {
  array: (d) => cellRow(d.items, { perRow: WRAP }),

  stack: (d) => {
    const shapes = [], labels = [];
    d.items.forEach((v, i) => {
      shapes.push(rect(0, i * 38, 90, 38, i === 0 ? { fill: AMBER } : {}));
      labels.push(text(45, i * 38 + 19, str(v)));
    });
    labels.push(text(-34, 19, 'top →', { color: BLUE, size: 12 }));
    labels.push(note(45, d.items.length * 38 + 14, 'LIFO'));
    return { shapes, labels };
  },

  queue: (d) => {
    const row = cellRow(d.items, { indexes: false, fills: { 0: GREEN, [d.items.length - 1]: BLUE } });
    row.labels.push(text(23, 56, 'front', { color: GREEN, size: 12 }));
    row.labels.push(text(d.items.length * 46 - 23, 56, 'rear', { color: BLUE, size: 12 }));
    row.shapes.push(arrow(-8, 20, -34, 20, { color: GREEN }));
    row.shapes.push(arrow(d.items.length * 46 + 34, 20, d.items.length * 46 + 8, 20, { color: BLUE }));
    return row;
  },

  hashmap: (d) => {
    const shapes = [], labels = [];
    const buckets = Math.max(1, d.buckets || 5);
    const chains = Array.from({ length: buckets }, () => []);
    d.entries.forEach((e) => { if (e.key !== '') chains[bucketOf(e.key, buckets)].push(e); });
    chains.forEach((chain, b) => {
      const y = b * 40;
      shapes.push(rect(0, y, 40, 32));
      labels.push(note(20, y + 16, b, { size: 13 }));
      chain.forEach((e, i) => {
        const x = 70 + i * 120;
        shapes.push(arrow(i === 0 ? 40 : x - 24, y + 16, x, y + 16, {}));
        shapes.push(rect(x, y + 1, 94, 30, { color: BLUE }));
        labels.push(text(x + 47, y + 16, `${e.key}: ${e.val}`, { size: 12 }));
      });
    });
    return { shapes, labels };
  },

  matrix: (d) => cellGrid(d.cells.slice(0, d.rows).map((r) => r.slice(0, d.cols))),

  tree: (d) => {
    const root = stripGhosts(binaryTreeFromArray(d.nodes));
    return drawTree(root, { shape: (n) => circleNode(n, str(n.node.value)) });
  },

  heap: (d) => {
    const root = stripGhosts(binaryTreeFromArray(d.nodes));
    const tree = drawTree(root, { shape: (n) => circleNode(n, str(n.node.value), n.depth === 0 ? { color: BLUE } : {}) });
    const maxY = Math.max(...tree.shapes.map((s) => s.y + Math.max(0, s.h)), 0);
    const row = cellRow(d.nodes, { x: 0, y: maxY + 28, w: 34, h: 30, indexes: true, perRow: WRAP });
    tree.labels.push(note(Math.min(d.nodes.length, WRAP) * 34 + 12, maxY + 28 + 15, `${d.kind}-heap`, { align: 'left', color: BLUE }));
    return { shapes: [...tree.shapes, ...row.shapes], labels: [...tree.labels, ...row.labels] };
  },

  graph: (d) => {
    const shapes = [], labels = [];
    const names = d.nodes.filter(Boolean);
    const { edges } = parseGraph(names, d.edges, d.directed);
    // ring big enough that nodes never touch, however many there are
    const R = Math.max(100, (names.length * 48) / (2 * Math.PI)), cx = R + 20, cy = R + 20;
    const pos = Object.fromEntries(names.map((n, i) => {
      const a = (2 * Math.PI * i) / names.length - Math.PI / 2;
      return [n, { x: cx + R * Math.cos(a), y: cy + R * Math.sin(a) }];
    }));
    edges.forEach((e) => {
      const a = pos[e.from], b = pos[e.to];
      if (!a || !b) return;
      const dx = b.x - a.x, dy = b.y - a.y, len = Math.hypot(dx, dy) || 1;
      const x1 = a.x + (dx / len) * 19, y1 = a.y + (dy / len) * 19;
      const x2 = b.x - (dx / len) * (e.directed ? 22 : 19), y2 = b.y - (dy / len) * (e.directed ? 22 : 19);
      shapes.push((e.directed ? arrow : line)(x1, y1, x2, y2, { color: e.directed ? INK : MUTED }));
      if (e.weighted) labels.push(text((x1 + x2) / 2 - (dy / len) * 11, (y1 + y2) / 2 + (dx / len) * 11, e.weight, { size: 12, color: AMBER }));
    });
    names.forEach((n) => {
      shapes.push(circle(pos[n].x, pos[n].y, 18));
      labels.push(text(pos[n].x, pos[n].y, n, { size: 14 }));
    });
    return { shapes, labels };
  },

  trie: (d) => {
    const convert = (node) => ({ char: node.char, isWord: node.isWord, children: (node.children || []).map(convert) });
    const root = { char: 'root', isWord: false, children: (d.children || []).map(convert) };
    return drawTree(root, {
      nodeWidth: 36, nodeHeight: 36,
      shape: (n) => {
        const isRoot = n.depth === 0;
        return {
          shapes: [circle(n.x, n.y, isRoot ? 20 : 16, n.node.isWord ? { color: GREEN, fill: GREEN } : isRoot ? { color: BLUE } : {})],
          labels: [text(n.x, n.y, n.node.char, { size: isRoot ? 11 : 14 })],
        };
      },
    });
  },

  // Leaves are the values you type (slots, `ref` = array index); every
  // other node is worked out from them, and stays blank while any leaf
  // under it is blank.
  segmenttree: (d) => {
    const blank = d.array.map((v) => String(v ?? '').trim() === '');
    const root = buildSegmentTree(d.array.map((v, i) => (blank[i] ? 0 : v)), d.op);
    const anyBlank = (l, r) => blank.slice(l, r + 1).some(Boolean);
    return drawTree(root, {
      nodeWidth: 56, nodeHeight: 38, gapX: 10, gapY: 34,
      shape: (n) => {
        const leaf = n.node.l === n.node.r;
        const value = anyBlank(n.node.l, n.node.r) ? '' : n.node.value;
        return {
          shapes: [rect(n.x - 28, n.y - 19, 56, 38, leaf ? { color: BLUE } : {})],
          labels: [
            text(n.x, n.y - 3, value, leaf ? { size: 14, ref: n.node.l } : { size: 14, slot: false }),
            note(n.x, n.y + 11, `[${n.node.l}..${n.node.r}]`, { size: 10 }),
          ],
        };
      },
    });
  },

  recursiontree: (d) => {
    const convert = (node) => ({ label: node.label, edge: node.edge, children: (node.children || []).map(convert) });
    return drawTree(convert(d.tree), {
      nodeWidth: 64, nodeHeight: 32, gapX: 10, gapY: 36,
      shape: (n) => ({
        shapes: [rect(n.x - 32, n.y - 16, 64, 32)],
        labels: [text(n.x, n.y, n.node.label, { size: 13 })],
      }),
      edgeStyle: (e) => ({ color: e.to.node.edge === 'backtrack' ? RED : GREEN }),
    });
  },

  // Bars get narrower as there are more of them; a blank value is an
  // empty outline waiting for a number.
  sorting: (d) => {
    const shapes = [], labels = [];
    const nums = d.items.map((v) => (String(v ?? '').trim() === '' ? null : Number(v)));
    const max = Math.max(...nums.filter((v) => v != null), 1);
    const pitch = d.items.length <= 16 ? 46 : Math.max(22, 736 / d.items.length);
    const bw = pitch * 0.78;
    nums.forEach((v, i) => {
      const x = i * pitch;
      const h = v == null ? 20 : Math.max(8, (v / max) * 130);
      shapes.push(rect(x, 140 - h, bw, h, v == null ? { color: MUTED, width: 1 } : { color: BLUE, fill: BLUE }));
      labels.push(text(x + bw / 2, 140 - h - 10, v == null ? '' : d.items[i], { size: 12 }));
      labels.push(note(x + bw / 2, 154, i));
    });
    return { shapes, labels };
  },

  binarysearch: (d) => {
    const row = cellRow(d.items, { y: 30, fills: { [d.left]: BLUE, [d.right]: BLUE, [d.mid]: AMBER }, perRow: WRAP, rowGap: 22 });
    const mark = (i, t, color) => { if (i < 0 || i >= d.items.length) return; const c = row.at(i); row.labels.push(text(c.x + 23, c.y - 16, t, { color, size: 13 })); };
    mark(d.left, 'L', BLUE); mark(d.right, 'R', BLUE); mark(d.mid, 'M', AMBER);
    return row;
  },

  twopointers: (d) => {
    const row = cellRow(d.items, { y: 40, fills: { [d.left]: BLUE, [d.right]: GREEN }, perRow: WRAP, rowGap: 40 });
    const ptr = (i, t, color) => {
      const c = row.at(i);
      row.labels.push(text(c.x + 23, c.y - 32, t, { color, size: 13 }));
      row.shapes.push(arrow(c.x + 23, c.y - 22, c.x + 23, c.y - 4, { color }));
    };
    ptr(d.left, 'L', BLUE); ptr(d.right, 'R', GREEN);
    return row;
  },

  // The window frame is drawn once per row it covers when the row wraps.
  slidingwindow: (d) => {
    const row = cellRow(d.items, { y: 14, perRow: WRAP, rowGap: 22 });
    let from = d.windowStart, last = null;
    while (from <= d.windowEnd) {
      const to = Math.min(d.windowEnd, (Math.floor(from / WRAP) + 1) * WRAP - 1);
      const a = row.at(from);
      row.shapes.push(rect(a.x - 3, a.y - 6, (to - from + 1) * 46 + 6, 52, { color: AMBER, width: 3 }));
      last = { a, from, to };
      from = to + 1;
    }
    if (last) row.labels.push(note(last.a.x + ((last.to - last.from + 1) * 46) / 2, last.a.y + 68, `window [${d.windowStart}..${d.windowEnd}]`, { color: AMBER, size: 12 }));
    return row;
  },

  intervals: (d) => {
    const shapes = [], labels = [];
    const span = Math.max(1, d.maxVal - d.minVal), unit = 44;
    const X = (v) => (v - d.minVal) * unit;
    shapes.push(line(0, 0, span * unit, 0, { color: INK }));
    for (let v = d.minVal; v <= d.maxVal; v++) {
      shapes.push(line(X(v), -4, X(v), 4, { color: MUTED, width: 1 }));
      labels.push(note(X(v), -14, v));
    }
    d.intervals.forEach((iv, i) => {
      const y = 16 + i * 34;
      shapes.push(rect(X(iv.start), y, Math.max(16, X(iv.end) - X(iv.start)), 26, { color: iv.color, fill: iv.color, fillAlpha: 0.45 }));
      labels.push(text((X(iv.start) + X(iv.end)) / 2, y + 13, `${iv.label} [${iv.start}, ${iv.end}]`, { size: 12 }));
    });
    return { shapes, labels };
  },

  dptable: (d) => {
    const w = 52, h = 40;
    const grid = cellGrid(d.cells.slice(0, d.rows).map((r) => r.slice(0, d.cols)), { w, h, fillAt: (r, c) => (r === 0 || c === 0 ? MUTED : null) });
    (d.arrows || []).forEach((a) => {
      grid.shapes.push(arrow(a.fromC * w + w / 2, a.fromR * h + h / 2, a.toC * w + w / 2 - 10, a.toR * h + h / 2 - 8, { color: PURPLE, width: 2 }));
    });
    return grid;
  },

  pathfinding: (d) => {
    const shapes = [], labels = [];
    const s = 32;
    const wall = new Set(d.walls.map((w) => `${w.r},${w.c}`));
    for (let r = 0; r < d.rows; r++) {
      for (let c = 0; c < d.cols; c++) {
        const isStart = r === d.start.r && c === d.start.c, isEnd = r === d.end.r && c === d.end.c;
        const o = isStart ? { color: GREEN, fill: GREEN, fillAlpha: 0.6 } : isEnd ? { color: RED, fill: RED, fillAlpha: 0.6 } : wall.has(`${r},${c}`) ? { color: MUTED, fill: MUTED, fillAlpha: 0.7 } : { color: MUTED, width: 1 };
        shapes.push(rect(c * s, r * s, s, s, o));
        if (isStart) labels.push(text(c * s + s / 2, r * s + s / 2, 'S'));
        if (isEnd) labels.push(text(c * s + s / 2, r * s + s / 2, 'E'));
      }
    }
    return { shapes, labels };
  },
};

// ── variants ──────────────────────────────────────────────────────────────
// Graph variants differ only in their sample data (directed / weighted), which
// the shared builder already reads.
['digraph', 'wgraph', 'wdigraph', 'dag'].forEach((t) => { BUILDERS[t] = BUILDERS.graph; });
BUILDERS.bst = BUILDERS.tree;

// Long lists wrap onto further rows: the link out of a row's last node
// runs down and back to the start of the next row.
function listBuilder({ doubly, circular }) {
  return (d) => {
    const shapes = [], labels = [];
    const w = doubly ? 84 : 64, h = 38, gap = 36;
    const perRow = doubly ? 6 : 8, rowPitch = h + 54;
    const n = d.nodes.length;
    const at = (i) => ({ x: 18 + (i % perRow) * (w + gap), y: Math.floor(i / perRow) * rowPitch });
    labels.push(text(-26, h / 2, 'head', { color: BLUE, size: 12 }));
    d.nodes.forEach((node, i) => {
      const { x, y } = at(i);
      shapes.push(rect(x, y, w, h));
      if (doubly) { shapes.push(line(x + 20, y, x + 20, y + h, { color: MUTED, width: 1 })); shapes.push(line(x + w - 20, y, x + w - 20, y + h, { color: MUTED, width: 1 })); }
      labels.push(text(x + w / 2, y + h / 2, str(node.val)));
      if (i < n - 1 && (i + 1) % perRow !== 0) {
        shapes.push(arrow(x + w, y + (doubly ? 12 : h / 2), x + w + gap - 3, y + (doubly ? 12 : h / 2)));
        if (doubly) shapes.push(arrow(x + w + gap - 3, y + 28, x + w, y + 28));
      } else if (i < n - 1) {
        // wrap: right, down, back left, then down into the next row's first node
        const nx = at(i + 1).x + w / 2, ny = at(i + 1).y, ex = x + w + gap / 2, mid = y + h + (rowPitch - h) / 2;
        shapes.push(line(x + w, y + h / 2, ex, y + h / 2, { color: INK }));
        shapes.push(line(ex, y + h / 2, ex, mid, { color: INK }));
        shapes.push(line(ex, mid, nx, mid, { color: INK }));
        shapes.push(arrow(nx, mid, nx, ny - 1));
        if (doubly) shapes.push(arrow(nx - 14, ny - 1, nx - 14, mid - 8, { color: MUTED }));
      } else if (!circular) {
        shapes.push(arrow(x + w, y + h / 2, x + w + gap - 3, y + h / 2, { color: MUTED }));
        labels.push(note(x + w + gap + 14, y + h / 2, 'null', { size: 12 }));
      }
    });
    if (circular && n > 0) {
      const last = at(n - 1), lastX = last.x + w / 2, firstX = 18 + w / 2;
      const below = last.y + h + 24;
      if (n <= perRow) {
        shapes.push(line(lastX, last.y + h, lastX, below, { color: MUTED }));
        shapes.push(line(lastX, below, firstX, below, { color: MUTED }));
        shapes.push(arrow(firstX, below, firstX, h + 1, { color: MUTED }));
      } else {
        // back to the head along the left edge, past the rows in between
        shapes.push(line(lastX, last.y + h, lastX, below, { color: MUTED }));
        shapes.push(line(lastX, below, 6, below, { color: MUTED }));
        shapes.push(line(6, below, 6, h / 2 + 8, { color: MUTED }));
        shapes.push(arrow(6, h / 2 + 8, 17, h / 2 + 8, { color: MUTED }));
      }
      if (doubly) shapes.push(arrow(lastX, below, lastX, last.y + h + 1, { color: MUTED }));
    }
    return { shapes, labels };
  };
}
BUILDERS.linkedlist = listBuilder({ doubly: false, circular: false });
BUILDERS.dlinkedlist = listBuilder({ doubly: true, circular: false });
BUILDERS.clinkedlist = listBuilder({ doubly: false, circular: true });

BUILDERS.deque = (d) => {
  const n = d.items.length;
  const row = cellRow(d.items, { indexes: false, fills: { 0: GREEN, [n - 1]: BLUE } });
  row.labels.push(text(23, 56, 'front', { color: GREEN, size: 12 }));
  row.labels.push(text(n * 46 - 23, 56, 'back', { color: BLUE, size: 12 }));
  row.shapes.push(arrow(-6, 20, -34, 20, { color: GREEN }), arrow(-34, 28, -6, 28, { color: GREEN }));
  row.shapes.push(arrow(n * 46 + 34, 20, n * 46 + 6, 20, { color: BLUE }), arrow(n * 46 + 6, 28, n * 46 + 34, 28, { color: BLUE }));
  return row;
};

BUILDERS.cqueue = (d) => {
  const shapes = [], labels = [];
  const cap = d.slots.length, R = Math.max(80, cap * 15), S = 40;
  const tail = (d.head + d.count) % cap;
  shapes.push(circle(0, 0, R, { color: MUTED, width: 1 }));
  d.slots.forEach((v, i) => {
    const a = -Math.PI / 2 + (2 * Math.PI * i) / cap;
    const x = R * Math.cos(a), y = R * Math.sin(a);
    const live = ((i - d.head + cap) % cap) < d.count;
    const isHead = i === d.head && d.count > 0;
    shapes.push(rect(x - S / 2, y - S / 2, S, S, live ? { color: isHead ? GREEN : BLUE, fill: isHead ? GREEN : BLUE } : { color: MUTED, width: 1 }));
    labels.push(live ? text(x, y, str(v)) : note(x, y, i));
    if (isHead) labels.push(text(x + Math.cos(a) * 36, y + Math.sin(a) * 30, 'head', { color: GREEN, size: 12 }));
    if (i === tail && d.count < cap) labels.push(text(x + Math.cos(a) * 36, y + Math.sin(a) * 30, 'tail', { color: BLUE, size: 12 }));
  });
  labels.push(text(0, 0, `${d.count}/${cap}`, { size: 16, slot: false }));
  return { shapes, labels };
};

BUILDERS.hashprobe = (d) => {
  const shapes = [], labels = [];
  const { slots } = placeEntries(d);
  slots.forEach((slot, i) => {
    const y = i * 36;
    shapes.push(rect(0, y, 120, 32, slot ? (slot.probes > 1 ? { color: AMBER } : {}) : { color: MUTED, width: 1 }));
    labels.push(note(-14, y + 16, i, { size: 12 }));
    labels.push(slot ? text(60, y + 16, `${slot.key}: ${slot.val}`, { size: 13 }) : note(60, y + 16, 'empty'));
    if (slot && slot.probes > 1) labels.push(text(148, y + 16, `home ${slot.home}`, { color: AMBER, size: 11 }));
  });
  return { shapes, labels };
};

BUILDERS.unionfind = (d) => {
  const shapes = [], labels = [];
  const kids = d.parent.map(() => []);
  d.parent.forEach((p, i) => { if (p !== i) kids[p].push(i); });
  const build = (i) => ({ key: `u${i}`, label: i, children: kids[i].map(build) });
  let x = 0, bottom = 0;
  d.parent.forEach((p, r) => {
    if (p !== r) return;
    const t = drawTree(build(r), {
      nodeWidth: 36, nodeHeight: 36, gapX: 10, gapY: 30,
      shape: (n) => ({ shapes: [circle(n.x, n.y, 16, n.depth === 0 ? { color: BLUE } : {})], labels: [text(n.x, n.y, n.node.label)] }),
    });
    const b = bounds(t.shapes, t.labels);
    t.shapes.forEach((q) => shapes.push({ ...q, x: q.x - b.x1 + x, y: q.y }));
    t.labels.forEach((q) => labels.push({ ...q, x: q.x - b.x1 + x, y: q.y }));
    x += b.x2 - b.x1 + 36;
    bottom = Math.max(bottom, b.y2);
  });
  const row = cellRow(d.parent, { y: bottom + 34, w: 36, h: 30 });
  labels.push(note(-8, bottom + 34 + 15, 'parent', { align: 'right' }));
  return { shapes: [...shapes, ...row.shapes], labels: [...labels, ...row.labels] };
};

/** Types that have a freestyle template (everything but freestyle itself). */
export const TEMPLATE_TYPES = Object.keys(BUILDERS);

const bounds = (shapes, labels) => {
  let x1 = Infinity, y1 = Infinity, x2 = -Infinity, y2 = -Infinity;
  const add = (x, y) => { x1 = Math.min(x1, x); y1 = Math.min(y1, y); x2 = Math.max(x2, x); y2 = Math.max(y2, y); };
  shapes.forEach((s) => { add(s.x, s.y); add(s.x + s.w, s.y + s.h); });
  labels.forEach((l) => {
    const half = (l.text.length * (l.size || 14) * 0.3) + 2;
    add(l.x - half, l.y - (l.size || 14) / 2); add(l.x + half, l.y + (l.size || 14) / 2);
  });
  return { x1, y1, x2, y2 };
};

const shapeSpan = (shapes) => {
  let x1 = Infinity, y1 = Infinity, x2 = -Infinity, y2 = -Infinity;
  shapes.forEach((s) => { x1 = Math.min(x1, s.x, s.x + s.w); x2 = Math.max(x2, s.x, s.x + s.w); y1 = Math.min(y1, s.y, s.y + s.h); y2 = Math.max(y2, s.y, s.y + s.h); });
  return x1 === Infinity ? null : { x1, y1, x2, y2, w: x2 - x1, h: y2 - y1, cx: (x1 + x2) / 2, cy: (y1 + y2) / 2 };
};

/** Natural (unscaled) outline of a drawing built from `data`. */
export function naturalSpan(type, data) {
  const builder = BUILDERS[type];
  return builder ? shapeSpan(builder(data).shapes) : null;
}

export { shapeSpan };

/**
 * Build the pieces for `type` from `data` (the sample data when omitted),
 * scaled to fit and centred in a W×H canvas. `index` offsets repeated
 * insertions slightly so they don't stack exactly. `size` is the preferred
 * scale (it's still shrunk to fit).
 *
 * To redraw an existing drawing with new data, pass `gid` (to keep its
 * group), `center` ({x, y}) and `ratio` (how much it had been scaled up or
 * down from its natural size): it lands in the same place at the same scale.
 */
export function buildTemplate(type, { data, W = 720, H = 400, index = 0, size = 1, gid, center, ratio } = {}) {
  const builder = BUILDERS[type];
  if (!builder) return { shapes: [], labels: [], g: null };
  const { shapes, labels } = builder(data || cloneData(DIAGRAM_TEMPLATES[type].defaultData));
  const b = bounds(shapes, labels);
  const bw = Math.max(1, b.x2 - b.x1), bh = Math.max(1, b.y2 - b.y1);
  const fit = Math.min((W - 60) / bw, (H - 60) / bh);
  let ox, oy, scale;
  if (center) {
    scale = Math.min(ratio || 1, fit);
    // centre on the outline (shapes) — that's what the old drawing's position was measured from
    const ss = shapeSpan(shapes) || { cx: (b.x1 + b.x2) / 2, cy: (b.y1 + b.y2) / 2 };
    ox = center.x - ss.cx * scale;
    oy = center.y - ss.cy * scale;
  } else {
    scale = Math.min(size, fit);
    const nudge = (index % 5) * 18;
    ox = (W - bw * scale) / 2 - b.x1 * scale + nudge;
    oy = (H - bh * scale) / 2 - b.y1 * scale + nudge;
  }
  const t = Date.now();
  const g = gid || `g${t.toString(36)}${Math.floor(Math.random() * 1e4).toString(36)}`;
  return {
    g,
    shapes: shapes.map((s, i) => ({ ...s, x: s.x * scale + ox, y: s.y * scale + oy, w: s.w * scale, h: s.h * scale, g, t: t + i })),
    labels: labels.map((l, i) => ({ ...l, x: l.x * scale + ox, y: l.y * scale + oy, size: Math.max(9, Math.round((l.size || 14) * Math.max(scale, 0.75))), g, t: t + shapes.length + i })),
  };
}

/**
 * Move a freshly built template off whatever is already on the canvas, into
 * a free area beside it (right, below, left, above — in that order). If it
 * doesn't fit at full size it is scaled down to fit the roomiest area, down
 * to a still-readable minimum; if even that doesn't fit it stays put (a
 * bigger canvas fixes that).
 */
export function avoidOverlap(built, existingShapes, existingLabels, { W = 720, H = 400, gap = 28 } = {}) {
  // outlines plus text, so a label hanging off the side counts as occupied space
  const span = (shapes, labels) => {
    if (!shapes.length && !labels.length) return null;
    const b = bounds(shapes, labels);
    return { x1: b.x1, y1: b.y1, x2: b.x2, y2: b.y2, w: b.x2 - b.x1, h: b.y2 - b.y1 };
  };
  const ex = span(existingShapes, existingLabels);
  const me = span(built.shapes, built.labels);
  if (!ex || !me) return built;
  const overlaps = me.x1 < ex.x2 + 4 && me.x2 > ex.x1 - 4 && me.y1 < ex.y2 + 4 && me.y2 > ex.y1 - 4;
  if (!overlaps) return built;
  const m = 10;
  const regions = [
    { x1: ex.x2 + gap, y1: m, x2: W - m, y2: H - m },
    { x1: m, y1: ex.y2 + gap, x2: W - m, y2: H - m },
    { x1: m, y1: m, x2: ex.x1 - gap, y2: H - m },
    { x1: m, y1: m, x2: W - m, y2: ex.y1 - gap },
  ].filter((r) => r.x2 - r.x1 > 60 && r.y2 - r.y1 > 60)
    .map((r) => ({ ...r, sc: Math.min(1, (r.x2 - r.x1) / me.w, (r.y2 - r.y1) / me.h) }));
  const pick = regions.find((r) => r.sc >= 0.999) || regions.reduce((best, r) => (!best || r.sc > best.sc ? r : best), null);
  if (!pick || pick.sc < 0.45) return built;
  const sc = pick.sc;
  const tx = pick.x1 + ((pick.x2 - pick.x1) - me.w * sc) / 2;
  const ty = pick.y1 + ((pick.y2 - pick.y1) - me.h * sc) / 2;
  const X = (v) => (v - me.x1) * sc + tx;
  const Y = (v) => (v - me.y1) * sc + ty;
  return {
    ...built,
    shapes: built.shapes.map((q) => ({ ...q, x: X(q.x), y: Y(q.y), w: q.w * sc, h: q.h * sc })),
    labels: built.labels.map((l) => ({ ...l, x: X(l.x), y: Y(l.y), size: sc >= 1 ? l.size : Math.max(9, Math.round(l.size * Math.max(sc, 0.75))) })),
  };
}
