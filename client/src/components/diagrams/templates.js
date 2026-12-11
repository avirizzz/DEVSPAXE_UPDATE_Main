// Metadata + starting data for every diagram type. Pure data — no React —
// so the simulator tests and the editor's slash command can use it too.
//
// Default data is real sample data, not placeholders: the old templates
// stored their own labels as cell values ("TOP →" inside the stack,
// "HEAD"/"NULL" as linked-list node values) and then the renderer drew
// those labels again around them.

import { EMPTY } from '../../lib/automata';

export const INTERVAL_COLORS = ['#3b82f6', '#ef4444', '#22c55e', '#f59e0b', '#a855f7', '#ec4899'];

export const DIAGRAM_GROUPS = [
  { name: 'Arrays & lists', types: ['array', 'linkedlist', 'dlinkedlist', 'clinkedlist', 'matrix'] },
  { name: 'Stacks & queues', types: ['stack', 'queue', 'deque', 'cqueue'] },
  { name: 'Hashing', types: ['hashmap', 'hashprobe'] },
  { name: 'Trees', types: ['tree', 'bst', 'heap', 'trie', 'segmenttree', 'recursiontree'] },
  { name: 'Graphs', types: ['graph', 'digraph', 'wgraph', 'wdigraph', 'dag', 'unionfind'] },
  { name: 'Algorithms', types: ['sorting', 'binarysearch', 'twopointers', 'slidingwindow', 'intervals', 'dptable', 'pathfinding'] },
  { name: 'Theory of computation', types: ['dfa', 'nfa', 'pda', 'tm'] },
  { name: 'Other', types: ['freestyle'] },
];

