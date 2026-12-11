import { Plus, X } from 'lucide-react';
import { useDiagram } from './context';
import { EditableCell, ToolButton, Toolbar, Legend, Footnote } from './common';
import { TONE } from './tones';
import TreeView from './TreeView';
import { binaryTreeFromArray } from './treeLayout';
import { buildSegmentTree, heapViolation } from '../../lib/simulator';

const trimTrailingEmpty = (arr) => {
  const next = [...arr];
  while (next.length && (next[next.length - 1] === '' || next[next.length - 1] == null)) next.pop();
  return next;
};

function NodeActions({ onAdd, onRemove, addLabel = 'Add child', removeLabel = 'Remove node' }) {
  const { readOnly } = useDiagram();
  if (readOnly) return null;
  return (
    <div className="absolute -right-3 -top-3 z-10 flex gap-0.5 opacity-0 transition-opacity group-hover:opacity-100 focus-within:opacity-100">
      {onAdd && (
        <button type="button" onClick={onAdd} aria-label={addLabel} title={addLabel} className="flex h-5 w-5 items-center justify-center rounded-full border border-divider-strong bg-paper text-ink-soft shadow hover:text-primary">
          <Plus size={11} />
        </button>
      )}
      {onRemove && (
        <button type="button" onClick={onRemove} aria-label={removeLabel} title={removeLabel} className="flex h-5 w-5 items-center justify-center rounded-full border border-divider-strong bg-paper text-ink-soft shadow hover:text-danger">
          <X size={11} />
        </button>
      )}
    </div>
  );
}

function AddSlot({ onClick, label }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={label}
      title={label}
      className="flex h-7 w-7 items-center justify-center rounded-full border border-dashed border-divider-strong text-ink-muted opacity-50 transition-opacity hover:border-primary hover:text-primary hover:opacity-100"
    >
      <Plus size={12} />
    </button>
  );
}

// ---------------------------------------------------------------------------
// BINARY TREE (level-order array)
// ---------------------------------------------------------------------------
export function BinaryTreeDiagram({ data, updateData }) {
  const { readOnly } = useDiagram();
  const nodes = data.nodes || [];
  const visited = data.visited || [];
  const current = data.currentNode ?? -1;
  const root = binaryTreeFromArray(nodes, { withAddSlots: !readOnly, maxDepth: 4 });

  const setNode = (i, v) => {
    const next = [...nodes];
    while (next.length <= i) next.push('');
    next[i] = v;
    updateData({ nodes: trimTrailingEmpty(next), visited: [], currentNode: -1 });
  };
  const removeSubtree = (i) => {
    const next = [...nodes];
    const clear = (k) => { if (k >= next.length) return; next[k] = ''; clear(2 * k + 1); clear(2 * k + 2); };
    clear(i);
    updateData({ nodes: trimTrailingEmpty(next), visited: [], currentNode: -1 });
  };

  const count = nodes.filter((v) => v !== '' && v != null).length;
  const height = root ? Math.floor(Math.log2(Math.max(...nodes.map((v, i) => (v !== '' && v != null ? i + 1 : 1))))) + 1 : 0;

  if (!root) {
    return (
      <div className="flex flex-col items-center gap-2 py-6">
        <span className="text-xs text-ink-muted">empty tree</span>
        <ToolButton onClick={() => setNode(0, '1')}>+ Add root</ToolButton>
      </div>
    );
  }

  return (
    <div className="flex w-full flex-col items-center gap-3">
      <TreeView
        label="Binary tree"
        root={root}
        nodeWidth={44}
        nodeHeight={44}
        renderNode={(n) => {
          const tone = n.index === current ? 'focus' : visited.includes(n.index) ? 'visited' : 'base';
          return (
            <div className={`group relative flex h-11 w-11 items-center justify-center rounded-full border-2 ${TONE[tone]}`}>
              <EditableCell label={`Node at index ${n.index}`} value={n.value} onChange={(v) => setNode(n.index, v)} fill className="px-1" />
              <NodeActions onRemove={() => removeSubtree(n.index)} removeLabel="Remove this node and its subtree" />
            </div>
          );
        }}
        renderGhost={readOnly ? undefined : (g) => <AddSlot label={`Add a child at index ${g.index}`} onClick={() => setNode(g.index, '?')} />}
      />
      <Legend items={[['focus', 'current'], ['visited', 'visited']]} />
      <Footnote>{count} node{count === 1 ? '' : 's'} · height {height} · stored level-order: [{nodes.map((v) => (v === '' ? '·' : v)).join(', ')}]</Footnote>
    </div>
  );
}

