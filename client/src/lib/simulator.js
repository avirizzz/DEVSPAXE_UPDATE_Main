/**
 * Step-by-step algorithm simulations for diagrams.
 *
 * Every function takes the diagram's *current* data (so you simulate on
 * what's on screen, not on numbers typed into a prompt) and returns an
 * array of snapshots — each a complete data object of the same diagram
 * type, plus a `caption` explaining that step. The diagram player steps
 * through them. Invalid input throws an Error whose message is shown to
 * the user.
 *
 * Pure functions, no React — tested headlessly.
 */

const toNumber = (v, what = 'value') => {
  const n = Number(String(v ?? '').trim());
  if (String(v ?? '').trim() === '' || !Number.isFinite(n)) throw new Error(`"${v}" isn't a number — every ${what} must be numeric.`);
  return n;
};

const numbers = (items, what) => (items || []).map((v) => toNumber(v, what));

// ============================================================================
// SORTING
// ============================================================================

export function simulateSorting(data, { algorithm = 'bubble' } = {}) {
  const arr = numbers(data.items, 'bar');
  if (arr.length < 2) throw new Error('Add at least two bars to sort.');
  const snaps = [];
  const push = (caption, extra = {}) => snaps.push({ items: [...arr], comparing: [], sorted: [], pivot: -1, ...extra, caption });
  const sortedSet = new Set();
  const sortedList = () => [...sortedSet].sort((a, b) => a - b);

  push(`Start: [${arr.join(', ')}]`);

  if (algorithm === 'bubble') {
    for (let i = 0; i < arr.length - 1; i++) {
      let swapped = false;
      for (let j = 0; j < arr.length - i - 1; j++) {
        push(`Compare ${arr[j]} and ${arr[j + 1]}`, { comparing: [j, j + 1], sorted: sortedList() });
        if (arr[j] > arr[j + 1]) {
          [arr[j], arr[j + 1]] = [arr[j + 1], arr[j]];
          swapped = true;
          push(`${arr[j + 1]} > ${arr[j]} — swap`, { comparing: [j, j + 1], sorted: sortedList() });
        }
      }
      sortedSet.add(arr.length - i - 1);
      push(`${arr[arr.length - i - 1]} has bubbled into its final place`, { sorted: sortedList() });
      if (!swapped) {
        arr.forEach((_, k) => sortedSet.add(k));
        push('No swaps in a full pass — already sorted, stop early', { sorted: sortedList() });
        return snaps;
      }
    }
  } else if (algorithm === 'selection') {
    for (let i = 0; i < arr.length - 1; i++) {
      let min = i;
      for (let j = i + 1; j < arr.length; j++) {
        push(`Is ${arr[j]} smaller than the current minimum ${arr[min]}?`, { comparing: [min, j], pivot: min, sorted: sortedList() });
        if (arr[j] < arr[min]) min = j;
      }
      if (min !== i) {
        [arr[i], arr[min]] = [arr[min], arr[i]];
        push(`Swap the minimum ${arr[i]} into position ${i}`, { comparing: [i, min], sorted: sortedList() });
      }
      sortedSet.add(i);
      push(`Position ${i} is final`, { sorted: sortedList() });
    }
  } else if (algorithm === 'insertion') {
    sortedSet.add(0);
    for (let i = 1; i < arr.length; i++) {
      const key = arr[i];
      let j = i - 1;
      push(`Insert ${key} into the sorted prefix`, { pivot: i, sorted: sortedList() });
      while (j >= 0 && arr[j] > key) {
        arr[j + 1] = arr[j];
        arr[j] = key;
        push(`${arr[j + 1]} > ${key} — shift it right`, { comparing: [j, j + 1], sorted: sortedList() });
        j--;
      }
      for (let k = 0; k <= i; k++) sortedSet.add(k);
      push(`${key} placed; prefix [0..${i}] is sorted`, { sorted: sortedList() });
    }
  } else if (algorithm === 'merge') {
    const mergeSort = (lo, hi) => {
      if (hi - lo < 1) return;
      const mid = Math.floor((lo + hi) / 2);
      mergeSort(lo, mid);
      mergeSort(mid + 1, hi);
      const left = arr.slice(lo, mid + 1);
      const right = arr.slice(mid + 1, hi + 1);
      push(`Merge [${left.join(', ')}] and [${right.join(', ')}]`, { comparing: [lo, hi], pivot: mid });
      let i = 0, j = 0, k = lo;
      while (i < left.length || j < right.length) {
        if (j >= right.length || (i < left.length && left[i] <= right[j])) arr[k++] = left[i++];
        else arr[k++] = right[j++];
      }
      push(`Merged range ${lo}..${hi}: [${arr.slice(lo, hi + 1).join(', ')}]`, { comparing: [lo, hi] });
    };
    mergeSort(0, arr.length - 1);
  } else if (algorithm === 'quick') {
    const quick = (lo, hi) => {
      if (lo >= hi) {
        if (lo === hi) sortedSet.add(lo);
        return;
      }
      const pivot = arr[hi];
      push(`Partition ${lo}..${hi} around pivot ${pivot}`, { pivot: hi, sorted: sortedList() });
      let i = lo - 1;
      for (let j = lo; j < hi; j++) {
        push(`Is ${arr[j]} < ${pivot}?`, { comparing: [j, hi], pivot: hi, sorted: sortedList() });
        if (arr[j] < pivot) {
          i++;
          [arr[i], arr[j]] = [arr[j], arr[i]];
          if (i !== j) push(`Yes — swap it into the "smaller" side`, { comparing: [i, j], pivot: hi, sorted: sortedList() });
        }
      }
      [arr[i + 1], arr[hi]] = [arr[hi], arr[i + 1]];
      sortedSet.add(i + 1);
      push(`Pivot ${pivot} lands at its final index ${i + 1}`, { pivot: i + 1, sorted: sortedList() });
      quick(lo, i);
      quick(i + 2, hi);
    };
    quick(0, arr.length - 1);
  } else {
    throw new Error(`Unknown algorithm "${algorithm}".`);
  }

  push(`Sorted: [${arr.join(', ')}]`, { sorted: arr.map((_, i) => i) });
  return snaps;
}

