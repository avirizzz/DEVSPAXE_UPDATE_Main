// What you can type in when stamping a Freestyle template: any number of
// elements, not just the sample's. Each spec says which fields the form
// shows, how to prefill them from the type's sample data (`initial`), and
// how to turn the typed text back into the data the drawing is built from
// (`build`, which throws an Error with a readable message on bad input).
//
// Pure functions — no React.

import { DIAGRAM_TEMPLATES, cloneData, INTERVAL_COLORS } from './templates.js';
import { parseGraph } from '../../lib/simulator.js';
import { simulateBstInsert, simulateUnionFind } from '../../lib/simulatorVariants.js';

// ── parsing helpers ───────────────────────────────────────────────────────
const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

function list(raw, { max = 30, noun = 'value', allowGaps = false } = {}) {
  let parts = String(raw ?? '').split(',').map((s) => s.trim());
  if (allowGaps) { while (parts.length && parts[parts.length - 1] === '') parts.pop(); } else parts = parts.filter(Boolean);
  if (!parts.length) throw new Error(`Add at least one ${noun} — separate them with commas.`);
  if (parts.length > max) throw new Error(`That's ${plural(parts.length, noun)} — the limit is ${max}.`);
  return parts;
}

function whole(raw, { min, max, label }) {
  const n = Number(String(raw ?? '').trim());
  if (!Number.isInteger(n) || n < min || n > max) throw new Error(`${label} must be a whole number from ${min} to ${max}.`);
  return n;
}

function pairs(raw, { max = 20, noun = 'pair' } = {}) {
  const out = String(raw ?? '').split(',').map((s) => s.trim()).filter(Boolean).map((p) => {
    const i = p.indexOf(':');
    if (i < 1) throw new Error(`"${p}" should look like key:value.`);
    return { key: p.slice(0, i).trim(), val: p.slice(i + 1).trim() };
  });
  if (out.length > max) throw new Error(`That's ${plural(out.length, noun)} — the limit is ${max}.`);
  return out;
}

const cellPairs = (raw, { rows, cols, noun }) => String(raw ?? '').split(/;/).map((s) => s.trim()).filter(Boolean).map((p) => {
  const m = p.match(/^(\d+)\s*[, ]\s*(\d+)$/);
  if (!m) throw new Error(`"${p}" should look like row,col (e.g. 2,3) — separate cells with ;`);
  const r = Number(m[1]), c = Number(m[2]);
  if (r >= rows || c >= cols) throw new Error(`${noun} cell ${r},${c} is outside the ${rows}×${cols} grid (rows 0–${rows - 1}, columns 0–${cols - 1}).`);
  return { r, c };
});

const joinList = (arr) => (arr || []).map((v) => (v == null ? '' : String(v))).join(', ');
const joinGrid = (cells) => (cells || []).map((r) => r.map((v) => (v === '' || v == null ? GRID_BLANK : v)).join(' ')).join('; ');
const joinPairs = (entries) => (entries || []).map((e) => `${e.key}:${e.val}`).join(', ');

const BLANK_NODE = ' '; // a tree node that exists but has no value yet (an empty entry would mean "no node")

// Positional cells: "a, , c" keeps the gap. `<key>__n` (the form's "cells"
// box) pads with empty cells — or on its own makes N empty ones.
function cells(p, key, { max = 30, noun = 'cell', blank = '' } = {}) {
  let parts = String(p[key] ?? '').split(',').map((x) => x.trim());
  while (parts.length && parts[parts.length - 1] === '') parts.pop();
  const rawN = String(p[`${key}__n`] ?? '').trim();
  const n = rawN === '' ? parts.length : whole(rawN, { min: 1, max, label: `Number of ${noun}s` });
  if (n === 0) throw new Error(`Type some values, or enter how many empty ${noun}s you want.`);
  if (parts.length > n) throw new Error(`You typed ${plural(parts.length, 'value')} but asked for ${plural(n, noun)} — raise the number or remove values.`);
  if (n > max) throw new Error(`That's ${plural(n, noun)} — the limit is ${max}.`);
  return Array.from({ length: n }, (_, i) => (parts[i] ? parts[i] : blank));
}