// ---------------------------------------------------------------------------
// HEAP
// ---------------------------------------------------------------------------
export function HeapDiagram({ data, updateData }) {
  const kind = data.kind === 'max' ? 'max' : 'min';
  const nodes = (data.nodes || []).filter((v) => v != null);
  const highlight = data.highlight || [];
  const violation = heapViolation(nodes, kind);
  const parentOfViolation = violation > 0 ? Math.floor((violation - 1) / 2) : -1;
  const root = binaryTreeFromArray(nodes.map((v) => (v === '' ? '·' : v)));

  const setNode = (i, v) => { const next = [...nodes]; next[i] = v; updateData({ nodes: next, highlight: [] }); };
  const toneFor = (i) => (i === violation || i === parentOfViolation ? 'compare' : highlight.includes(i) ? 'focus' : i === 0 ? 'active' : 'base');

  return (
    <div className="flex w-full flex-col items-center gap-3">
      <Toolbar>
        <ToolButton active={kind === 'min'} onClick={() => updateData({ kind: 'min', highlight: [] })}>Min-heap</ToolButton>
        <ToolButton active={kind === 'max'} onClick={() => updateData({ kind: 'max', highlight: [] })}>Max-heap</ToolButton>
        <ToolButton onClick={() => updateData({ nodes: [...nodes, ''], highlight: [] })}>+ Slot</ToolButton>
        <ToolButton tone="danger" disabled={!nodes.length} onClick={() => updateData({ nodes: nodes.slice(0, -1), highlight: [] })}>− Last</ToolButton>
      </Toolbar>
      {root ? (
        <TreeView
          label={`${kind}-heap`}
          root={root}
          renderNode={(n) => (
            <div className={`flex h-11 w-11 items-center justify-center rounded-full border-2 ${TONE[toneFor(n.index)]}`}>
              <EditableCell numeric label={`Heap index ${n.index}`} value={nodes[n.index]} onChange={(v) => setNode(n.index, v)} fill className="px-1" />
            </div>
          )}
        />
      ) : (
        <span className="py-4 text-xs text-ink-muted">empty heap</span>
      )}
      <div className="flex items-center gap-1" aria-label="Array representation">
        <span className="font-mono text-ink-muted">[</span>
        {nodes.map((v, i) => (
          <span key={i} className={`rounded border px-1.5 font-mono text-[11px] ${TONE[toneFor(i)]}`} title={`index ${i}`}>{v === '' ? '·' : v}</span>
        ))}
        <span className="font-mono text-ink-muted">]</span>
      </div>
      <Footnote>
        {violation === -1 && nodes.length > 0 && <span className="text-green-600 dark:text-green-400">✓ valid {kind}-heap · </span>}
        {violation > 0 && <span className="text-danger">✗ index {violation} breaks the {kind}-heap property · </span>}
        parent(i) = ⌊(i−1)/2⌋ · children 2i+1, 2i+2
      </Footnote>
    </div>
  );
}

// ---------------------------------------------------------------------------
// SEGMENT TREE (built automatically from the array)
// ---------------------------------------------------------------------------
const toTreeView = (node) => node && ({ key: `s-${node.id}`, id: node.id, l: node.l, r: node.r, value: node.value, children: node.children.map(toTreeView) });