// ============================================================================
// BINARY SEARCH
// ============================================================================

export function simulateBinarySearch(data, { target }) {
  const arr = numbers(data.items, 'element');
  const t = toNumber(target, 'target');
  if (!arr.length) throw new Error('Add some elements first.');
  for (let i = 1; i < arr.length; i++) {
    if (arr[i] < arr[i - 1]) throw new Error('Binary search needs a sorted array — the elements aren\'t in ascending order.');
  }
  const items = data.items.map(String);
  const snaps = [];
  let left = 0;
  let right = arr.length - 1;
  snaps.push({ items, left, right, mid: -1, found: -1, caption: `Search for ${t} in indices ${left}..${right}` });
  while (left <= right) {
    const mid = Math.floor((left + right) / 2);
    snaps.push({ items, left, right, mid, found: -1, caption: `mid = ⌊(${left} + ${right}) / 2⌋ = ${mid}, value ${arr[mid]}` });
    if (arr[mid] === t) {
      snaps.push({ items, left: mid, right: mid, mid, found: mid, caption: `${arr[mid]} = ${t} — found at index ${mid}` });
      return snaps;
    }
    if (arr[mid] < t) {
      left = mid + 1;
      snaps.push({ items, left, right, mid, found: -1, caption: `${arr[mid]} < ${t} — discard the left half` });
    } else {
      right = mid - 1;
      snaps.push({ items, left, right, mid, found: -1, caption: `${arr[mid]} > ${t} — discard the right half` });
    }
  }
  snaps.push({ items, left, right, mid: -1, found: -1, caption: `left > right — ${t} is not in the array` });
  return snaps;
}

// ============================================================================
// TWO POINTERS / SLIDING WINDOW
// ============================================================================

export function simulateTwoSum(data, { target }) {
  const arr = numbers(data.items, 'element');
  const t = toNumber(target, 'target');
  for (let i = 1; i < arr.length; i++) {
    if (arr[i] < arr[i - 1]) throw new Error('Pair-sum with two pointers needs the array sorted ascending.');
  }
  const items = data.items.map(String);
  const snaps = [];
  let left = 0;
  let right = arr.length - 1;
  snaps.push({ items, left, right, caption: `Find two numbers summing to ${t}` });
  while (left < right) {
    const sum = arr[left] + arr[right];
    if (sum === t) {
      snaps.push({ items, left, right, found: true, caption: `${arr[left]} + ${arr[right]} = ${t} — found the pair` });
      return snaps;
    }
    if (sum < t) {
      snaps.push({ items, left, right, caption: `${arr[left]} + ${arr[right]} = ${sum} < ${t} — move L right for a bigger sum` });
      left++;
    } else {
      snaps.push({ items, left, right, caption: `${arr[left]} + ${arr[right]} = ${sum} > ${t} — move R left for a smaller sum` });
      right--;
    }
  }
  snaps.push({ items, left, right, caption: `Pointers met — no pair sums to ${t}` });
  return snaps;
}

export function simulateWindowMaxSum(data, { size }) {
  const arr = numbers(data.items, 'element');
  const k = Math.floor(toNumber(size, 'window size'));
  if (k < 1 || k > arr.length) throw new Error(`Window size must be between 1 and ${arr.length}.`);
  const items = data.items.map(String);
  const snaps = [];
  let sum = arr.slice(0, k).reduce((a, b) => a + b, 0);
  let best = sum;
  let bestStart = 0;
  snaps.push({ items, windowStart: 0, windowEnd: k - 1, caption: `First window [0..${k - 1}] sums to ${sum}` });
  for (let start = 1; start + k - 1 < arr.length; start++) {
    const end = start + k - 1;
    sum += arr[end] - arr[start - 1];
    const improved = sum > best;
    if (improved) { best = sum; bestStart = start; }
    snaps.push({
      items, windowStart: start, windowEnd: end,
      caption: `Slide: −${arr[start - 1]} +${arr[end]} → sum ${sum}${improved ? ' (new best)' : `, best still ${best}`}`,
    });
  }
  snaps.push({ items, windowStart: bestStart, windowEnd: bestStart + k - 1, caption: `Maximum window sum is ${best}, at [${bestStart}..${bestStart + k - 1}]` });
  return snaps;
}

