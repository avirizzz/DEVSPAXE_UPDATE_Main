// Simulations for the data-structure variants: more graph algorithms, BST,
// deque, circular queue, open-addressing hash table and union-find.
// Same contract as simulator.js — pure functions returning snapshot lists
// (each with a `caption`), throwing an Error with a readable message on
// invalid input.

import { parseGraph } from './simulator.js';

// ============================================================================
// GRAPH — topological sort, cycle detection, Prim, Kruskal
// ============================================================================

const graphBase = (data) => ({ nodes: data.nodes, edges: data.edges, directed: data.directed, positions: data.positions, view: data.view });
const ekey = (e) => `${e.from}|${e.to}`;
const edgeLabel = (e) => `${e.from}${e.directed ? '→' : '–'}${e.to}`;

export function simulateGraphAdvanced(data, { algorithm, start }) {
  const nodes = (data.nodes || []).filter(Boolean);
  if (!nodes.length) throw new Error('Add some nodes first.');
  const { edges } = parseGraph(nodes, data.edges, data.directed);
  const base = graphBase(data);
  const snaps = [];
  const push = (caption, state) => snaps.push({ ...base, visited: [], current: null, frontier: [], treeEdges: [], rejected: [], considering: null, dist: null, ...state, caption });

  // ── topological sort (Kahn) ──
  if (algorithm === 'topo') {
    if (!edges.length) throw new Error('Add some directed edges first.');
    if (edges.some((e) => !e.directed)) throw new Error('Topological sort needs a directed graph — switch the graph to Directed, or write edges as A->B.');
    const indeg = Object.fromEntries(nodes.map((n) => [n, 0]));
    edges.forEach((e) => { indeg[e.to] += 1; });
    const label = () => Object.fromEntries(nodes.map((n) => [n, `in ${indeg[n]}`]));
    const queue = nodes.filter((n) => indeg[n] === 0).sort();
    const order = [];
    push(`In-degree = number of edges pointing at a node. Start with the nodes nobody points to: ${queue.join(', ') || 'none'}`, { frontier: [...queue], dist: label() });
    while (queue.length) {
      const u = queue.shift();
      order.push(u);
      const freed = [];
      edges.filter((e) => e.from === u).forEach((e) => {
        indeg[e.to] -= 1;
        if (indeg[e.to] === 0) { queue.push(e.to); freed.push(e.to); }
      });
      queue.sort();
      push(`Take ${u}${freed.length ? ` — it frees ${freed.join(', ')}` : ' — nothing new becomes free'}. Order so far: ${order.join(' → ')}`, {
        visited: [...order], current: u, frontier: [...queue], dist: label(),
        treeEdges: edges.filter((e) => order.includes(e.from)).map(ekey),
      });
    }
    if (order.length < nodes.length) {
      const stuck = nodes.filter((n) => !order.includes(n));
      push(`Stuck: ${stuck.join(', ')} never reach in-degree 0 — the graph has a cycle, so no topological order exists`, { visited: [...order], frontier: stuck, dist: label() });
    } else {
      push(`Topological order: ${order.join(' → ')}`, { visited: order, dist: Object.fromEntries(order.map((n, i) => [n, `#${i + 1}`])) });
    }
    return snaps;
  }

  // ── cycle detection ──
  if (algorithm === 'cycle') {
    const out = new Map(nodes.map((n) => [n, []]));
    edges.forEach((e) => {
      out.get(e.from).push({ to: e.to, edge: e });
      if (!e.directed) out.get(e.to).push({ to: e.from, edge: e });
    });
    out.forEach((l) => l.sort((a, b) => a.to.localeCompare(b.to)));
    const state = new Map(nodes.map((n) => [n, 0])); // 0 new, 1 on stack, 2 done
    const stack = [];
    const finished = [];
    const used = [];
    let cycle = null;
    push(`Depth-first search, remembering which nodes are on the current path (grey). Reaching a grey node again means a cycle.`, {});

    const visit = (u, viaEdge) => {
      state.set(u, 1);
      stack.push(u);
      push(`Enter ${u}. Current path: ${stack.join(' → ')}`, { visited: [...finished, ...stack], current: u, frontier: [...stack], treeEdges: [...used] });
      for (const { to, edge } of out.get(u)) {
        if (cycle) return;
        if (!edge.directed && edge === viaEdge) continue; // don't walk straight back along the same undirected edge
        if (state.get(to) === 1) {
          const at = stack.indexOf(to);
          const nodesInCycle = stack.slice(at);
          cycle = nodesInCycle;
          push(`${u} → ${to}: ${to} is already on the path — cycle ${[...nodesInCycle, to].join(' → ')}`, {
            visited: nodesInCycle, current: to,
            treeEdges: [...nodesInCycle.map((n, i) => `${n}|${nodesInCycle[(i + 1) % nodesInCycle.length]}`)],
          });
          return;
        }
        if (state.get(to) === 0) { used.push(`${u}|${to}`); visit(to, edge); }
      }
      if (cycle) return;
      stack.pop();
      state.set(u, 2);
      finished.push(u);
      push(`Done with ${u} — back out`, { visited: [...finished, ...stack], current: stack[stack.length - 1] ?? null, frontier: [...stack], treeEdges: [...used] });
    };
    for (const n of nodes) { if (state.get(n) === 0 && !cycle) visit(n, null); }
    if (!cycle) push(data.directed ? 'No cycle found — this directed graph is a DAG' : 'No cycle found — this graph is a forest (a tree if connected)', { visited: nodes, treeEdges: [...used] });
    return snaps;
  }

  // ── minimum spanning tree ──
  if (algorithm === 'prim' || algorithm === 'kruskal') {
    if (edges.some((e) => e.directed)) throw new Error('Spanning trees need an undirected graph — switch the graph to Undirected.');
    if (!edges.length) throw new Error('Add some weighted edges first (e.g. A-B:4).');
    const total = (list) => list.reduce((s, e) => s + e.weight, 0);

    if (algorithm === 'prim') {
      if (!nodes.includes(start)) throw new Error(`Pick a start node that exists (${nodes.join(', ')}).`);
      const inTree = new Set([start]);
      const chosen = [];
      const rejected = [];
      push(`Prim from ${start}: repeatedly add the cheapest edge that reaches a new node`, { visited: [start], current: start });
      for (;;) {
        const crossing = edges.filter((e) => inTree.has(e.from) !== inTree.has(e.to));
        if (!crossing.length) break;
        const best = crossing.reduce((a, b) => (b.weight < a.weight ? b : a));
        const next = inTree.has(best.from) ? best.to : best.from;
        // edges between two nodes already in the tree can never be used
        edges.forEach((e) => { if (inTree.has(e.from) && inTree.has(e.to) && !chosen.includes(e) && !rejected.includes(e)) rejected.push(e); });
        inTree.add(next);
        chosen.push(best);
        push(`Cheapest edge leaving the tree: ${edgeLabel(best)} (${best.weight}) — add ${next}. Total ${total(chosen)}`, {
          visited: [...inTree], current: next, treeEdges: chosen.map(ekey), considering: ekey(best), rejected: rejected.map(ekey),
        });
      }
      push(inTree.size < nodes.length
        ? `Graph is disconnected — Prim only spans ${start}'s component (${[...inTree].join(', ')}), total ${total(chosen)}`
        : `Minimum spanning tree: ${chosen.length} edges, total weight ${total(chosen)}`, { visited: [...inTree], treeEdges: chosen.map(ekey) });
      return snaps;
    }

    // Kruskal
    const parent = Object.fromEntries(nodes.map((n) => [n, n]));
    const find = (x) => { while (parent[x] !== x) x = parent[x]; return x; };
    const sets = () => Object.fromEntries(nodes.map((n) => [n, find(n)]));
    const sorted = [...edges].sort((a, b) => a.weight - b.weight);
    const chosen = [];
    const rejected = [];
    push(`Kruskal: sort edges by weight (${sorted.map((e) => `${edgeLabel(e)}:${e.weight}`).join(', ')}), then keep an edge unless it joins two nodes already connected. Labels show each node's group.`, { dist: sets() });
    for (const e of sorted) {
      const ra = find(e.from), rb = find(e.to);
      if (ra === rb) {
        rejected.push(e);
        push(`${edgeLabel(e)} (${e.weight}): ${e.from} and ${e.to} are already connected — would make a cycle, skip`, { treeEdges: chosen.map(ekey), rejected: rejected.map(ekey), considering: ekey(e), dist: sets(), visited: nodes.filter((n) => chosen.some((c) => c.from === n || c.to === n)) });
      } else {
        parent[rb] = ra;
        chosen.push(e);
        push(`${edgeLabel(e)} (${e.weight}): joins two separate groups — keep it. Total ${total(chosen)}`, { treeEdges: chosen.map(ekey), rejected: rejected.map(ekey), considering: ekey(e), dist: sets(), visited: nodes.filter((n) => chosen.some((c) => c.from === n || c.to === n)) });
      }
      if (chosen.length === nodes.length - 1) break;
    }
    push(chosen.length < nodes.length - 1
      ? `Graph is disconnected — a spanning forest of ${chosen.length} edges, total ${total(chosen)}`
      : `Minimum spanning tree: ${chosen.length} edges, total weight ${total(chosen)}`, { treeEdges: chosen.map(ekey), rejected: rejected.map(ekey), dist: sets(), visited: nodes });
    return snaps;
  }

  throw new Error(`Unknown algorithm "${algorithm}".`);
}