export function SegmentTreeDiagram({ data, updateData }) {
  // Older diagrams stored a fixed 7-node tree; recover its 4 leaves as the array.
  const array = data.array || (Array.isArray(data.nodes) && data.nodes.length === 7 ? data.nodes.slice(3) : ['2', '4', '1', '5']);
  const op = data.op || 'sum';
  const states = data.states || {};
  const root = toTreeView(buildSegmentTree(array, op));
  const setArray = (next) => updateData({ array: next, states: {} });
  const tone = { covered: 'done', partial: 'focus', outside: 'muted' };

  return (
    <div className="flex w-full flex-col items-center gap-3">
      <Toolbar>
        {['sum', 'min', 'max'].map((o) => (
          <ToolButton key={o} active={op === o} onClick={() => updateData({ op: o, array, states: {} })}>{o}</ToolButton>
        ))}
        <ToolButton onClick={() => setArray([...array, '0'])}>+ Element</ToolButton>
        <ToolButton tone="danger" disabled={array.length <= 1} onClick={() => setArray(array.slice(0, -1))}>− Element</ToolButton>
      </Toolbar>
      {root && (
        <TreeView
          label="Segment tree"
          root={root}
          nodeWidth={58}
          nodeHeight={42}
          gapX={8}
          gapY={34}
          renderNode={(n) => (
            <div className={`flex h-[42px] w-[58px] flex-col items-center justify-center rounded-md border ${TONE[tone[states[n.id]] || (n.l === n.r ? 'visited' : 'base')]}`}>
              <span className="font-mono text-xs font-bold text-ink">{n.value}</span>
              <span className="font-mono text-[9px] text-ink-muted">{n.l === n.r ? `[${n.l}]` : `[${n.l}..${n.r}]`}</span>
            </div>
          )}
        />
      )}
      <div className="flex flex-wrap items-center justify-center gap-1" aria-label="Base array">
        <span className="mr-1 text-[11px] text-ink-muted">array</span>
        {array.map((v, i) => (
          <span key={i} className={`flex flex-col items-center rounded border ${TONE.base}`}>
            <EditableCell numeric label={`Array index ${i}`} value={v} onChange={(val) => setArray(array.map((x, j) => (j === i ? val : x)))} />
          </span>
        ))}
      </div>
      <Legend items={[['done', 'fully inside the query'], ['focus', 'partial overlap']]} />
      <Footnote>each node = {op} of its range · build O(n) · query/update O(log n)</Footnote>
    </div>
  );
}

// ---------------------------------------------------------------------------
// RECURSION TREE (any shape)
// ---------------------------------------------------------------------------
function legacyRecursionTree(d) {
  const leaf = (label, edge) => ({ label: label || '', edge: edge || 'forward', children: [] });
  return {
    label: d.root || 'solve(0)',
    children: [
      { ...leaf(d.left, d.edgeLeft), children: [leaf(d.leftLeft, d.edgeLeftLeft), leaf(d.leftRight, d.edgeLeftRight)] },
      { ...leaf(d.right, d.edgeRight), children: [leaf(d.rightLeft, d.edgeRightLeft), leaf(d.rightRight, d.edgeRightRight)] },
    ],
  };
}

const withKeys = (node, path = []) => ({
  ...node,
  key: `r-${path.join('-')}`,
  path,
  children: (node.children || []).map((c, i) => withKeys(c, [...path, i])),
});

const updateAtPath = (tree, path, fn) => {
  if (!path.length) return fn(tree);
  const [head, ...rest] = path;
  return { ...tree, children: tree.children.map((c, i) => (i === head ? updateAtPath(c, rest, fn) : c)) };
};

