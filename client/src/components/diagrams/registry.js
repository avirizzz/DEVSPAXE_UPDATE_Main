import {
  ArrayDiagram, StackDiagram, QueueDiagram, LinkedListDiagram, HashMapDiagram,
  SlidingWindowDiagram, TwoPointersDiagram, BinarySearchDiagram, SortingDiagram,
} from './linear';
import { MatrixDiagram, DPTableDiagram, PathfindingDiagram } from './grids';
import { BinaryTreeDiagram, HeapDiagram, SegmentTreeDiagram, RecursionTreeDiagram, TrieDiagram } from './trees';
import { GraphDiagram } from './GraphDiagram';
import { IntervalsDiagram } from './IntervalsDiagram';
import { FreestyleDiagram } from './FreestyleDiagram';
import { DequeDiagram, CircularQueueDiagram, HashProbeDiagram, BstDiagram, UnionFindDiagram } from './variants';
import { AutomatonDiagram } from './AutomatonDiagram';
import { automatonTasks, defaultInput, runAutomatonTask, convertKind, typeForSnapshots, isTocKind } from '../../lib/automata';
import * as sim from '../../lib/simulator';
import * as simV from '../../lib/simulatorVariants';

/**
 * Diagram type → renderer + optional simulation.
 *
 * simulate.fields describe the small form shown in the diagram's Simulate
 * panel; `options`/`default` may be functions of the current data (e.g. a
 * graph's start node is chosen from its own nodes). simulate.run returns
 * the step list, or throws an Error whose message is shown to the user.
 */
// One simulation panel shared by every graph variant; which algorithms are
// offered depends on whether the graph is directed.
const ADVANCED_GRAPH = ['topo', 'cycle', 'prim', 'kruskal'];
const graphSim = (defaultAlgorithm) => ({
  fields: [
    {
      key: 'algorithm', label: 'Algorithm', type: 'select', default: (d) => defaultAlgorithm(d),
      options: (d) => (d.directed
        ? [['bfs', 'BFS'], ['dfs', 'DFS'], ['dijkstra', 'Dijkstra (shortest paths)'], ['topo', 'Topological sort'], ['cycle', 'Cycle detection']]
        : [['bfs', 'BFS'], ['dfs', 'DFS'], ['dijkstra', 'Dijkstra (shortest paths)'], ['prim', 'Prim (min spanning tree)'], ['kruskal', 'Kruskal (min spanning tree)'], ['cycle', 'Cycle detection']]),
    },
    {
      key: 'start', label: 'Start', type: 'select',
      default: (d) => (d.nodes || []).find(Boolean) || '',
      options: (d) => (d.nodes || []).filter(Boolean).map((n) => [n, n]),
      showIf: (p) => ['bfs', 'dfs', 'dijkstra', 'prim'].includes(p.algorithm),
    },
  ],
  run: (data, p) => (ADVANCED_GRAPH.includes(p.algorithm) ? simV.simulateGraphAdvanced(data, p) : sim.simulateGraph(data, p)),
});
const GRAPH = { Component: GraphDiagram, simulate: graphSim(() => 'bfs') };

// Every machine type (DFA, NFA, PDA, TM) shares one renderer and one panel;
// what the panel offers depends on the machine. `kind` is never shown — it
// just lets the other fields know which machine they're for.
const AUTOMATON = {
  Component: AutomatonDiagram,
  simulate: {
    fields: [
      { key: 'kind', label: 'Machine', type: 'text', default: (d) => d.kind || 'dfa', showIf: () => false },
      { key: 'task', label: 'Do', type: 'select', default: 'run', options: (d) => automatonTasks(d.kind), showIf: (p) => automatonTasks(p.kind).length > 1 },
      { key: 'input', label: 'Input (empty = ε)', type: 'text', default: (d) => defaultInput(d), showIf: (p) => !p.task || p.task === 'run' },
      { key: 'acceptBy', label: 'Accept by', type: 'select', default: 'final', options: [['final', 'Final state'], ['empty', 'Empty stack']], showIf: (p) => p.kind === 'pda' },
      { key: 'bottom', label: 'Start stack symbol', type: 'number', default: (d) => d.bottom ?? 'Z', showIf: (p) => p.kind === 'pda' },
    ],
    run: (data, p) => runAutomatonTask(data, p),
  },
  // Switching between machine types keeps the states and arrows.
  adopt: (fromType, data, toType) => (isTocKind(fromType) && isTocKind(data?.kind) ? convertKind(data, toType) : null),
  // Steps that are all one machine type file the block under that type
  // (e.g. a subset construction's DFA, once its steps are kept).
  typeFor: typeForSnapshots,
};