// ============================================================================
// BINARY SEARCH TREE (stored level-order: children of i are 2i+1, 2i+2)
// ============================================================================

const present = (v) => v !== '' && v != null;
const BST_MAX_INDEX = 62; // depth 5

function bstNum(raw, what = 'value') {
  const n = Number(String(raw).trim());
  if (String(raw).trim() === '' || !Number.isFinite(n)) throw new Error(`Enter a number to ${what}.`);
  return n;
}

const trimEnd = (arr) => { const a = [...arr]; while (a.length && !present(a[a.length - 1])) a.pop(); return a; };

/** Index of the first node that breaks the BST rule, or -1. */
export function bstViolation(nodes) {
  const check = (i, lo, hi) => {
    if (i >= nodes.length || !present(nodes[i])) return -1;
    const v = Number(nodes[i]);
    if (!Number.isFinite(v)) return i;
    if (v <= lo || v >= hi) return i;
    const l = check(2 * i + 1, lo, v);
    return l >= 0 ? l : check(2 * i + 2, v, hi);
  };
  return check(0, -Infinity, Infinity);
}

function bstWalk(nodes, value) {
  // returns the path of indices visited and where the walk ended
  const path = [];
  let i = 0;
  while (i < nodes.length && present(nodes[i])) {
    path.push(i);
    const here = Number(nodes[i]);
    if (value === here) return { path, found: i, slot: -1 };
    i = value < here ? 2 * i + 1 : 2 * i + 2;
  }
  return { path, found: -1, slot: i };
}