// Like cells(), but every filled cell must be a number. "_" also means blank.
function numberCells(p, key, opts) {
  const out = cells(p, key, opts).map((v) => (v === '_' ? '' : v));
  const bad = out.find((v) => v !== '' && !Number.isFinite(Number(v)));
  if (bad !== undefined) throw new Error(`"${bad}" isn't a number (leave a cell blank, or use _, to fill it in later).`);
  return out;
}

// Level-order tree nodes from the form: gaps = no node, "_" = an empty node.
function levelOrder(p, { max = 63 } = {}) {
  const rawN = String(p.nodes__n ?? '').trim();
  let parts = String(p.nodes ?? '').split(',').map((x) => x.trim());
  while (parts.length && parts[parts.length - 1] === '') parts.pop();
  const n = rawN === '' ? parts.length : whole(rawN, { min: 1, max, label: 'Number of nodes' });
  if (n === 0) throw new Error('Type some values, or enter how many nodes you want (they\'re empty until you fill them in).');
  if (parts.length > n) throw new Error(`You typed ${plural(parts.length, 'value')} but asked for ${plural(n, 'node')} — raise the number or remove values.`);
  if (n > max) throw new Error(`That's ${plural(n, 'node')} — the limit is ${max}.`);
  // with just a number, make a full tree of N empty nodes; typed values past the end of the list are filled in empty too
  const nodes = Array.from({ length: n }, (_, i) => { if (i < parts.length) return parts[i] === '_' ? BLANK_NODE : parts[i]; return rawN === '' ? '' : BLANK_NODE; });
  if (nodes[0] === '') throw new Error('The first value is the root — it can’t be empty (use _ to fill it in later).');
  return nodes;
}

// Tree slot labels (ref = level-order index) back into the form's text.
const syncTree = (params, labels, data) => {
  const byRef = new Map(labels.filter((l) => l.ref != null).map((l) => [l.ref, blankOut(l.text)]));
  const nodes = data.nodes.map((v, i) => (v === '' ? '' : byRef.get(i) || '_'));
  return { ...params, nodes: nodes.join(', '), nodes__n: String(nodes.length) };
};

const GRID_BLANK = '_'; // "_" in a grid means an empty cell
function gridCells(p, { maxRows = 20, maxCols = 20 } = {}) {
  const rows = String(p.cells ?? '').split(/;|\n/).map((r) => r.trim().split(/[\s,]+/).filter(Boolean));
  while (rows.length && rows[rows.length - 1].length === 0) rows.pop();
  const typedCols = Math.max(0, ...rows.map((r) => r.length));
  const R = String(p.rows ?? '').trim() === '' ? rows.length : whole(p.rows, { min: 1, max: maxRows, label: 'Rows' });
  const C = String(p.cols ?? '').trim() === '' ? typedCols : whole(p.cols, { min: 1, max: maxCols, label: 'Columns' });
  if (R === 0 || C === 0) throw new Error('Type some cells, or enter how many rows and columns of empty cells you want.');
  if (rows.length > R || typedCols > C) throw new Error(`You typed a ${rows.length}×${typedCols} grid but asked for ${R}×${C} — raise the size or trim the cells.`);
  if (R > maxRows || C > maxCols) throw new Error(`The limit is ${maxRows} rows and ${maxCols} columns.`);
  return Array.from({ length: R }, (_, r) => Array.from({ length: C }, (_, c) => { const v = rows[r]?.[c]; return v === undefined || v === GRID_BLANK ? '' : v; }));
}

const F = {
  // `count: true` adds a "cells" box beside the values for N empty cells
  list: (key, label, hint, extra = {}) => ({ key, label, type: 'list', hint, ...extra }),
  text: (key, label, hint, extra = {}) => ({ key, label, type: 'text', hint, ...extra }),
  num: (key, label, hint) => ({ key, label, type: 'number', hint }),
  select: (key, label, options) => ({ key, label, type: 'select', options }),
  bool: (key, label, hint) => ({ key, label, type: 'bool', hint }),
};

// ── specs ─────────────────────────────────────────────────────────────────
const blankOut = (v) => (String(v ?? '').trim() === '' ? '' : String(v).trim());