// ============================================================================
// STACK / QUEUE — run a sequence of operations
// ============================================================================

const parseOps = (ops) => String(ops || '').split(/[,\n;]+/).map((o) => o.trim()).filter(Boolean);

export function simulateStackOps(data, { ops }) {
  const steps = parseOps(ops);
  if (!steps.length) throw new Error('Enter operations like: push 3, push 5, pop');
  const items = [...(data.items || [])]; // index 0 = top
  const snaps = [{ items: [...items], highlight: [], caption: 'Start' }];
  for (const op of steps) {
    const [cmd, ...rest] = op.split(/\s+/);
    const value = rest.join(' ');
    if (/^push$/i.test(cmd)) {
      if (!value) throw new Error(`"${op}" — push needs a value.`);
      items.unshift(value);
      snaps.push({ items: [...items], highlight: [0], caption: `push ${value} — it becomes the new top` });
    } else if (/^pop$/i.test(cmd)) {
      if (!items.length) { snaps.push({ items: [], highlight: [], caption: 'pop on an empty stack — underflow!' }); continue; }
      const top = items.shift();
      snaps.push({ items: [...items], highlight: [], caption: `pop → ${top}` });
    } else if (/^peek$/i.test(cmd)) {
      snaps.push({ items: [...items], highlight: items.length ? [0] : [], caption: items.length ? `peek → ${items[0]}` : 'peek on an empty stack' });
    } else {
      throw new Error(`Unknown operation "${op}" — use push X, pop or peek.`);
    }
  }
  return snaps;
}

export function simulateQueueOps(data, { ops }) {
  const steps = parseOps(ops);
  if (!steps.length) throw new Error('Enter operations like: enqueue a, enqueue b, dequeue');
  const items = [...(data.items || [])]; // index 0 = front
  const snaps = [{ items: [...items], highlight: [], caption: 'Start' }];
  for (const op of steps) {
    const [cmd, ...rest] = op.split(/\s+/);
    const value = rest.join(' ');
    if (/^(enqueue|push|offer)$/i.test(cmd)) {
      if (!value) throw new Error(`"${op}" — enqueue needs a value.`);
      items.push(value);
      snaps.push({ items: [...items], highlight: [items.length - 1], caption: `enqueue ${value} at the rear` });
    } else if (/^(dequeue|pop|poll)$/i.test(cmd)) {
      if (!items.length) { snaps.push({ items: [], highlight: [], caption: 'dequeue on an empty queue — underflow!' }); continue; }
      const front = items.shift();
      snaps.push({ items: [...items], highlight: [], caption: `dequeue → ${front} from the front` });
    } else if (/^(peek|front)$/i.test(cmd)) {
      snaps.push({ items: [...items], highlight: items.length ? [0] : [], caption: items.length ? `peek → ${items[0]}` : 'peek on an empty queue' });
    } else {
      throw new Error(`Unknown operation "${op}" — use enqueue X, dequeue or peek.`);
    }
  }
  return snaps;
}

// ============================================================================
// BINARY TREE (level-order array; '' = no node)
// ============================================================================

const exists = (nodes, i) => i < nodes.length && nodes[i] !== '' && nodes[i] != null;

export function simulateTreeTraversal(data, { order = 'inorder' }) {
  const nodes = data.nodes || [];
  if (!exists(nodes, 0)) throw new Error('The tree is empty.');
  const sequence = [];
  const visit = (i) => sequence.push(i);
  const pre = (i) => { if (!exists(nodes, i)) return; visit(i); pre(2 * i + 1); pre(2 * i + 2); };
  const ino = (i) => { if (!exists(nodes, i)) return; ino(2 * i + 1); visit(i); ino(2 * i + 2); };
  const post = (i) => { if (!exists(nodes, i)) return; post(2 * i + 1); post(2 * i + 2); visit(i); };
  if (order === 'preorder') pre(0);
  else if (order === 'inorder') ino(0);
  else if (order === 'postorder') post(0);
  else if (order === 'levelorder') {
    const q = [0];
    while (q.length) {
      const i = q.shift();
      if (!exists(nodes, i)) continue;
      visit(i);
      q.push(2 * i + 1, 2 * i + 2);
    }
  } else throw new Error(`Unknown traversal "${order}".`);

  const names = { preorder: 'Pre-order', inorder: 'In-order', postorder: 'Post-order', levelorder: 'Level-order (BFS)' };
  const snaps = [{ nodes, visited: [], currentNode: -1, caption: `${names[order]} traversal` }];
  sequence.forEach((i, k) => {
    const visited = sequence.slice(0, k + 1);
    snaps.push({ nodes, visited, currentNode: i, caption: `Visit ${nodes[i]} → ${visited.map((v) => nodes[v]).join(', ')}` });
  });
  snaps.push({ nodes, visited: sequence, currentNode: -1, caption: `${names[order]}: ${sequence.map((v) => nodes[v]).join(', ')}` });
  return snaps;
}