const bstBase = (nodes) => ({ nodes: trimEnd(nodes), visited: [], currentNode: -1 });

function assertBst(nodes) {
  const bad = bstViolation(nodes);
  if (bad >= 0) throw new Error(`This isn't a valid search tree (node ${nodes[bad]} is on the wrong side) — fix it first.`);
}

export function simulateBstInsert(data, { value }) {
  const nodes = [...(data.nodes || [])];
  const v = bstNum(value, 'insert');
  assertBst(nodes);
  const snaps = [{ ...bstBase(nodes), caption: `Insert ${v}: at each node go left if smaller, right if larger` }];
  if (!nodes.some(present)) {
    snaps.push({ ...bstBase([String(v)]), currentNode: 0, caption: `The tree is empty — ${v} becomes the root` });
    return snaps;
  }
  const { path, found, slot } = bstWalk(nodes, v);
  path.forEach((idx, k) => {
    const here = Number(nodes[idx]);
    if (idx === found) return;
    snaps.push({ ...bstBase(nodes), visited: path.slice(0, k), currentNode: idx, caption: `${v} ${v < here ? '<' : '>'} ${here} → go ${v < here ? 'left' : 'right'}` });
  });
  if (found >= 0) {
    snaps.push({ ...bstBase(nodes), visited: path.slice(0, -1), currentNode: found, caption: `${v} is already in the tree — a BST doesn't store duplicates` });
    return snaps;
  }
  if (slot > BST_MAX_INDEX) throw new Error('That would make the tree deeper than 6 levels — too tall to draw. Try a more balanced value.');
  while (nodes.length <= slot) nodes.push('');
  nodes[slot] = String(v);
  const parent = Math.floor((slot - 1) / 2);
  snaps.push({ ...bstBase(nodes), visited: path, currentNode: slot, caption: `Empty spot found — insert ${v} as the ${slot % 2 === 1 ? 'left' : 'right'} child of ${nodes[parent]}` });
  return snaps;
}