// After you type straight onto the drawing, mirror it back into the form's
// values so "Edit data" doesn't throw your text away.
const syncList = (key, count = true) => (params, labels) => ({ ...params, [key]: labels.map((l) => blankOut(l.text)).join(', '), ...(count ? { [`${key}__n`]: String(labels.length) } : {}) });

const itemsSpec = (label, hint, max = 30) => ({
  fields: [F.list('items', label, hint, { count: true, countNoun: 'cells' })],
  initial: (d) => ({ items: joinList(d.items), items__n: '' }),
  build: (p, d) => ({ ...d, items: cells(p, 'items', { max, noun: 'cell' }) }),
  syncSlots: syncList('items'),
});

const linkedSpec = {
  fields: [F.list('nodes', 'Node values', 'In order, head first — as many as you like', { count: true, countNoun: 'nodes' })],
  initial: (d) => ({ nodes: joinList(d.nodes.map((n) => n.val)), nodes__n: '' }),
  build: (p, d) => ({ ...d, nodes: cells(p, 'nodes', { max: 40, noun: 'node' }).map((val) => ({ val })) }),
  syncSlots: syncList('nodes'),
};

const letters = (i) => (i < 26 ? String.fromCharCode(65 + i) : `${String.fromCharCode(65 + (i % 26))}${Math.floor(i / 26)}`);

const graphSpec = {
  fields: [
    F.list('nodes', 'Nodes', 'Names, e.g. A, B, C — or leave blank and set a number', { count: true, countNoun: 'nodes' }),
    F.text('edges', 'Edges', 'A-B, A->C (one-way), B-D:5 (weight) — optional', { wide: true }),
  ],
  initial: (d) => ({ nodes: joinList(d.nodes), nodes__n: '', edges: d.edges }),
  build: (p, d) => {
    // blank names become A, B, C… (skipping any you already used)
    const used = new Set(String(p.nodes ?? '').split(',').map((x) => x.trim()).filter(Boolean));
    let next = 0;
    const nodes = cells(p, 'nodes', { max: 26, noun: 'node' }).map((v) => { if (v) return v; while (used.has(letters(next))) next += 1; const name = letters(next); used.add(name); return name; });
    if (new Set(nodes).size !== nodes.length) throw new Error('Node names must be different from each other.');
    const edges = String(p.edges ?? '').trim();
    const { errors } = parseGraph(nodes, edges, d.directed);
    if (errors.length) throw new Error(`Couldn't read ${errors.map((e) => `"${e}"`).join(', ')} — both ends must be nodes you listed.`);
    return { ...d, nodes, edges };
  },
  // editing a node's name on the drawing renames it in the form (and in the edges)
  syncSlots: (params, labels, data) => {
    const names = labels.map((l) => blankOut(l.text));
    const old = data.nodes;
    if (names.some((n) => !n) || new Set(names).size !== names.length || names.length !== old.length) return params;
    const rename = new Map(old.map((o, i) => [o, names[i]]));
    const edges = String(params.edges ?? '').split(',').map((raw) => {
      const m = raw.trim().match(/^(.+?)\s*(->|-)\s*([^:]+?)\s*(:.*)?$/);
      return m ? `${rename.get(m[1].trim()) ?? m[1].trim()}${m[2]}${rename.get(m[3].trim()) ?? m[3].trim()}${m[4] ?? ''}` : raw.trim();
    }).filter(Boolean).join(', ');
    return { ...params, nodes: names.join(', '), nodes__n: '', edges };
  },
};

const treeSpec = {
  fields: [F.list('nodes', 'Values, level by level', 'Left to right, top to bottom. Leave a gap for a missing child: 8, 3, 10, , 6. Use _ for a node you\'ll fill in later', { count: true, countNoun: 'nodes' })],
  initial: (d) => ({ nodes: joinList(d.nodes), nodes__n: '' }),
  build: (p, d) => ({ ...d, nodes: levelOrder(p) }),
  syncSlots: syncTree,
};