// ============================================================================
// HEAP
// ============================================================================

const better = (kind) => (a, b) => (kind === 'max' ? a > b : a < b);

export function simulateHeap(data, { operation = 'insert', value }) {
  const kind = data.kind === 'max' ? 'max' : 'min';
  const cmp = better(kind);
  const heap = numbers(data.nodes.filter((v) => v !== '' && v != null), 'heap value');
  const snaps = [];
  const push = (caption, highlight = []) => snaps.push({ kind, nodes: heap.map(String), highlight, caption });

  const siftDown = (i, n) => {
    for (;;) {
      const l = 2 * i + 1, r = 2 * i + 2;
      let best = i;
      if (l < n && cmp(heap[l], heap[best])) best = l;
      if (r < n && cmp(heap[r], heap[best])) best = r;
      if (best === i) { push(`${heap[i]} is in place`, [i]); return; }
      push(`Child ${heap[best]} is ${kind === 'min' ? 'smaller' : 'larger'} than ${heap[i]} — swap down`, [i, best]);
      [heap[i], heap[best]] = [heap[best], heap[i]];
      push(`Swapped`, [best]);
      i = best;
    }
  };

  if (operation === 'insert') {
    const v = toNumber(value, 'value to insert');
    push(`Insert ${v} into the ${kind}-heap`);
    heap.push(v);
    let i = heap.length - 1;
    push(`Append ${v} at the next free slot, index ${i}`, [i]);
    while (i > 0) {
      const p = Math.floor((i - 1) / 2);
      if (!cmp(heap[i], heap[p])) { push(`${heap[i]} vs parent ${heap[p]} — heap property holds, stop`, [i, p]); break; }
      push(`${heap[i]} beats parent ${heap[p]} — swap up`, [i, p]);
      [heap[i], heap[p]] = [heap[p], heap[i]];
      i = p;
      push(`Swapped`, [i]);
    }
    if (i === 0) push(`${heap[0]} is the new root`, [0]);
  } else if (operation === 'extract') {
    if (!heap.length) throw new Error('The heap is empty.');
    const top = heap[0];
    push(`Extract the ${kind === 'min' ? 'minimum' : 'maximum'}: ${top}`, [0]);
    const last = heap.pop();
    if (heap.length) {
      heap[0] = last;
      push(`Move the last element ${last} to the root`, [0]);
      siftDown(0, heap.length);
    }
    push(`Removed ${top}`);
  } else if (operation === 'heapify') {
    push(`Build a ${kind}-heap from the array (bottom-up)`);
    for (let i = Math.floor(heap.length / 2) - 1; i >= 0; i--) {
      push(`Sift down from index ${i} (${heap[i]})`, [i]);
      siftDown(i, heap.length);
    }
    push(`Valid ${kind}-heap`);
  } else {
    throw new Error(`Unknown heap operation "${operation}".`);
  }
  return snaps;
}

export function heapViolation(nodesRaw, kind) {
  const vals = (nodesRaw || []).filter((v) => v !== '' && v != null).map(Number);
  if (vals.some((v) => !Number.isFinite(v))) return null;
  const cmp = better(kind === 'max' ? 'max' : 'min');
  for (let i = 1; i < vals.length; i++) {
    const p = Math.floor((i - 1) / 2);
    if (cmp(vals[i], vals[p])) return i;
  }
  return -1;
}

// ============================================================================
// GRAPH
// ============================================================================

/**
 * "A-B, B-C:4, A->C" → edges. `-` is undirected unless the graph is
 * directed; `->` is always directed. `:N` sets a weight (default 1).
 */
export function parseGraph(nodes, edgesText, directedGraph) {
  const nodeSet = new Set(nodes);
  const edges = [];
  const errors = [];
  String(edgesText || '').split(',').map((e) => e.trim()).filter(Boolean).forEach((raw) => {
    const m = raw.match(/^(.+?)\s*(->|-)\s*([^:]+?)\s*(?::\s*(-?\d+(?:\.\d+)?))?$/);
    if (!m) { errors.push(raw); return; }
    const [, from, arrow, to, w] = m;
    const a = from.trim(), b = to.trim();
    if (!nodeSet.has(a) || !nodeSet.has(b)) { errors.push(raw); return; }
    edges.push({ from: a, to: b, weight: w !== undefined ? Number(w) : 1, weighted: w !== undefined, directed: arrow === '->' || !!directedGraph });
  });
  return { edges, errors };
}

const adjacency = (nodes, edges) => {
  const adj = new Map(nodes.map((n) => [n, []]));
  edges.forEach((e) => {
    adj.get(e.from).push({ to: e.to, w: e.weight });
    if (!e.directed) adj.get(e.to).push({ to: e.from, w: e.weight });
  });
  adj.forEach((list) => list.sort((x, y) => x.to.localeCompare(y.to)));
  return adj;
};