export function simulateBstSearch(data, { value }) {
  const nodes = [...(data.nodes || [])];
  const v = bstNum(value, 'search for');
  assertBst(nodes);
  const snaps = [{ ...bstBase(nodes), caption: `Search for ${v}: compare, then go left (smaller) or right (larger)` }];
  const { path, found } = bstWalk(nodes, v);
  path.forEach((idx, k) => {
    const here = Number(nodes[idx]);
    snaps.push({
      ...bstBase(nodes), visited: path.slice(0, k), currentNode: idx,
      caption: idx === found ? `${v} = ${here} — found it after ${k + 1} comparison${k ? 's' : ''}` : `${v} ${v < here ? '<' : '>'} ${here} → go ${v < here ? 'left' : 'right'}`,
    });
  });
  if (found < 0) snaps.push({ ...bstBase(nodes), visited: path, caption: `Reached an empty spot — ${v} is not in the tree (${path.length} comparison${path.length === 1 ? '' : 's'})` });
  return snaps;
}

// nested form for delete
const toNested = (nodes, i = 0) => (i < nodes.length && present(nodes[i]) ? { v: Number(nodes[i]), l: toNested(nodes, 2 * i + 1), r: toNested(nodes, 2 * i + 2) } : null);
function fromNested(root) {
  const out = [];
  const place = (n, i) => { if (!n) return; while (out.length <= i) out.push(''); out[i] = String(n.v); place(n.l, 2 * i + 1); place(n.r, 2 * i + 2); };
  place(root, 0);
  return out;
}

export function simulateBstDelete(data, { value }) {
  const nodes = [...(data.nodes || [])];
  const v = bstNum(value, 'delete');
  assertBst(nodes);
  const snaps = [{ ...bstBase(nodes), caption: `Delete ${v}: first find it` }];
  const { path, found } = bstWalk(nodes, v);
  path.forEach((idx, k) => {
    const here = Number(nodes[idx]);
    snaps.push({ ...bstBase(nodes), visited: path.slice(0, k), currentNode: idx, caption: idx === found ? `Found ${v}` : `${v} ${v < here ? '<' : '>'} ${here} → go ${v < here ? 'left' : 'right'}` });
  });
  if (found < 0) { snaps.push({ ...bstBase(nodes), visited: path, caption: `${v} isn't in the tree — nothing to delete` }); return snaps; }

  const root = toNested(nodes);
  let note;
  const del = (n, target) => {
    if (!n) return null;
    if (target < n.v) return { ...n, l: del(n.l, target) };
    if (target > n.v) return { ...n, r: del(n.r, target) };
    if (!n.l && !n.r) { note = `${v} is a leaf — just remove it`; return null; }
    if (!n.l) { note = `${v} has only a right child — that child takes its place`; return n.r; }
    if (!n.r) { note = `${v} has only a left child — that child takes its place`; return n.l; }
    let s = n.r;
    while (s.l) s = s.l;
    note = `${v} has two children — replace it with its in-order successor ${s.v} (the smallest value on its right), then remove that successor`;
    return { v: s.v, l: n.l, r: del(n.r, s.v) };
  };
  const next = fromNested(del(root, v));
  snaps.push({ ...bstBase(nodes), visited: path.slice(0, -1), currentNode: found, caption: note });
  snaps.push({ ...bstBase(next), caption: `Deleted ${v}` });
  return snaps;
}

// ============================================================================
// DEQUE
// ============================================================================