export function RecursionTreeDiagram({ data, updateData }) {
  const { readOnly } = useDiagram();
  const tree = data.tree || legacyRecursionTree(data);
  const write = (next) => updateData({ tree: next });
  const root = withKeys(tree);

  return (
    <div className="flex w-full flex-col items-center gap-3">
      <TreeView
        label="Recursion tree"
        root={root}
        nodeWidth={92}
        nodeHeight={34}
        gapX={10}
        gapY={40}
        edgeStyle={(_parent, child) => ({
          className: child.edge === 'backtrack' ? 'text-red-500' : 'text-green-500',
          dashed: child.edge === 'backtrack',
          width: 2,
          onClick: readOnly ? undefined : () => write(updateAtPath(tree, child.path, (n) => ({ ...n, edge: n.edge === 'backtrack' ? 'forward' : 'backtrack' }))),
          title: 'Click to toggle forward / backtrack',
        })}
        renderNode={(n) => (
          <div className={`group relative flex h-[34px] w-[92px] items-center justify-center rounded-md border ${n.path.length === 0 ? TONE.active : TONE.base}`}>
            <EditableCell label="Call" value={n.label} onChange={(v) => write(updateAtPath(tree, n.path, (x) => ({ ...x, label: v })))} fill className="px-1.5 text-[11px]" />
            <NodeActions
              addLabel="Add a recursive call"
              onAdd={() => write(updateAtPath(tree, n.path, (x) => ({ ...x, children: [...(x.children || []), { label: 'f()', edge: 'forward', children: [] }] })))}
              onRemove={n.path.length ? () => write(updateAtPath(tree, n.path.slice(0, -1), (p) => ({ ...p, children: p.children.filter((_, i) => i !== n.path[n.path.length - 1]) }))) : undefined}
              removeLabel="Remove this call and its subtree"
            />
          </div>
        )}
      />
      <div className="flex flex-wrap items-center justify-center gap-x-4 gap-y-1 text-[11px] text-ink-muted">
        <span className="flex items-center gap-1.5"><span className="inline-block h-0.5 w-5 bg-green-500" /> forward call</span>
        <span className="flex items-center gap-1.5"><span className="inline-block h-0.5 w-5 border-t-2 border-dashed border-red-500" /> backtrack / pruned</span>
        {!readOnly && <span>· click an edge to toggle · hover a call to add/remove</span>}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// TRIE
// ---------------------------------------------------------------------------
const trieView = (children, prefix = '') => children.map((c, i) => {
  const path = prefix ? `${prefix}-${i}` : String(i);
  return { ...c, key: `t-${path}`, pathKey: path, children: trieView(c.children || [], path) };
});

const updateTrie = (children, pathKey, fn) => {
  const [head, ...rest] = pathKey.split('-').map(Number);
  return children.map((c, i) => {
    if (i !== head) return c;
    return rest.length ? { ...c, children: updateTrie(c.children || [], rest.join('-'), fn) } : fn(c);
  });
};

const removeTrie = (children, pathKey) => {
  const parts = pathKey.split('-').map(Number);
  if (parts.length === 1) return children.filter((_, i) => i !== parts[0]);
  return updateTrie(children, parts.slice(0, -1).join('-'), (p) => ({ ...p, children: p.children.filter((_, i) => i !== parts[parts.length - 1]) }));
};

const countWords = (children) => children.reduce((n, c) => n + (c.isWord ? 1 : 0) + countWords(c.children || []), 0);

export function TrieDiagram({ data, updateData }) {
  const { readOnly } = useDiagram();
  const children = data.children || [];
  const highlight = new Set(data.highlight || []);
  const write = (next) => updateData({ children: next, highlight: [] });
  const root = { key: 't-root', isRoot: true, children: trieView(children) };

  return (
    <div className="flex w-full flex-col items-center gap-3">
      <TreeView
        label="Trie"
        root={root}
        nodeWidth={38}
        nodeHeight={38}
        gapX={10}
        gapY={34}
        renderNode={(n) => {
          if (n.isRoot) {
            return (
              <div className={`group relative flex h-[30px] items-center rounded-lg border px-2.5 text-[11px] font-bold text-primary ${TONE.active}`}>
                root
                <NodeActions addLabel="Add a first letter" onAdd={() => write([...children, { char: '?', isWord: false, children: [] }])} />
              </div>
            );
          }
          const tone = highlight.has(n.pathKey) ? 'focus' : n.isWord ? 'done' : 'base';
          return (
            <div className={`group relative flex h-[34px] w-[34px] items-center justify-center rounded-full border-2 ${TONE[tone]}`}>
              <EditableCell label="Letter" value={n.char} fill className="px-1" onChange={(v) => write(updateTrie(children, n.pathKey, (c) => ({ ...c, char: v.slice(-1) })))} />
              {!readOnly && (
                <button
                  type="button"
                  onClick={() => write(updateTrie(children, n.pathKey, (c) => ({ ...c, isWord: !c.isWord })))}
                  title={n.isWord ? 'Unmark end of word' : 'Mark as end of a word'}
                  aria-label={n.isWord ? 'Unmark end of word' : 'Mark as end of a word'}
                  aria-pressed={!!n.isWord}
                  className={`absolute -bottom-2 left-1/2 h-3 w-3 -translate-x-1/2 rounded-full border ${n.isWord ? 'border-green-600 bg-green-500' : 'border-divider-strong bg-paper'}`}
                />
              )}
              <NodeActions
                onAdd={() => write(updateTrie(children, n.pathKey, (c) => ({ ...c, children: [...(c.children || []), { char: '?', isWord: false, children: [] }] })))}
                onRemove={() => write(removeTrie(children, n.pathKey))}
              />
            </div>
          );
        }}
      />
      <Legend items={[['done', 'end of a word'], ['focus', 'current path']]} />
      <Footnote>{countWords(children)} word{countWords(children) === 1 ? '' : 's'}{!readOnly ? ' · click the dot under a letter to mark a word end' : ''}</Footnote>
    </div>
  );
}