export function simulateGraph(data, { algorithm = 'bfs', start }) {
  const nodes = (data.nodes || []).filter(Boolean);
  if (!nodes.includes(start)) throw new Error(`Pick a start node that exists (${nodes.join(', ')}).`);
  const { edges } = parseGraph(nodes, data.edges, data.directed);
  const adj = adjacency(nodes, edges);
  const base = { nodes: data.nodes, edges: data.edges, directed: data.directed, positions: data.positions };
  const snaps = [];
  const push = (caption, state) => snaps.push({ ...base, ...state, caption });

  if (algorithm === 'bfs' || algorithm === 'dfs') {
    const visited = [];
    const treeEdges = [];
    const seen = new Set([start]);
    const frontier = [start];
    push(`${algorithm.toUpperCase()} from ${start}`, { visited: [], current: null, frontier: [start], treeEdges: [] });
    while (frontier.length) {
      const u = algorithm === 'bfs' ? frontier.shift() : frontier.pop();
      visited.push(u);
      const added = [];
      for (const { to } of (algorithm === 'bfs' ? adj.get(u) : [...adj.get(u)].reverse())) {
        if (!seen.has(to)) {
          seen.add(to);
          frontier.push(to);
          treeEdges.push(`${u}|${to}`);
          added.push(to);
        }
      }
      push(
        `Visit ${u}${added.length ? ` — discover ${added.join(', ')}` : ''}. ${algorithm === 'bfs' ? 'Queue' : 'Stack'}: [${frontier.join(', ')}]`,
        { visited: [...visited], current: u, frontier: [...frontier], treeEdges: [...treeEdges] }
      );
    }
    push(`Visit order: ${visited.join(' → ')}`, { visited, current: null, frontier: [], treeEdges });
  } else if (algorithm === 'dijkstra') {
    if (edges.some((e) => e.weight < 0)) throw new Error("Dijkstra doesn't work with negative edge weights.");
    const dist = Object.fromEntries(nodes.map((n) => [n, Infinity]));
    const prev = {};
    dist[start] = 0;
    const done = new Set();
    const fmt = () => Object.fromEntries(Object.entries(dist).map(([k, v]) => [k, v === Infinity ? '∞' : v]));
    push(`Dijkstra from ${start}: every distance starts at ∞ except ${start} = 0`, { visited: [], current: null, frontier: [start], dist: fmt(), treeEdges: [] });
    while (done.size < nodes.length) {
      let u = null;
      for (const n of nodes) if (!done.has(n) && dist[n] !== Infinity && (u === null || dist[n] < dist[u])) u = n;
      if (u === null) break;
      done.add(u);
      const relaxed = [];
      for (const { to, w } of adj.get(u)) {
        if (!done.has(to) && dist[u] + w < dist[to]) {
          dist[to] = dist[u] + w;
          prev[to] = u;
          relaxed.push(`${to} = ${dist[to]}`);
        }
      }
      const treeEdges = Object.entries(prev).map(([v, p]) => `${p}|${v}`);
      push(
        `Take ${u} (distance ${dist[u]})${relaxed.length ? ` — relax ${relaxed.join(', ')}` : ' — no shorter paths'}`,
        { visited: [...done], current: u, frontier: nodes.filter((n) => !done.has(n) && dist[n] !== Infinity), dist: fmt(), treeEdges }
      );
    }
    const treeEdges = Object.entries(prev).map(([v, p]) => `${p}|${v}`);
    push(`Shortest distances from ${start}: ${nodes.map((n) => `${n}=${dist[n] === Infinity ? '∞' : dist[n]}`).join(', ')}`, { visited: [...done], current: null, frontier: [], dist: fmt(), treeEdges });
  } else {
    throw new Error(`Unknown algorithm "${algorithm}".`);
  }
  return snaps;
}

// ============================================================================
// GRID PATHFINDING
// ============================================================================

export const MUD_COST = 5;

const cellKey = (r, c) => `${r},${c}`;

// Shared grid rules for the search and for checking a hand-drawn route.
function gridRules(data) {
  const rows = data.rows, cols = data.cols;
  const walls = new Set((data.walls || []).map((w) => cellKey(w.r, w.c)));
  const mud = new Set((data.mud || []).map((w) => cellKey(w.r, w.c)));
  const diagonal = !!data.diagonal;
  const free = (r, c) => r >= 0 && c >= 0 && r < rows && c < cols && !walls.has(cellKey(r, c));
  const cost = (r, c) => (mud.has(cellKey(r, c)) ? MUD_COST : 1);
  const DIRS = diagonal
    ? [[-1, 0], [0, 1], [1, 0], [0, -1], [-1, 1], [1, 1], [1, -1], [-1, -1]]
    : [[-1, 0], [0, 1], [1, 0], [0, -1]];
  // A diagonal step may not squeeze between two walls (no corner cutting).
  const canStep = (r, c, dr, dc) => {
    const nr = r + dr, nc = c + dc;
    if (!free(nr, nc)) return false;
    return dr === 0 || dc === 0 || (free(r + dr, c) && free(r, c + dc));
  };
  const neighbors = (r, c) => DIRS.filter(([dr, dc]) => canStep(r, c, dr, dc)).map(([dr, dc]) => ({ r: r + dr, c: c + dc }));
  return { rows, cols, walls, mud, diagonal, free, cost, canStep, neighbors };
}