// Row-major slot texts back into the grid's text (blank cells as "_").
const syncGrid = (params, labels, data) => {
  const C = data.cols, R = data.rows;
  const rows = Array.from({ length: R }, (_, r) => labels.slice(r * C, (r + 1) * C).map((l) => blankOut(l.text) || GRID_BLANK).join(' '));
  return { ...params, cells: rows.join('; '), rows: String(R), cols: String(C) };
};

const gridFields = (hint) => [
  F.num('rows', 'Rows', 'blank = as typed below'),
  F.num('cols', 'Columns', 'blank = as typed below'),
  F.text('cells', 'Cells (optional)', hint, { wide: true, multiline: true }),
];

const rowOf = (n) => Array.from({ length: n }, (_, i) => i);

export const PARAM_SPECS = {
  array: itemsSpec('Values', 'Any number of values, separated by commas — long arrays wrap onto more rows', 96),
  stack: itemsSpec('Values, top first', 'The first one is the top of the stack', 20),
  queue: itemsSpec('Values, front first', 'The first one is the front of the queue'),
  deque: itemsSpec('Values, front first', 'First = front, last = back'),

  linkedlist: linkedSpec,
  dlinkedlist: linkedSpec,
  clinkedlist: linkedSpec,

  cqueue: {
    fields: [
      F.num('capacity', 'Slots', '2 to 24'),
      F.num('head', 'Head at slot', 'Where the oldest item sits (0 = first slot)'),
      F.list('items', 'Queued items, oldest first', 'They wrap around the ring from the head'),
    ],
    initial: (d) => {
      const cap = d.slots.length;
      return { capacity: String(cap), head: String(d.head), items: joinList(Array.from({ length: d.count }, (_, i) => d.slots[(d.head + i) % cap])) };
    },
    build: (p, d) => {
      const cap = whole(p.capacity, { min: 2, max: 24, label: 'Slots' });
      const head = whole(p.head, { min: 0, max: cap - 1, label: 'Head' });
      const raw = String(p.items ?? '').split(',').map((s) => s.trim()).filter(Boolean);
      if (raw.length > cap) throw new Error(`${plural(raw.length, 'item')} won't fit in ${cap} slots.`);
      const slots = Array(cap).fill('');
      raw.forEach((v, i) => { slots[(head + i) % cap] = v; });
      return { ...d, slots, head, count: raw.length, highlight: -1 };
    },
  },

  hashmap: {
    fields: [F.num('buckets', 'Buckets', '1 to 26'), F.text('pairs', 'Key:value pairs', 'name:alice, age:25 — as many as you like', { wide: true })],
    initial: (d) => ({ buckets: String(d.buckets), pairs: joinPairs(d.entries) }),
    build: (p, d) => ({ ...d, buckets: whole(p.buckets, { min: 1, max: 26, label: 'Buckets' }), entries: pairs(p.pairs, { max: 60 }) }),
  },
  hashprobe: {
    fields: [
      F.num('size', 'Table slots', '2 to 32'),
      F.select('probing', 'On a collision', [['linear', 'Try the next slot'], ['quadratic', 'Probe 1², 2², 3²…']]),
      F.text('pairs', 'Key:value pairs', 'cat:1, act:2 — anagrams collide', { wide: true }),
    ],
    initial: (d) => ({ size: String(d.size), probing: d.probing, pairs: joinPairs(d.entries) }),
    build: (p, d) => {
      const size = whole(p.size, { min: 2, max: 32, label: 'Table slots' });
      const entries = pairs(p.pairs, { max: 32 });
      if (entries.length > size) throw new Error(`${plural(entries.length, 'pair')} can’t fit in ${size} slots — add slots or remove pairs.`);
      return { ...d, size, probing: p.probing === 'quadratic' ? 'quadratic' : 'linear', entries };
    },
  },

  matrix: {
    fields: gridFields('Cells separated by spaces, rows by ; — e.g. 1 0 1; 0 1 0. Use _ for an empty cell, or leave this blank and set rows × columns'),
    initial: (d) => ({ rows: '', cols: '', cells: joinGrid(d.cells) }),
    build: (p, d) => { const g = gridCells(p); return { ...d, rows: g.length, cols: g[0].length, cells: g }; },
    syncSlots: syncGrid,
  },

  tree: treeSpec,
  bst: {
    fields: [
      F.select('mode', 'Build it by', [['insert', 'Inserting values in order'], ['shape', 'Placing nodes level by level']]),
      F.list('nodes', 'Values', 'Inserting: each value goes where a BST puts it (duplicates skipped). Level by level: left to right, a gap = no node, _ = empty node. Or just set a number for that many empty nodes', { count: true, countNoun: 'nodes' }),
    ],
    initial: (d) => ({ mode: 'insert', nodes: joinList(d.nodes.filter((v) => v !== '')), nodes__n: '' }),
    build: (p, d) => {
      if (p.mode === 'shape') return { ...d, nodes: levelOrder(p) };
      const typed = String(p.nodes ?? '').split(',').map((x) => x.trim()).filter(Boolean);
      const rawN = String(p.nodes__n ?? '').trim();
      const n = rawN === '' ? typed.length : whole(rawN, { min: 1, max: 63, label: 'Number of nodes' });
      if (!n) throw new Error('Type some values to insert, or enter how many empty nodes you want.');
      if (typed.length > n) throw new Error(`You typed ${plural(typed.length, 'value')} but asked for ${plural(n, 'node')} — raise the number or remove values.`);
      if (typed.length > 63) throw new Error('The limit is 63 nodes.');
      const bad = typed.find((v) => !Number.isFinite(Number(v)));
      if (bad !== undefined) throw new Error(`"${bad}" isn't a number.`);
      let nodes = [];
      for (const v of typed) nodes = simulateBstInsert({ nodes }, { value: String(Number(v)) }).at(-1).nodes;
      // the rest are empty nodes, filling the free spots nearest the root first
      const count = () => nodes.filter((v) => v !== '').length;
      for (let i = 0; count() < n && i < 63; i++) {
        if (nodes[i] && nodes[i] !== '') continue;
        if (i > 0 && !(nodes[(i - 1) >> 1] && nodes[(i - 1) >> 1] !== '')) continue;
        while (nodes.length <= i) nodes.push('');
        nodes[i] = BLANK_NODE;
      }
      if (count() < n) throw new Error(`Only ${count()} nodes fit within 6 levels.`);
      return { ...d, nodes };
    },
    // once you type on the drawing, the form switches to the drawn shape
    syncSlots: (params, labels, data) => ({ ...syncTree(params, labels, data), mode: 'shape' }),
  },
  heap: {
    fields: [
      F.list('values', 'Values', 'Numbers, in array order — or blank / _ for an empty node, or just set a number', { count: true, countNoun: 'nodes' }),
      F.select('kind', 'Kind', [['min', 'Min-heap'], ['max', 'Max-heap']]),
      F.bool('arrange', 'Arrange into a valid heap', 'Off draws them exactly as typed, even if invalid. Empty nodes stay at the end'),
    ],
    initial: (d) => ({ values: joinList(d.nodes), values__n: '', kind: d.kind, arrange: true }),
    build: (p, d) => {
      const kind = p.kind === 'max' ? 'max' : 'min';
      const raw = numberCells(p, 'values', { max: 63, noun: 'node' });
      let nodes = raw.filter((v) => v !== '').map(Number);
      if (p.arrange) {
        const better = (a, b) => (kind === 'min' ? a < b : a > b);
        const arr = [];
        nodes.forEach((v) => { arr.push(v); let i = arr.length - 1; while (i > 0) { const par = (i - 1) >> 1; if (!better(arr[i], arr[par])) break; [arr[i], arr[par]] = [arr[par], arr[i]]; i = par; } });
        nodes = [...arr.map(String), ...raw.filter((v) => v === '').map(() => BLANK_NODE)];
      } else {
        nodes = raw.map((v) => (v === '' ? BLANK_NODE : String(Number(v))));
      }
      return { ...d, kind, nodes };
    },
    // Text typed into a tree node or its array cell becomes that slot's value
    // (the other copy is redrawn to match); typing turns off rearranging so
    // nothing jumps around under you.
    syncSlots: (params, labels, data) => {
      const tree = new Map(labels.filter((l) => l.ref != null).map((l) => [l.ref, blankOut(l.text)]));
      const cellsText = labels.filter((l) => l.ref == null).map((l) => blankOut(l.text));
      const values = data.nodes.map((old, i) => {
        const was = old.trim();
        const t = tree.get(i) ?? was, c = cellsText[i] ?? was;
        return t !== was ? t : c;
      });
      return { ...params, values: values.map((v) => v || '_').join(', '), values__n: String(values.length), arrange: false };
    },
    rebuildOnSync: true,
  },
  trie: {
    fields: [F.list('words', 'Words', 'Any number, e.g. cat, car, dog')],
    initial: (d) => {
      const out = [];
      const walk = (n, prefix) => { const w = prefix + n.char; if (n.isWord) out.push(w); (n.children || []).forEach((c) => walk(c, w)); };
      (d.children || []).forEach((c) => walk(c, ''));
      return { words: out.join(', ') };
    },
    build: (p, d) => {
      const words = list(p.words, { max: 30, noun: 'word' }).map((w) => w.toLowerCase());
      if (words.some((w) => w.length > 16 || /\s/.test(w))) throw new Error('Words can be up to 16 letters, with no spaces.');
      const root = { children: [] };
      words.forEach((w) => {
        let node = root;
        [...w].forEach((ch, i) => {
          let next = node.children.find((c) => c.char === ch);
          if (!next) { next = { char: ch, isWord: false, children: [] }; node.children.push(next); }
          if (i === w.length - 1) next.isWord = true;
          node = next;
        });
      });
      return { ...d, children: root.children };
    },
  },
  segmenttree: {
    fields: [F.list('values', 'Array values', 'Numbers, up to 16 — blank or _ for one you\'ll fill in', { count: true, countNoun: 'values' }), F.select('op', 'Each node holds the', [['sum', 'sum'], ['min', 'minimum'], ['max', 'maximum']])],
    initial: (d) => ({ values: joinList(d.array), values__n: '', op: d.op }),
    build: (p, d) => ({ ...d, array: numberCells(p, 'values', { max: 16, noun: 'value' }), op: ['min', 'max'].includes(p.op) ? p.op : 'sum' }),
    // only the leaves are typed in; the rest are recomputed from them
    syncSlots: (params, labels, data) => {
      const byRef = new Map(labels.filter((l) => l.ref != null).map((l) => [l.ref, blankOut(l.text)]));
      const values = data.array.map((v, i) => byRef.get(i) ?? v);
      return { ...params, values: values.map((v) => v || '_').join(', '), values__n: String(values.length) };
    },
    rebuildOnSync: true,
  },
  recursiontree: {
    fields: [F.num('n', 'Compute fib(n)', '1 to 7'), F.bool('memo', 'Memoize', 'Repeated calls are cut off (dashed red) instead of recomputed')],
    initial: () => ({ n: '4', memo: true }),
    build: (p) => {
      const n = whole(p.n, { min: 1, max: 7, label: 'n' });
      const seen = new Set();
      const mk = (k, edge) => {
        const label = `fib(${k})`;
        if (p.memo && seen.has(k)) return { label, edge: 'backtrack', children: [] };
        seen.add(k);
        return { label, edge, children: k <= 1 ? [] : [mk(k - 1, 'forward'), mk(k - 2, 'forward')] };
      };
      return { tree: mk(n, undefined) };
    },
  },

  sorting: {
    fields: [F.list('values', 'Values', 'Numbers, up to 36 bars — blank or _ for an empty bar', { count: true, countNoun: 'bars' })],
    initial: (d) => ({ values: joinList(d.items), values__n: '' }),
    build: (p, d) => ({ ...d, items: numberCells(p, 'values', { max: 36, noun: 'bar' }).map((v) => (v === '' ? '' : Math.max(0, Number(v)))), comparing: [], sorted: [], pivot: -1 }),
    syncSlots: (params, labels) => ({ ...params, values: labels.map((l) => blankOut(l.text) || '_').join(', '), values__n: String(labels.length) }),
    rebuildOnSync: true, // bar heights follow the numbers
  },
  binarysearch: {
    fields: [F.list('values', 'Sorted values', 'Put in order for you if they aren’t — or leave cells blank to fill in', { count: true, countNoun: 'cells' })],
    initial: (d) => ({ values: joinList(d.items), values__n: '' }),
    build: (p, d) => {
      let items = cells(p, 'values', { max: 64, noun: 'cell' }).map((v) => (v === '_' ? '' : v));
      // sorted only once every cell is filled — numbers numerically, words alphabetically
      if (items.every((v) => v !== '')) {
        items = items.every((v) => Number.isFinite(Number(v))) ? [...items].sort((a, b) => a - b) : [...items].sort((a, b) => a.localeCompare(b));
      }
      return { ...d, items, left: 0, right: items.length - 1, mid: Math.floor((items.length - 1) / 2) };
    },
    syncSlots: syncList('values'),
  },
  twopointers: {
    fields: [F.list('values', 'Values', 'Any number — or leave blank and set a number of cells', { count: true, countNoun: 'cells' }), F.num('left', 'Left pointer at', 'Index, 0 = first'), F.num('right', 'Right pointer at', 'Index, blank = the last')],
    initial: (d) => ({ values: joinList(d.items), values__n: '', left: String(d.left), right: String(d.right) }),
    build: (p, d) => {
      const items = cells(p, 'values', { max: 64, noun: 'cell' });
      const left = whole(p.left, { min: 0, max: items.length - 1, label: 'Left pointer' });
      const right = String(p.right ?? '').trim() === '' ? items.length - 1 : whole(p.right, { min: 0, max: items.length - 1, label: 'Right pointer' });
      return { ...d, items, left, right };
    },
    syncSlots: syncList('values'),
  },
  slidingwindow: {
    fields: [F.list('values', 'Values', 'Any number — or leave blank and set a number of cells', { count: true, countNoun: 'cells' }), F.num('start', 'Window starts at', 'Index, 0 = first'), F.num('size', 'Window size', 'How many cells')],
    initial: (d) => ({ values: joinList(d.items), values__n: '', start: String(d.windowStart), size: String(d.windowEnd - d.windowStart + 1) }),
    build: (p, d) => {
      const items = cells(p, 'values', { max: 64, noun: 'cell' });
      const start = whole(p.start, { min: 0, max: items.length - 1, label: 'Window start' });
      const size = whole(p.size, { min: 1, max: items.length - start, label: 'Window size' });
      return { ...d, items, windowStart: start, windowEnd: start + size - 1 };
    },
    syncSlots: syncList('values'),
  },
  intervals: {
    fields: [F.list('ranges', 'Intervals', 'start-end, separated by commas — e.g. 1-4, 3-6, 8-10')],
    initial: (d) => ({ ranges: d.intervals.map((i) => `${i.start}-${i.end}`).join(', ') }),
    build: (p, d) => {
      const intervals = list(p.ranges, { max: 20, noun: 'interval' }).map((r, i) => {
        const m = r.match(/^(-?\d+(?:\.\d+)?)\s*(?:to|\.\.|–|-)\s*(-?\d+(?:\.\d+)?)$/);
        if (!m) throw new Error(`"${r}" should look like 1-4 (start-end).`);
        const a = Number(m[1]), b = Number(m[2]);
        return { start: Math.min(a, b), end: Math.max(a, b), label: String.fromCharCode(65 + (i % 26)), color: INTERVAL_COLORS[i % INTERVAL_COLORS.length] };
      });
      return { ...d, minVal: Math.floor(Math.min(...intervals.map((i) => i.start))), maxVal: Math.max(Math.ceil(Math.max(...intervals.map((i) => i.end))), Math.floor(Math.min(...intervals.map((i) => i.start))) + 1), intervals };
    },
  },
  dptable: {
    fields: gridFields('Cells separated by spaces, rows by ; — use _ for an empty cell, or leave this blank and set rows × columns'),
    initial: (d) => ({ rows: '', cols: '', cells: joinGrid(d.cells) }),
    build: (p, d) => {
      const g = gridCells(p);
      return { ...d, rows: g.length, cols: g[0].length, cells: g, arrows: (d.arrows || []).filter((a) => a.toR < g.length && a.toC < g[0].length && a.fromR < g.length && a.fromC < g[0].length) };
    },
    syncSlots: syncGrid,
  },
  pathfinding: {
    fields: [
      F.num('rows', 'Rows', '2 to 30'), F.num('cols', 'Columns', '2 to 40'),
      F.text('walls', 'Walls', 'row,col cells separated by ; — e.g. 1,1; 1,2; 3,4', { wide: true }),
      F.text('mud', 'Mud (optional)', 'Same format', { wide: true }),
    ],
    initial: (d) => ({ rows: String(d.rows), cols: String(d.cols), walls: d.walls.map((w) => `${w.r},${w.c}`).join('; '), mud: (d.mud || []).map((w) => `${w.r},${w.c}`).join('; ') }),
    build: (p, d) => {
      const rows = whole(p.rows, { min: 2, max: 30, label: 'Rows' }), cols = whole(p.cols, { min: 2, max: 40, label: 'Columns' });
      const start = { r: 0, c: 0 }, end = { r: rows - 1, c: cols - 1 };
      const notSE = (c) => !(c.r === start.r && c.c === start.c) && !(c.r === end.r && c.c === end.c);
      return { ...d, rows, cols, start, end, walls: cellPairs(p.walls, { rows, cols, noun: 'Wall' }).filter(notSE), mud: cellPairs(p.mud, { rows, cols, noun: 'Mud' }).filter(notSE), path: [], visited: [], route: [] };
    },
  },
  unionfind: {
    fields: [F.num('n', 'Elements', '2 to 32, numbered from 0'), F.text('unions', 'Unions to apply', 'a-b pairs — e.g. 0-1, 2-3, 1-3 (blank = all separate)', { wide: true })],
    initial: (d) => ({ n: String(d.parent.length), unions: '0-2, 4-5, 1-4' }),
    build: (p, d) => {
      const n = whole(p.n, { min: 2, max: 32, label: 'Elements' });
      const ops = String(p.unions ?? '').split(',').map((s) => s.trim()).filter(Boolean).map((u) => {
        const m = u.match(/^(\d+)\s*[-,\s]\s*(\d+)$/);
        if (!m) throw new Error(`"${u}" should look like 0-1.`);
        return `union ${m[1]} ${m[2]}`;
      });
      const base = { parent: rowOf(n), rank: rowOf(n).map(() => 0), compress: true, byRank: true };
      if (!ops.length) return { ...d, ...base, highlight: [] };
      const last = simulateUnionFind(base, { ops: ops.join(',') }).at(-1);
      return { ...d, parent: last.parent, rank: last.rank, highlight: [] };
    },
  },
};
['digraph', 'wgraph', 'wdigraph', 'dag'].forEach((t) => { PARAM_SPECS[t] = graphSpec; });
PARAM_SPECS.graph = graphSpec;