export function simulateDequeOps(data, { ops }) {
  let items = [...(data.items || [])];
  const snaps = [{ items: [...items], highlight: [], caption: 'Start' }];
  const list = String(ops || '').split(',').map((s) => s.trim()).filter(Boolean);
  if (!list.length) throw new Error('Type some operations, e.g. "pushfront 1, pushback 2, popfront".');
  if (list.length > 40) throw new Error('Too many operations (max 40).');
  for (const raw of list) {
    const [cmdRaw, ...rest] = raw.split(/\s+/);
    const cmd = cmdRaw.toLowerCase().replace(/[_-]/g, '');
    const val = rest.join(' ');
    if (['pushfront', 'addfront', 'addfirst', 'appendleft'].includes(cmd)) {
      if (!val) throw new Error(`"${raw}" needs a value.`);
      items = [val, ...items];
      snaps.push({ items: [...items], highlight: [0], caption: `push_front(${val}) — added at the front` });
    } else if (['pushback', 'addback', 'addlast', 'append', 'enqueue', 'push'].includes(cmd)) {
      if (!val) throw new Error(`"${raw}" needs a value.`);
      items = [...items, val];
      snaps.push({ items: [...items], highlight: [items.length - 1], caption: `push_back(${val}) — added at the back` });
    } else if (['popfront', 'removefront', 'removefirst', 'popleft', 'dequeue'].includes(cmd)) {
      if (!items.length) { snaps.push({ items: [], highlight: [], caption: 'pop_front() on an empty deque — nothing to remove' }); continue; }
      const [gone, ...left] = items;
      snaps.push({ items: [...items], highlight: [0], caption: `pop_front() — removing ${gone}` });
      items = left;
      snaps.push({ items: [...items], highlight: [], caption: `Removed ${gone} from the front` });
    } else if (['popback', 'removeback', 'removelast', 'pop'].includes(cmd)) {
      if (!items.length) { snaps.push({ items: [], highlight: [], caption: 'pop_back() on an empty deque — nothing to remove' }); continue; }
      const gone = items[items.length - 1];
      snaps.push({ items: [...items], highlight: [items.length - 1], caption: `pop_back() — removing ${gone}` });
      items = items.slice(0, -1);
      snaps.push({ items: [...items], highlight: [], caption: `Removed ${gone} from the back` });
    } else if (['peekfront', 'front'].includes(cmd)) {
      snaps.push({ items: [...items], highlight: items.length ? [0] : [], caption: items.length ? `front() = ${items[0]}` : 'front() on an empty deque' });
    } else if (['peekback', 'back'].includes(cmd)) {
      snaps.push({ items: [...items], highlight: items.length ? [items.length - 1] : [], caption: items.length ? `back() = ${items[items.length - 1]}` : 'back() on an empty deque' });
    } else {
      throw new Error(`Unknown operation "${raw}". Use pushfront, pushback, popfront, popback, front, back.`);
    }
  }
  return snaps;
}

// ============================================================================
// CIRCULAR QUEUE (ring buffer)
// ============================================================================

export function simulateCircularQueueOps(data, { ops }) {
  const cap = (data.slots || []).length;
  if (cap < 2) throw new Error('Give the queue at least 2 slots.');
  let slots = [...data.slots];
  let head = ((data.head ?? 0) % cap + cap) % cap;
  let count = Math.min(data.count ?? 0, cap);
  const snap = (caption, highlight = -1) => ({ slots: [...slots], head, count, highlight, caption });
  const snaps = [snap(`Capacity ${cap}. head = ${head}, tail = (head + count) mod ${cap} = ${(head + count) % cap}`)];
  const list = String(ops || '').split(',').map((s) => s.trim()).filter(Boolean);
  if (!list.length) throw new Error('Type some operations, e.g. "enqueue 5, enqueue 6, dequeue".');
  if (list.length > 40) throw new Error('Too many operations (max 40).');
  for (const raw of list) {
    const [cmdRaw, ...rest] = raw.split(/\s+/);
    const cmd = cmdRaw.toLowerCase();
    const val = rest.join(' ');
    if (cmd === 'enqueue' || cmd === 'push') {
      if (!val) throw new Error(`"${raw}" needs a value.`);
      if (count === cap) { snaps.push(snap(`enqueue(${val}): queue is FULL (${count} of ${cap}) — rejected`)); continue; }
      const tail = (head + count) % cap;
      slots[tail] = val;
      count += 1;
      snaps.push(snap(`enqueue(${val}) → write at tail index ${tail}${tail < head ? ' (wrapped around the end)' : ''}`, tail));
    } else if (cmd === 'dequeue' || cmd === 'pop') {
      if (count === 0) { snaps.push(snap('dequeue(): queue is EMPTY — nothing to remove')); continue; }
      const gone = slots[head];
      snaps.push(snap(`dequeue() → read ${gone} at head index ${head}`, head));
      slots[head] = '';
      head = (head + 1) % cap;
      count -= 1;
      snaps.push(snap(`head moves to ${head}${head === 0 ? ' (wrapped back to the start)' : ''}. ${count} left`, -1));
    } else {
      throw new Error(`Unknown operation "${raw}". Use enqueue and dequeue.`);
    }
  }
  return snaps;
}