/**
 * Check a hand-drawn route: every move must go to a neighbouring open cell.
 * Returns { steps, cost, startsAtStart, reachesEnd, firstBad, valid }.
 */
export function routeStats(data, route = data.route || []) {
  const g = gridRules(data);
  let cost = 0, firstBad = -1;
  for (let i = 1; i < route.length; i++) {
    const a = route[i - 1], b = route[i];
    const dr = b.r - a.r, dc = b.c - a.c;
    if (Math.max(Math.abs(dr), Math.abs(dc)) !== 1 || (!g.diagonal && dr !== 0 && dc !== 0) || !g.canStep(a.r, a.c, dr, dc)) {
      if (firstBad < 0) firstBad = i;
    }
    cost += g.cost(b.r, b.c);
  }
  const first = route[0], last = route[route.length - 1];
  const startsAtStart = !!first && !!data.start && first.r === data.start.r && first.c === data.start.c;
  const reachesEnd = !!last && !!data.end && last.r === data.end.r && last.c === data.end.c;
  return { steps: Math.max(0, route.length - 1), cost, startsAtStart, reachesEnd, firstBad, valid: route.length > 1 && firstBad < 0 && startsAtStart && reachesEnd };
}

// Cheapest cost from start to end (Dijkstra), or null when unreachable.
export function shortestCost(data) {
  const g = gridRules(data);
  const { start, end } = data;
  if (!start || !end) return null;
  const dist = new Map([[cellKey(start.r, start.c), 0]]);
  const open = [{ r: start.r, c: start.c }];
  const done = new Set();
  while (open.length) {
    let bi = 0;
    open.forEach((n, i) => { if (dist.get(cellKey(n.r, n.c)) < dist.get(cellKey(open[bi].r, open[bi].c))) bi = i; });
    const cur = open.splice(bi, 1)[0];
    const ck = cellKey(cur.r, cur.c);
    if (done.has(ck)) continue;
    done.add(ck);
    if (cur.r === end.r && cur.c === end.c) return dist.get(ck);
    for (const nb of g.neighbors(cur.r, cur.c)) {
      const nk = cellKey(nb.r, nb.c);
      const nd = dist.get(ck) + g.cost(nb.r, nb.c);
      if (!done.has(nk) && (!dist.has(nk) || nd < dist.get(nk))) { dist.set(nk, nd); open.push(nb); }
    }
  }
  return null;
}