// A graph's nodes might not be unique in a sample; everything else is plain.
export const hasParams = (type) => !!PARAM_SPECS[type];

/** The form's starting values for `type`, taken from its sample data. */
export function defaultParams(type) {
  const spec = PARAM_SPECS[type];
  return spec ? spec.initial(cloneData(DIAGRAM_TEMPLATES[type].defaultData)) : {};
}

/** Typed form values → the data the drawing is built from (throws on bad input). */
export function paramsToData(type, params) {
  const spec = PARAM_SPECS[type];
  if (!spec) throw new Error('This template has no inputs.');
  return spec.build(params, cloneData(DIAGRAM_TEMPLATES[type].defaultData));
}

/**
 * After text on the drawing is edited, mirror it back into the template's
 * stored form values so "Edit data" shows (and keeps) what's drawn. `labels`
 * are the group's value labels in drawing order. Returns the new params, or
 * the old ones when this template can't be mirrored.
 */
export function syncParams(type, params, labels) {
  const spec = PARAM_SPECS[type];
  if (!spec?.syncSlots) return params;
  try {
    const next = spec.syncSlots(params, labels, paramsToData(type, params));
    // a value the template can't take (a word in a number-only cell) keeps the old inputs
    if (spec.rebuildOnSync) paramsToData(type, next);
    return next;
  } catch { return params; }
}

/** Whether editing a value on the drawing should redraw it (derived parts like bar heights or sums). */
export const rebuildsOnSync = (type) => !!PARAM_SPECS[type]?.rebuildOnSync;