export const DIAGRAM_TEMPLATES = {
  array: {
    label: 'Array',
    description: 'Indexed collection',
    defaultData: { items: ['7', '2', '9', '4', '1', '6'] },
  },
  stack: {
    label: 'Stack',
    description: 'LIFO — push and pop at the top',
    defaultData: { items: ['30', '20', '10'] },
  },
  queue: {
    label: 'Queue',
    description: 'FIFO — enqueue at the rear, dequeue at the front',
    defaultData: { items: ['A', 'B', 'C', 'D'] },
  },
  deque: {
    label: 'Deque',
    description: 'Double-ended queue — add and remove at both ends',
    defaultData: { items: ['B', 'C', 'D'], highlight: [] },
  },
  cqueue: {
    label: 'Circular Queue',
    description: 'Fixed-size ring buffer with wrap-around',
    defaultData: { slots: ['D', 'E', '', 'A', 'B'], head: 3, count: 4, highlight: -1 },
  },
  linkedlist: {
    label: 'Singly Linked List',
    description: 'Each node points to the next',
    defaultData: { kind: 'singly', nodes: [{ val: '1', next: true }, { val: '2', next: true }, { val: '3', next: false }] },
  },
  dlinkedlist: {
    label: 'Doubly Linked List',
    description: 'Nodes point both forwards and back',
    defaultData: { kind: 'doubly', nodes: [{ val: '1' }, { val: '2' }, { val: '3' }, { val: '4' }] },
  },
  clinkedlist: {
    label: 'Circular Linked List',
    description: 'The last node points back to the first',
    defaultData: { kind: 'circular', nodes: [{ val: '1' }, { val: '2' }, { val: '3' }, { val: '4' }] },
  },
  hashprobe: {
    label: 'Hash Table (probing)',
    description: 'Open addressing — collisions probe to another slot',
    defaultData: { size: 7, probing: 'linear', entries: [{ key: 'cat', val: '1' }, { key: 'act', val: '2' }, { key: 'tac', val: '3' }, { key: 'dog', val: '4' }] },
  },
  hashmap: {
    label: 'Hash Map (chaining)',
    description: 'Key → value pairs in buckets',
    defaultData: { buckets: 5, entries: [{ key: 'name', val: 'alice' }, { key: 'age', val: '25' }, { key: 'city', val: 'paris' }] },
  },
  matrix: {
    label: 'Matrix / Grid',
    description: '2D array',
    defaultData: { rows: 3, cols: 3, cells: [['1', '0', '1'], ['0', '1', '0'], ['1', '1', '0']] },
  },
  bst: {
    label: 'Binary Search Tree',
    description: 'Smaller left, larger right — insert, search, delete',
    defaultData: { nodes: ['8', '3', '10', '1', '6', '', '14', '', '', '4', '7'], visited: [], currentNode: -1 },
  },
  tree: {
    label: 'Binary Tree',
    description: 'Level-order binary tree with traversals',
    defaultData: { nodes: ['8', '3', '10', '1', '6', '', '14'], visited: [], currentNode: -1 },
  },
  heap: {
    label: 'Heap',
    description: 'Array-backed priority queue',
    defaultData: { kind: 'min', nodes: ['1', '3', '2', '7', '5', '4', '6'] },
  },
  graph: {
    label: 'Graph (undirected)',
    description: 'Two-way connections — BFS, DFS, cycles, spanning trees',
    defaultData: { nodes: ['A', 'B', 'C', 'D', 'E'], edges: 'A-B, A-C, B-D, C-D, D-E', directed: false },
  },
  digraph: {
    label: 'Directed Graph',
    description: 'One-way edges — BFS, DFS, cycle detection',
    defaultData: { nodes: ['A', 'B', 'C', 'D', 'E'], edges: 'A->B, A->C, B->D, C->D, D->E, E->B', directed: true },
  },
  wgraph: {
    label: 'Weighted Graph',
    description: 'Undirected with edge weights — Dijkstra, Prim, Kruskal',
    defaultData: { nodes: ['A', 'B', 'C', 'D', 'E'], edges: 'A-B:4, A-C:2, B-D:5, C-D:8, C-E:10, D-E:2', directed: false },
  },
  wdigraph: {
    label: 'Weighted Directed Graph',
    description: 'One-way weighted edges — Dijkstra, shortest routes',
    defaultData: { nodes: ['A', 'B', 'C', 'D', 'E'], edges: 'A->B:4, A->C:2, C->B:1, B->D:5, C->D:8, D->E:3', directed: true },
  },
  dag: {
    label: 'DAG',
    description: 'Directed acyclic graph — topological sort',
    defaultData: { nodes: ['A', 'B', 'C', 'D', 'E', 'F'], edges: 'A->C, B->C, C->D, B->E, D->F, E->F', directed: true },
  },
  unionfind: {
    label: 'Union-Find',
    description: 'Disjoint sets — union, find, path compression',
    defaultData: { parent: [0, 0, 2, 2, 4, 5, 6, 7], rank: [1, 0, 1, 0, 0, 0, 0, 0], compress: true, byRank: true, highlight: [] },
  },
  trie: {
    label: 'Trie',
    description: 'Prefix tree of words',
    defaultData: {
      children: [
        { char: 'c', isWord: false, children: [{ char: 'a', isWord: false, children: [{ char: 't', isWord: true, children: [] }, { char: 'r', isWord: true, children: [] }] }] },
        { char: 'd', isWord: false, children: [{ char: 'o', isWord: false, children: [{ char: 'g', isWord: true, children: [] }] }] },
      ],
    },
  },
  segmenttree: {
    label: 'Segment Tree',
    description: 'Range aggregates built from an array',
    defaultData: { array: ['2', '4', '1', '5', '3'], op: 'sum' },
  },
  recursiontree: {
    label: 'Recursion Tree',
    description: 'Call tree with forward / backtrack edges',
    defaultData: {
      tree: {
        label: 'fib(4)',
        children: [
          {
            label: 'fib(3)', edge: 'forward',
            children: [
              { label: 'fib(2)', edge: 'forward', children: [{ label: 'fib(1)', edge: 'forward', children: [] }, { label: 'fib(0)', edge: 'forward', children: [] }] },
              { label: 'fib(1)', edge: 'forward', children: [] },
            ],
          },
          { label: 'fib(2)', edge: 'backtrack', children: [] },
        ],
      },
    },
  },
  sorting: {
    label: 'Sorting',
    description: 'Bar chart with step-by-step sort algorithms',
    defaultData: { items: [30, 10, 50, 20, 40, 60], comparing: [], sorted: [], pivot: -1 },
  },
  binarysearch: {
    label: 'Binary Search',
    description: 'Halving a sorted range',
    defaultData: { items: ['1', '3', '5', '7', '9', '11', '15', '19'], left: 0, right: 7, mid: 3 },
  },
  twopointers: {
    label: 'Two Pointers',
    description: 'Left/right pointer technique',
    defaultData: { items: ['1', '2', '3', '4', '6', '8', '9'], left: 0, right: 6 },
  },
  slidingwindow: {
    label: 'Sliding Window',
    description: 'A moving window over an array',
    defaultData: { items: ['1', '3', '5', '7', '2', '4', '6'], windowStart: 1, windowEnd: 3 },
  },
  intervals: {
    label: 'Intervals',
    description: 'Timeline of ranges — merge overlapping',
    defaultData: {
      minVal: 0, maxVal: 12,
      intervals: [
        { start: 1, end: 4, label: 'A', color: INTERVAL_COLORS[0] },
        { start: 3, end: 6, label: 'B', color: INTERVAL_COLORS[1] },
        { start: 8, end: 10, label: 'C', color: INTERVAL_COLORS[2] },
      ],
    },
  },
  dptable: {
    label: 'DP Table',
    description: 'Table with transition arrows',
    defaultData: {
      rows: 3, cols: 4,
      cells: [['0', '0', '0', '0'], ['0', '1', '1', '1'], ['0', '1', '2', '2']],
      arrows: [{ fromR: 1, fromC: 1, toR: 2, toC: 2 }],
    },
  },
  pathfinding: {
    label: 'Grid Pathfinding',
    description: 'Draw walls, mud and your own route; compare with BFS, Dijkstra, A*',
    defaultData: {
      rows: 6, cols: 8,
      start: { r: 0, c: 0 }, end: { r: 5, c: 7 },
      walls: [{ r: 1, c: 1 }, { r: 1, c: 2 }, { r: 1, c: 3 }, { r: 3, c: 4 }, { r: 3, c: 5 }, { r: 3, c: 6 }, { r: 4, c: 2 }, { r: 2, c: 6 }],
      path: [], visited: [], mud: [], route: [], diagonal: false,
    },
  },
  // Theory of computation: state diagrams (AutomatonDiagram + lib/automata.js)
  dfa: {
    label: 'DFA',
    description: 'Deterministic finite automaton: one move per symbol',
    defaultData: EMPTY.dfa,
  },
  nfa: {
    label: 'NFA',
    description: 'Nondeterministic finite automaton: choices and ε-moves',
    defaultData: EMPTY.nfa,
  },
  pda: {
    label: 'Pushdown automaton (PDA)',
    description: 'A finite automaton with a stack: context-free languages',
    defaultData: EMPTY.pda,
  },
  tm: {
    label: 'Turing machine',
    description: 'Reads and writes a tape, moving left or right',
    defaultData: EMPTY.tm,
  },
  freestyle: {
    label: 'Freestyle',
    description: 'Free-form drawing canvas',
    defaultData: { strokes: [], shapes: [], labels: [] },
  },
};

export function cloneData(data) {
  return JSON.parse(JSON.stringify(data ?? {}));
}

export function newDiagramContent(type = 'array') {
  const template = DIAGRAM_TEMPLATES[type] || DIAGRAM_TEMPLATES.array;
  return { diagramType: type, title: '', snapshots: [cloneData(template.defaultData)] };
}