export function simulatePathfinding(data, { algorithm = 'bfs' }) {
  const { rows, cols, start, end } = data;
  if (!start || !end) throw new Error('Place a start and an end cell first.');
  const g = gridRules(data);
  if (g.walls.has(cellKey(start.r, start.c)) || g.walls.has(cellKey(end.r, end.c))) throw new Error('Start/end is on a wall.');
  const base = { rows, cols, start, end, walls: data.walls || [], mud: data.mud || [], diagonal: !!data.diagonal };
  const NAMES = { bfs: 'BFS', dfs: 'DFS', dijkstra: 'Dijkstra', astar: 'A*', route: 'Your route' };
  if (!NAMES[algorithm]) throw new Error(`Unknown algorithm "${algorithm}".`);

  // ── replay a hand-drawn route ──
  if (algorithm === 'route') {
    const route = data.route || [];
    if (route.length < 2) throw new Error('Draw a route first: pick the Route tool and drag from S towards E.');
    const stats = routeStats(data, route);
    const stop = stats.firstBad >= 0 ? stats.firstBad : route.length; // draw up to the bad move
    const every = Math.max(1, Math.ceil(stop / 40));
    const snaps = [{ ...base, route: [route[0]], visited: [], path: [], caption: `Start at (${route[0].r}, ${route[0].c})${stats.startsAtStart ? '' : ' — not on S'}` }];
    for (let i = 1; i < stop; i += 1) {
      if (i % every !== 0 && i !== stop - 1) continue;
      const here = route[i];
      snaps.push({ ...base, route: route.slice(0, i + 1), visited: [], path: [], caption: `Step ${i}: move to (${here.r}, ${here.c})${g.mud.has(cellKey(here.r, here.c)) ? ' — mud, costs ' + MUD_COST : ''}` });
    }
    const best = shortestCost(data);
    let verdict;
    if (stats.firstBad >= 0) {
      const bad = route[stats.firstBad], prev = route[stats.firstBad - 1];
      snaps.push({ ...base, route: route.slice(0, stats.firstBad), visited: [], path: [], caption: `Invalid move from (${prev.r}, ${prev.c}) to (${bad.r}, ${bad.c}) — ${g.walls.has(cellKey(bad.r, bad.c)) ? 'that cell is a wall' : 'cells must touch'}` });
      return snaps;
    }
    if (!stats.reachesEnd) verdict = `Route stops at (${route[route.length - 1].r}, ${route[route.length - 1].c}) — it never reaches E`;
    else if (best == null) verdict = 'Reached E, but the search finds no path — check the walls';
    else if (stats.cost === best) verdict = `Reached E with cost ${stats.cost} — that is the shortest possible`;
    else verdict = `Reached E with cost ${stats.cost}; the shortest path costs ${best}`;
    snaps.push({ ...base, route, visited: [], path: [], caption: verdict });
    return snaps;
  }

  const snaps = [{ ...base, route: [], visited: [], frontier: [], path: [], caption: `${NAMES[algorithm]} from S to E${algorithm === 'dijkstra' || algorithm === 'astar' ? ' (mud costs ' + MUD_COST + ')' : ''}` }];
  const heuristic = (r, c) => (g.diagonal ? Math.max(Math.abs(r - end.r), Math.abs(c - end.c)) : Math.abs(r - end.r) + Math.abs(c - end.c));
  const sk = cellKey(start.r, start.c);
  const prev = new Map();
  const visited = [];
  const dist = new Map([[sk, 0]]);
  const seen = new Set([sk]);
  const closed = new Set();
  const weighted = algorithm === 'dijkstra' || algorithm === 'astar';
  let frontier = [{ r: start.r, c: start.c }];
  let found = false;
  // Record a snapshot every few expansions on big grids so the step list stays usable.
  const every = Math.max(1, Math.round((rows * cols) / 50));

  while (frontier.length) {
    let cur;
    if (algorithm === 'bfs') cur = frontier.shift();
    else if (algorithm === 'dfs') cur = frontier.pop();
    else {
      const f = (n) => dist.get(cellKey(n.r, n.c)) + (algorithm === 'astar' ? heuristic(n.r, n.c) : 0);
      let bi = 0;
      frontier.forEach((n, i) => { if (f(n) < f(frontier[bi])) bi = i; });
      cur = frontier.splice(bi, 1)[0];
    }
    const ck = cellKey(cur.r, cur.c);
    if (weighted) { if (closed.has(ck)) continue; closed.add(ck); }
    visited.push({ r: cur.r, c: cur.c });
    if (cur.r === end.r && cur.c === end.c) { found = true; break; }
    for (const nb of g.neighbors(cur.r, cur.c)) {
      const nk = cellKey(nb.r, nb.c);
      if (weighted) {
        if (closed.has(nk)) continue;
        const nd = dist.get(ck) + g.cost(nb.r, nb.c);
        if (!dist.has(nk) || nd < dist.get(nk)) { dist.set(nk, nd); prev.set(nk, ck); frontier.push(nb); }
      } else {
        if (seen.has(nk)) continue;
        seen.add(nk);
        prev.set(nk, ck);
        dist.set(nk, dist.get(ck) + 1);
        frontier.push(nb);
      }
    }
    if (visited.length % every === 0) {
      snaps.push({ ...base, route: [], visited: [...visited], frontier: frontier.map((n) => ({ r: n.r, c: n.c })), path: [], caption: `Explored ${visited.length} cells · ${frontier.length} waiting at the edge` });
    }
  }

  if (!found) {
    snaps.push({ ...base, route: [], visited, frontier: [], path: [], caption: `No path — explored ${visited.length} cells` });
    return snaps;
  }
  const path = [];
  let k = cellKey(end.r, end.c);
  while (k) {
    const [r, c] = k.split(',').map(Number);
    path.unshift({ r, c });
    k = prev.get(k);
  }
  snaps.push({ ...base, route: [], visited, frontier: [], path: [], caption: `Reached E after exploring ${visited.length} cells` });
  const cost = path.slice(1).reduce((sum, p) => sum + g.cost(p.r, p.c), 0);
  const note = algorithm === 'dfs'
    ? ' — DFS finds a path, not necessarily the shortest'
    : algorithm === 'bfs' ? (g.mud.size ? ' — fewest steps, but BFS ignores mud' : ' — the shortest route') : ' — the cheapest route';
  snaps.push({ ...base, route: [], visited, frontier: [], path, caption: `Path: ${path.length - 1} steps, cost ${cost}${note}` });
  return snaps;
}

// ============================================================================
// INTERVALS — merge overlapping
// ============================================================================

export function simulateMergeIntervals(data) {
  const list = (data.intervals || []).map((iv) => ({ ...iv, start: Number(iv.start), end: Number(iv.end) }));
  if (list.length < 2) throw new Error('Add at least two intervals.');
  const base = { minVal: data.minVal, maxVal: data.maxVal };
  const sorted = [...list].sort((a, b) => a.start - b.start);
  const snaps = [{ ...base, intervals: sorted.map((iv) => ({ ...iv })), caption: 'Sort by start time' }];
  const merged = [];
  sorted.forEach((iv, idx) => {
    const last = merged[merged.length - 1];
    const rest = sorted.slice(idx + 1).map((r) => ({ ...r, dim: true }));
    if (last && iv.start <= last.end) {
      last.end = Math.max(last.end, iv.end);
      last.label = `${last.label}+${iv.label}`;
      snaps.push({ ...base, intervals: [...merged.map((m) => ({ ...m })), ...rest], caption: `${iv.label} overlaps ${last.label.split('+')[0]}… — extend it to end at ${last.end}` });
    } else {
      merged.push({ ...iv });
      snaps.push({ ...base, intervals: [...merged.map((m) => ({ ...m })), ...rest], caption: `${iv.label} starts after the last merged interval ends — keep it separate` });
    }
  });
  snaps.push({ ...base, intervals: merged.map((m) => ({ ...m })), caption: `${merged.length} merged interval${merged.length === 1 ? '' : 's'}` });
  return snaps;
}