// ============================================================================
// HASH TABLE — open addressing
// ============================================================================

const hashOf = (key, size) => [...String(key)].reduce((s, ch) => s + ch.charCodeAt(0), 0) % size;
const probeAt = (home, i, size, mode) => (mode === 'quadratic' ? (home + i * i) % size : (home + i) % size);

/** Place entries in order, probing past occupied slots. */
export function placeEntries(data) {
  const size = Math.max(2, data.size || 7);
  const mode = data.probing === 'quadratic' ? 'quadratic' : 'linear';
  const slots = Array(size).fill(null);
  const placed = [];
  for (const e of data.entries || []) {
    if (e.key === '' || e.key == null) continue;
    const home = hashOf(e.key, size);
    let at = -1, probes = 0;
    for (let i = 0; i < size; i++) {
      const s = probeAt(home, i, size, mode);
      probes = i + 1;
      if (slots[s] === null) { at = s; break; }
    }
    if (at >= 0) { slots[at] = { key: e.key, val: e.val, home, probes }; placed.push(at); } else placed.push(-1);
  }
  return { slots, size, mode };
}

export function simulateHashProbe(data, { operation = 'insert', key, val }) {
  if (key === '' || key == null) throw new Error('Enter a key.');
  const size = Math.max(2, data.size || 7);
  const mode = data.probing === 'quadratic' ? 'quadratic' : 'linear';
  const { slots } = placeEntries(data);
  const home = hashOf(key, size);
  const view = (extra) => ({ ...data, entries: data.entries, probeSlots: [], ...extra });
  const snaps = [view({ caption: `hash("${key}") = (sum of character codes) mod ${size} = ${home}. ${mode === 'linear' ? 'On a collision try the next slot' : 'On a collision try home + 1², + 2², …'}` })];
  const tried = [];
  for (let i = 0; i < size; i++) {
    const s = probeAt(home, i, size, mode);
    tried.push(s);
    const occupant = slots[s];
    if (operation === 'search') {
      if (occupant && occupant.key === key) { snaps.push(view({ probeSlots: [...tried], found: s, caption: `Slot ${s} holds "${key}" — found after ${i + 1} probe${i ? 's' : ''}` })); return snaps; }
      if (!occupant) { snaps.push(view({ probeSlots: [...tried], caption: `Slot ${s} is empty — "${key}" isn't in the table (an empty slot ends the search)` })); return snaps; }
      snaps.push(view({ probeSlots: [...tried], caption: `Slot ${s} holds "${occupant.key}", not "${key}" — probe on` }));
    } else {
      if (occupant && occupant.key === key) { snaps.push(view({ probeSlots: [...tried], found: s, caption: `Slot ${s} already holds "${key}" — update its value instead` })); return snaps; }
      if (!occupant) {
        snaps.push({ ...data, entries: [...(data.entries || []), { key, val: val ?? '' }], probeSlots: [...tried], found: s, caption: `Slot ${s} is free — store "${key}" there${i ? ` (after ${i} collision${i > 1 ? 's' : ''})` : ''}` });
        return snaps;
      }
      snaps.push(view({ probeSlots: [...tried], caption: `Slot ${s} is taken by "${occupant.key}" — collision, probe on` }));
    }
  }
  snaps.push(view({ probeSlots: [...tried], caption: operation === 'search' ? `Checked every slot — "${key}" isn't in the table` : 'Every slot is taken — the table is full. Resize it and rehash.' }));
  return snaps;
}