export const REGISTRY = {
  array: { Component: ArrayDiagram },
  stack: {
    Component: StackDiagram,
    simulate: {
      fields: [{ key: 'ops', label: 'Operations', type: 'text', default: 'push 4, push 7, pop, peek' }],
      run: (data, p) => sim.simulateStackOps(data, p),
    },
  },
  queue: {
    Component: QueueDiagram,
    simulate: {
      fields: [{ key: 'ops', label: 'Operations', type: 'text', default: 'enqueue E, dequeue, enqueue F' }],
      run: (data, p) => sim.simulateQueueOps(data, p),
    },
  },
  deque: {
    Component: DequeDiagram,
    simulate: {
      fields: [{ key: 'ops', label: 'Operations', type: 'text', default: 'pushfront A, pushback E, popback, popfront' }],
      run: (data, p) => simV.simulateDequeOps(data, p),
    },
  },
  cqueue: {
    Component: CircularQueueDiagram,
    simulate: {
      fields: [{ key: 'ops', label: 'Operations', type: 'text', default: 'enqueue F, enqueue G, dequeue, dequeue, enqueue H' }],
      run: (data, p) => simV.simulateCircularQueueOps(data, p),
    },
  },
  linkedlist: { Component: LinkedListDiagram },
  dlinkedlist: { Component: LinkedListDiagram },
  clinkedlist: { Component: LinkedListDiagram },
  hashmap: { Component: HashMapDiagram },
  hashprobe: {
    Component: HashProbeDiagram,
    simulate: {
      fields: [
        { key: 'operation', label: 'Operation', type: 'select', default: 'insert', options: [['insert', 'Insert'], ['search', 'Search']] },
        { key: 'key', label: 'Key', type: 'text', default: 'tca' },
        { key: 'val', label: 'Value', type: 'text', default: '5', showIf: (p) => p.operation === 'insert' },
      ],
      run: (data, p) => simV.simulateHashProbe(data, p),
    },
  },
  matrix: { Component: MatrixDiagram },
  tree: {
    Component: BinaryTreeDiagram,
    simulate: {
      fields: [{
        key: 'order', label: 'Traversal', type: 'select', default: 'inorder',
        options: [['inorder', 'In-order'], ['preorder', 'Pre-order'], ['postorder', 'Post-order'], ['levelorder', 'Level-order (BFS)']],
      }],
      run: (data, p) => sim.simulateTreeTraversal(data, p),
    },
  },
  bst: {
    Component: BstDiagram,
    simulate: {
      fields: [
        { key: 'operation', label: 'Operation', type: 'select', default: 'insert', options: [['insert', 'Insert'], ['search', 'Search'], ['delete', 'Delete']] },
        { key: 'value', label: 'Value', type: 'number', default: '5' },
      ],
      run: (data, p) => ({ insert: simV.simulateBstInsert, search: simV.simulateBstSearch, delete: simV.simulateBstDelete }[p.operation] || simV.simulateBstInsert)(data, p),
    },
  },
  heap: {
    Component: HeapDiagram,
    simulate: {
      fields: [
        { key: 'operation', label: 'Operation', type: 'select', default: 'insert', options: [['insert', 'Insert'], ['extract', 'Extract top'], ['heapify', 'Heapify array']] },
        { key: 'value', label: 'Value', type: 'number', default: '0', showIf: (p) => p.operation === 'insert' },
      ],
      run: (data, p) => sim.simulateHeap(data, p),
    },
  },
  graph: GRAPH,
  digraph: GRAPH,
  wgraph: { Component: GraphDiagram, simulate: graphSim(() => 'dijkstra') },
  wdigraph: { Component: GraphDiagram, simulate: graphSim(() => 'dijkstra') },
  dag: { Component: GraphDiagram, simulate: graphSim((d) => (d.directed ? 'topo' : 'bfs')) },
  unionfind: {
    Component: UnionFindDiagram,
    simulate: {
      fields: [{ key: 'ops', label: 'Operations', type: 'text', default: 'union 0 2, union 4 5, union 1 4, find 5, union 3 7' }],
      run: (data, p) => simV.simulateUnionFind(data, p),
    },
  },
  trie: {
    Component: TrieDiagram,
    simulate: {
      fields: [
        { key: 'operation', label: 'Operation', type: 'select', default: 'insert', options: [['insert', 'Insert word'], ['search', 'Search word'], ['prefix', 'Starts with…']] },
        { key: 'word', label: 'Word', type: 'text', default: 'cab' },
      ],
      run: (data, p) => sim.simulateTrie(data, p),
    },
  },
  segmenttree: {
    Component: SegmentTreeDiagram,
    simulate: {
      fields: [
        { key: 'from', label: 'From index', type: 'number', default: '1' },
        { key: 'to', label: 'To index', type: 'number', default: (d) => String(Math.max(1, (d.array || []).length - 2)) },
      ],
      run: (data, p) => sim.simulateSegmentQuery({ ...data, array: data.array || (data.nodes?.length === 7 ? data.nodes.slice(3) : []) }, p),
    },
  },
  recursiontree: { Component: RecursionTreeDiagram },
  sorting: {
    Component: SortingDiagram,
    simulate: {
      fields: [{
        key: 'algorithm', label: 'Algorithm', type: 'select', default: 'bubble',
        options: [['bubble', 'Bubble sort'], ['selection', 'Selection sort'], ['insertion', 'Insertion sort'], ['merge', 'Merge sort'], ['quick', 'Quick sort']],
      }],
      run: (data, p) => sim.simulateSorting(data, p),
    },
  },
  binarysearch: {
    Component: BinarySearchDiagram,
    simulate: {
      fields: [{ key: 'target', label: 'Target', type: 'number', default: (d) => String((d.items || [])[Math.floor((d.items || []).length / 3)] ?? '') }],
      run: (data, p) => sim.simulateBinarySearch(data, p),
    },
  },
  twopointers: {
    Component: TwoPointersDiagram,
    simulate: {
      fields: [{ key: 'target', label: 'Pair sum target', type: 'number', default: '10' }],
      run: (data, p) => sim.simulateTwoSum(data, p),
    },
  },
  slidingwindow: {
    Component: SlidingWindowDiagram,
    simulate: {
      fields: [{ key: 'size', label: 'Window size', type: 'number', default: (d) => String(Math.max(1, (d.windowEnd ?? 2) - (d.windowStart ?? 0) + 1)) }],
      run: (data, p) => sim.simulateWindowMaxSum(data, p),
    },
  },
  intervals: {
    Component: IntervalsDiagram,
    simulate: { fields: [], run: (data) => sim.simulateMergeIntervals(data), label: 'Merge overlapping' },
  },
  dptable: { Component: DPTableDiagram },
  pathfinding: {
    Component: PathfindingDiagram,
    simulate: {
      fields: [{
        key: 'algorithm', label: 'Algorithm', type: 'select', default: (d) => ((d.route || []).length > 1 ? 'route' : 'bfs'),
        options: (d) => [
          ['bfs', 'BFS (fewest steps)'], ['dijkstra', 'Dijkstra (cheapest, uses mud)'], ['astar', 'A* (cheapest, guided)'], ['dfs', 'DFS (any path)'],
          ...((d.route || []).length > 1 ? [['route', 'Replay my route']] : []),
        ],
      }],
      run: (data, p) => sim.simulatePathfinding(data, p),
    },
  },
  dfa: AUTOMATON,
  nfa: AUTOMATON,
  pda: AUTOMATON,
  tm: AUTOMATON,
  freestyle: { Component: FreestyleDiagram },
};