// ============================================================================
// SEGMENT TREE
// ============================================================================

const OPS = {
  sum: { fn: (a, b) => a + b, id: 0 },
  min: { fn: Math.min, id: Infinity },
  max: { fn: Math.max, id: -Infinity },
};

export function buildSegmentTree(arrayRaw, op = 'sum') {
  const values = arrayRaw.map((v) => Number(v));
  const valid = values.every(Number.isFinite);
  const { fn } = OPS[op] || OPS.sum;
  let counter = 0;
  const build = (l, r) => {
    const id = counter++;
    if (l === r) return { id, l, r, value: valid ? values[l] : '?', children: [] };
    const m = Math.floor((l + r) / 2);
    const left = build(l, m);
    const right = build(m + 1, r);
    return { id, l, r, value: valid ? fn(left.value, right.value) : '?', children: [left, right] };
  };
  return arrayRaw.length ? build(0, arrayRaw.length - 1) : null;
}

export function simulateSegmentQuery(data, { from, to }) {
  const n = (data.array || []).length;
  const lo = Math.floor(toNumber(from, 'range start'));
  const hi = Math.floor(toNumber(to, 'range end'));
  if (lo < 0 || hi >= n || lo > hi) throw new Error(`Range must satisfy 0 ≤ from ≤ to ≤ ${n - 1}.`);
  const op = data.op || 'sum';
  const root = buildSegmentTree(data.array, op);
  if (!root || root.value === '?') throw new Error('Every array value must be a number.');
  const { fn, id } = OPS[op];
  const states = {};
  const snaps = [{ ...data, states: {}, caption: `${op}(${lo}..${hi})` }];
  const query = (node) => {
    if (node.r < lo || node.l > hi) {
      states[node.id] = 'outside';
      snaps.push({ ...data, states: { ...states }, caption: `[${node.l}..${node.r}] is outside the range — ignore` });
      return id;
    }
    if (lo <= node.l && node.r <= hi) {
      states[node.id] = 'covered';
      snaps.push({ ...data, states: { ...states }, caption: `[${node.l}..${node.r}] is fully inside — use its value ${node.value}` });
      return node.value;
    }
    states[node.id] = 'partial';
    snaps.push({ ...data, states: { ...states }, caption: `[${node.l}..${node.r}] partially overlaps — recurse into both halves` });
    return fn(query(node.children[0]), query(node.children[1]));
  };
  const result = query(root);
  snaps.push({ ...data, states: { ...states }, caption: `${op}(${lo}..${hi}) = ${result}` });
  return snaps;
}

// ============================================================================
// TRIE
// ============================================================================

// Path keys identify trie nodes: root's children are '0', '1'…, their
// children '0-0', '0-1'… — the renderer uses the same scheme.
const childKey = (path, idx) => (path.length ? `${path[path.length - 1]}-${idx}` : String(idx));

export function simulateTrie(data, { operation = 'insert', word }) {
  const w = String(word || '').trim().toLowerCase();
  if (!w) throw new Error('Enter a word.');
  if (!/^[a-z0-9]+$/.test(w)) throw new Error('Use letters/digits only.');
  const tree = JSON.parse(JSON.stringify({ children: data.children || [] }));
  const snaps = [{ children: tree.children, highlight: [], caption: `${operation === 'insert' ? 'Insert' : 'Search for'} "${w}"` }];
  let node = tree;
  const path = [];
  for (let i = 0; i < w.length; i++) {
    const ch = w[i];
    node.children = node.children || [];
    let idx = node.children.findIndex((c) => c.char === ch);
    if (idx === -1) {
      if (operation === 'search' || operation === 'prefix') {
        snaps.push({ children: JSON.parse(JSON.stringify(tree.children)), highlight: [...path], caption: `No child '${ch}' — "${w}" is not in the trie` });
        return snaps;
      }
      node.children.push({ char: ch, isWord: false, children: [] });
      idx = node.children.length - 1;
      path.push(childKey(path, idx));
      snaps.push({ children: JSON.parse(JSON.stringify(tree.children)), highlight: [...path], caption: `No '${ch}' yet — create it` });
    } else {
      path.push(childKey(path, idx));
      snaps.push({ children: JSON.parse(JSON.stringify(tree.children)), highlight: [...path], caption: `Follow existing '${ch}'` });
    }
    node = node.children[idx];
  }
  if (operation === 'insert') {
    node.isWord = true;
    snaps.push({ children: JSON.parse(JSON.stringify(tree.children)), highlight: [...path], caption: `Mark '${w[w.length - 1]}' as the end of "${w}"` });
  } else if (operation === 'search') {
    snaps.push({ children: tree.children, highlight: [...path], caption: node.isWord ? `"${w}" is a word in the trie` : `"${w}" is only a prefix, not a stored word` });
  } else {
    snaps.push({ children: tree.children, highlight: [...path], caption: `Some word starts with "${w}"` });
  }
  return snaps;
}