// ============================================================================
// UNION-FIND (disjoint set union)
// ============================================================================

const ufState = (data) => {
  const n = (data.parent || []).length;
  return { parent: [...(data.parent || [])], rank: Array.from({ length: n }, (_, i) => data.rank?.[i] ?? 0), n };
};
const ufBase = (data) => ({ compress: data.compress !== false, byRank: data.byRank !== false });

function ufFind(st, x, compress, trail) {
  let r = x;
  trail.push(x);
  while (st.parent[r] !== r) { r = st.parent[r]; trail.push(r); }
  if (compress) for (const node of trail) st.parent[node] = r;
  return r;
}

export function simulateUnionFind(data, { ops }) {
  const st = ufState(data);
  const opt = ufBase(data);
  const snap = (caption, highlight = []) => ({ ...opt, parent: [...st.parent], rank: [...st.rank], highlight, caption });
  const list = String(ops || '').split(',').map((s) => s.trim()).filter(Boolean);
  if (!list.length) throw new Error('Type some operations, e.g. "union 0 1, union 2 3, union 1 3, find 3".');
  if (list.length > 30) throw new Error('Too many operations (max 30).');
  const snaps = [snap(`${st.n} elements, each starting in its own set. ${opt.byRank ? 'Union by rank' : 'Naive union'}${opt.compress ? ' + path compression' : ''}.`)];
  const el = (s) => {
    const v = Number(s);
    if (!Number.isInteger(v) || v < 0 || v >= st.n) throw new Error(`Elements are 0 to ${st.n - 1} — "${s}" is out of range.`);
    return v;
  };
  for (const raw of list) {
    const [cmd, a, b] = raw.split(/\s+/);
    const c = (cmd || '').toLowerCase();
    if (c === 'find') {
      const x = el(a);
      const before = [];
      let r = x; before.push(x);
      while (st.parent[r] !== r) { r = st.parent[r]; before.push(r); }
      const trail = [];
      ufFind(st, x, opt.compress, trail);
      snaps.push(snap(`find(${x}): follow parents ${before.join(' → ')} — the root is ${r}${opt.compress && before.length > 2 ? '; path compression points every node on the path straight at it' : ''}`, before));
    } else if (c === 'union') {
      const x = el(a), y = el(b);
      const ra = ufFind(st, x, opt.compress, []);
      const rb = ufFind(st, y, opt.compress, []);
      if (ra === rb) { snaps.push(snap(`union(${x}, ${y}): both are already in the set rooted at ${ra} — nothing to do`, [x, y, ra])); continue; }
      let child = rb, root = ra;
      if (opt.byRank) {
        if (st.rank[ra] < st.rank[rb]) { child = ra; root = rb; }
        else if (st.rank[ra] === st.rank[rb]) st.rank[ra] += 1;
      }
      st.parent[child] = root;
      snaps.push(snap(`union(${x}, ${y}): roots are ${ra} and ${rb} — attach ${child} under ${root}${opt.byRank ? ' (the shallower tree goes under the deeper one)' : ''}`, [x, y, root]));
    } else {
      throw new Error(`Unknown operation "${raw}". Use union a b and find a.`);
    }
  }
  const sets = {};
  st.parent.forEach((_, i) => { let r = i; while (st.parent[r] !== r) r = st.parent[r]; (sets[r] ||= []).push(i); });
  snaps.push(snap(`${Object.keys(sets).length} set${Object.keys(sets).length === 1 ? '' : 's'}: ${Object.values(sets).map((m) => `{${m.join(', ')}}`).join(' ')}`));
  return snaps;
}

/** Apply one operation live (the diagram's own buttons) — returns the new fields. */
export function applyUnionFindOp(data, op) {
  const steps = simulateUnionFind(data, { ops: op });
  const last = steps[steps.length - 2]; // the op's result; the final entry is the set summary
  return { parent: last.parent, rank: last.rank, highlight: last.highlight, caption: last.caption };
}

