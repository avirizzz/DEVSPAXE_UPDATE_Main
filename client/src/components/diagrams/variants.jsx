import { useState } from 'react';
import { X } from 'lucide-react';
import { useDiagram } from './context';
import { EditableCell, ToolButton, Toolbar, Legend, Footnote, Stage } from './common';
import { TONE } from './tones';
import { Cell } from './linear';
import TreeView from './TreeView';
import { BinaryTreeDiagram } from './trees';
import {
  bstViolation, simulateBstInsert, simulateBstSearch, simulateBstDelete,
  placeEntries, applyUnionFindOp,
} from '../../lib/simulatorVariants';

const setAt = (arr, i, v) => { const next = [...arr]; next[i] = v; return next; };
const present = (v) => v !== '' && v != null;

// ---------------------------------------------------------------------------
// DEQUE (index 0 = front)
// ---------------------------------------------------------------------------
export function DequeDiagram({ data, updateData }) {
  const items = data.items || [];
  const highlight = data.highlight || [];
  const edit = (next) => updateData({ items: next, highlight: [] });
  return (
    <div className="flex w-full flex-col items-center gap-3">
      <Toolbar>
        <ToolButton onClick={() => edit(['', ...items])}>+ Front</ToolButton>
        <ToolButton onClick={() => edit([...items, ''])}>+ Back</ToolButton>
        <ToolButton tone="danger" disabled={!items.length} onClick={() => edit(items.slice(1))}>− Front</ToolButton>
        <ToolButton tone="danger" disabled={!items.length} onClick={() => edit(items.slice(0, -1))}>− Back</ToolButton>
      </Toolbar>
      {items.length === 0 ? (
        <div className="rounded-lg border border-dashed border-divider-strong px-8 py-4 text-xs text-ink-muted">empty deque</div>
      ) : (
        <Stage>
          <div className="flex items-start">
            <span className="mr-2 mt-2.5 font-mono text-xs text-ink-muted" aria-hidden="true">⇄</span>
            {items.map((item, i) => (
              <div key={i} className="-ml-px flex flex-col items-center">
                <Cell
                  tone={highlight.includes(i) ? 'active' : i === 0 ? 'done' : i === items.length - 1 ? 'visited' : 'base'}
                  className={`${i === 0 ? 'rounded-l-lg' : ''} ${i === items.length - 1 ? 'rounded-r-lg' : ''}`}
                >
                  <EditableCell label={`Deque element ${i}`} value={item} onChange={(v) => updateData({ items: setAt(items, i, v) })} />
                </Cell>
                <span className="mt-1 h-4 font-mono text-[10px] font-bold">
                  {i === 0 && <span className="text-green-600 dark:text-green-400">front</span>}
                  {i === items.length - 1 && i !== 0 && <span className="text-sky-600 dark:text-sky-400">back</span>}
                </span>
              </div>
            ))}
            <span className="ml-2 mt-2.5 font-mono text-xs text-ink-muted" aria-hidden="true">⇄</span>
          </div>
        </Stage>
      )}
      <Footnote>double-ended · push and pop at either end in O(1) · size = {items.length}</Footnote>
    </div>
  );
}

// ---------------------------------------------------------------------------
// CIRCULAR QUEUE — a fixed ring; head and tail chase each other round it
// ---------------------------------------------------------------------------
export function CircularQueueDiagram({ data, updateData }) {
  const slots = data.slots || [];
  const cap = Math.max(2, slots.length);
  const head = ((data.head ?? 0) % cap + cap) % cap;
  const count = Math.min(data.count ?? 0, cap);
  const tail = (head + count) % cap;
  const flash = data.highlight ?? -1;
  const full = count === cap;

  // Re-pack with the head at slot 0 so resizing never splits the live items.
  const repack = (newCap) => {
    const live = Array.from({ length: count }, (_, i) => slots[(head + i) % cap]);
    return { slots: Array.from({ length: newCap }, (_, i) => (i < live.length ? live[i] : '')), head: 0, count: Math.min(count, newCap), highlight: -1 };
  };

  const enqueue = () => {
    if (full) return;
    updateData({ slots: setAt(slots, tail, ''), count: count + 1, highlight: tail });
  };
  const dequeue = () => {
    if (!count) return;
    updateData({ slots: setAt(slots, head, ''), head: (head + 1) % cap, count: count - 1, highlight: -1 });
  };

  const SIZE = 40;
  const R = Math.max(72, cap * 14);
  const box = 2 * R + SIZE + 24;
  const isLive = (i) => ((i - head + cap) % cap) < count;

  return (
    <div className="flex w-full flex-col items-center gap-3">
      <Toolbar>
        <ToolButton onClick={enqueue} disabled={full}>+ Enqueue</ToolButton>
        <ToolButton tone="danger" onClick={dequeue} disabled={!count}>− Dequeue</ToolButton>
        <ToolButton onClick={() => updateData(repack(cap + 1))} disabled={cap >= 12}>+ Slot</ToolButton>
        <ToolButton tone="danger" onClick={() => updateData(repack(cap - 1))} disabled={cap <= 2 || cap - 1 < count}>− Slot</ToolButton>
      </Toolbar>
      <Stage>
        <div className="relative" style={{ width: box, height: box }} role="group" aria-label={`Circular queue, ${count} of ${cap} slots used`}>
          <svg className="absolute inset-0 text-divider-strong" width={box} height={box} aria-hidden="true">
            <circle cx={box / 2} cy={box / 2} r={R} fill="none" stroke="currentColor" strokeWidth="1" strokeDasharray="3 5" />
          </svg>
          <div className="absolute inset-0 flex flex-col items-center justify-center text-center">
            <span className="font-mono text-lg text-ink">{count}<span className="text-ink-muted"> / {cap}</span></span>
            <span className="text-[10px] text-ink-muted">{full ? 'FULL' : count === 0 ? 'EMPTY' : 'used'}</span>
          </div>
          {Array.from({ length: cap }, (_, i) => {
            const a = -Math.PI / 2 + (2 * Math.PI * i) / cap;
            const x = box / 2 + R * Math.cos(a) - SIZE / 2, y = box / 2 + R * Math.sin(a) - SIZE / 2;
            const live = isLive(i);
            const isHead = i === head && count > 0;
            const isTail = i === tail && !full;
            const tone = i === flash ? 'focus' : live ? (isHead ? 'done' : 'active') : 'muted';
            // labels sit outside the ring, pushed away from the centre
            const lx = Math.cos(a) * 30, ly = Math.sin(a) * 30;
            return (
              <div key={i} className="absolute" style={{ left: x, top: y, width: SIZE, height: SIZE }}>
                <div className={`flex h-full w-full items-center justify-center rounded-lg border ${TONE[tone]} ${isTail ? 'border-dashed !border-sky-500' : ''}`}>
                  {live ? (
                    <EditableCell label={`Slot ${i}`} value={slots[i]} onChange={(v) => updateData({ slots: setAt(slots, i, v) })} fill />
                  ) : (
                    <span className="font-mono text-[10px] text-ink-muted">{i}</span>
                  )}
                </div>
                {live && <span className="pointer-events-none absolute -left-1 -top-1.5 rounded bg-surface px-0.5 font-mono text-[8px] text-ink-muted">{i}</span>}
                {(isHead || isTail) && (
                  <span className="pointer-events-none absolute whitespace-nowrap font-mono text-[10px] font-bold" style={{ left: SIZE / 2 + lx - 14, top: SIZE / 2 + ly - 6 }}>
                    {isHead && <span className="text-green-600 dark:text-green-400">head</span>}
                    {isHead && isTail && ' '}
                    {isTail && <span className="text-sky-600 dark:text-sky-400">tail</span>}
                  </span>
                )}
              </div>
            );
          })}
        </div>
      </Stage>
      <Legend items={[['done', 'head (next to dequeue)'], ['active', 'queued'], ['visited', 'tail (next free slot)']]} />
      <Footnote>
        tail = (head + count) mod {cap} = {tail} · enqueue writes at the tail, dequeue reads at the head, and both wrap past slot {cap - 1} back to 0
      </Footnote>
    </div>
  );
}

// ---------------------------------------------------------------------------
// HASH TABLE — open addressing (linear / quadratic probing)
// ---------------------------------------------------------------------------
export function HashProbeDiagram({ data, updateData }) {
  const { readOnly } = useDiagram();
  const entries = data.entries || [];
  const size = Math.max(2, data.size || 7);
  const mode = data.probing === 'quadratic' ? 'quadratic' : 'linear';
  const { slots } = placeEntries({ ...data, size });
  const probed = new Set(data.probeSlots || []);
  const found = data.found ?? -1;
  const stored = new Set(slots.filter(Boolean).map((s) => s.key));
  const used = slots.filter(Boolean).length;
  const set = (i, patch) => updateData({ entries: setAt(entries, i, { ...entries[i], ...patch }), probeSlots: [], found: -1 });

  return (
    <div className="flex w-full flex-col items-center gap-3">
      <Toolbar>
        <ToolButton onClick={() => updateData({ entries: [...entries, { key: '', val: '' }], probeSlots: [], found: -1 })}>+ Pair</ToolButton>
        <ToolButton onClick={() => updateData({ size: size + 1, probeSlots: [], found: -1 })} disabled={size >= 16}>+ Slot</ToolButton>
        <ToolButton tone="danger" onClick={() => updateData({ size: size - 1, probeSlots: [], found: -1 })} disabled={size <= 2}>− Slot</ToolButton>
        <ToolButton active={mode === 'linear'} onClick={() => updateData({ probing: 'linear', probeSlots: [], found: -1 })}>Linear</ToolButton>
        <ToolButton active={mode === 'quadratic'} onClick={() => updateData({ probing: 'quadratic', probeSlots: [], found: -1 })}>Quadratic</ToolButton>
      </Toolbar>
      <div className="flex flex-wrap items-start justify-center gap-6">
        <table className="border-collapse text-xs">
          <thead>
            <tr className="text-[10px] uppercase tracking-wider text-ink-muted">
              <th className="px-2 pb-1 font-semibold">key</th>
              <th className="px-2 pb-1 font-semibold">value</th>
              <th className="px-2 pb-1 font-semibold">hash</th>
              {!readOnly && <th aria-label="Actions" />}
            </tr>
          </thead>
          <tbody>
            {entries.map((e, i) => {
              const home = present(e.key) ? [...String(e.key)].reduce((sum, ch) => sum + ch.charCodeAt(0), 0) % size : null;
              const lost = present(e.key) && !stored.has(e.key);
              return (
                <tr key={i} className="border-t border-divider">
                  <td><EditableCell label={`Key ${i}`} value={e.key} onChange={(v) => set(i, { key: v })} minWidth={56} className="text-left" /></td>
                  <td><EditableCell label={`Value ${i}`} value={e.val} onChange={(v) => set(i, { val: v })} minWidth={56} className="text-left" /></td>
                  <td className={`px-2 text-center font-mono ${lost ? 'text-danger' : 'text-ink-muted'}`} title={lost ? 'No free slot — the table is full' : undefined}>{lost ? 'full' : home ?? '·'}</td>
                  {!readOnly && (
                    <td><button type="button" aria-label={`Remove ${e.key || 'pair'}`} onClick={() => updateData({ entries: entries.filter((_, j) => j !== i), probeSlots: [], found: -1 })} className="rounded px-1.5 text-ink-muted hover:text-danger"><X size={11} /></button></td>
                  )}
                </tr>
              );
            })}
            {!entries.length && <tr><td colSpan={4} className="px-2 py-3 text-center text-ink-muted">no pairs</td></tr>}
          </tbody>
        </table>

        <div className="flex flex-col gap-1" aria-label="Slots">
          {slots.map((slot, i) => {
            const tone = i === found ? 'done' : probed.has(i) ? 'visited' : slot ? (slot.probes > 1 ? 'focus' : 'base') : 'muted';
            return (
              <div key={i} className="flex items-center gap-2">
                <span className="w-4 text-right font-mono text-[10px] text-ink-muted">{i}</span>
                <div className={`flex h-8 min-w-[150px] items-center justify-between gap-3 rounded-md border px-2.5 font-mono text-xs text-ink ${TONE[tone]}`}>
                  {slot ? (
                    <>
                      <span>{slot.key}<span className="text-ink-muted">: {slot.val}</span></span>
                      {slot.probes > 1 && <span className="text-[10px] text-amber-600 dark:text-amber-400" title={`Hashed to ${slot.home}, found it taken, probed ${slot.probes - 1} time${slot.probes > 2 ? 's' : ''}`}>home {slot.home}</span>}
                    </>
                  ) : <span className="text-ink-muted">empty</span>}
                </div>
              </div>
            );
          })}
        </div>
      </div>
      <Legend items={[['focus', 'displaced by a collision'], ['visited', 'probed'], ['done', 'found / stored']]} />
      <Footnote>hash = (sum of character codes) mod {size} · {mode === 'linear' ? 'on a collision try the next slot (wraps around)' : 'on a collision try home + 1², + 2², …'} · load {used}/{size}</Footnote>
    </div>
  );
}

// ---------------------------------------------------------------------------
// BINARY SEARCH TREE — the binary tree plus insert / search / delete
// ---------------------------------------------------------------------------
export function BstDiagram({ data, updateData }) {
  const { readOnly } = useDiagram();
  const nodes = data.nodes || [];
  const [value, setValue] = useState('');
  const [msg, setMsg] = useState('');
  const bad = bstViolation(nodes);

  const act = (kind) => {
    try {
      const run = { insert: simulateBstInsert, search: simulateBstSearch, delete: simulateBstDelete }[kind];
      const steps = run({ nodes }, { value });
      const end = steps[steps.length - 1];
      setMsg(end.caption);
      if (kind === 'search') updateData({ visited: end.visited, currentNode: end.currentNode });
      else { updateData({ nodes: end.nodes, visited: end.visited, currentNode: end.currentNode }); if (kind === 'delete') setValue(''); }
    } catch (err) {
      setMsg(err.message);
    }
  };

  return (
    <div className="flex w-full flex-col items-center gap-3">
      {!readOnly && (
        <Toolbar>
          <input
            aria-label="Value"
            value={value}
            onChange={(e) => setValue(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter') act('insert'); }}
            placeholder="value"
            inputMode="decimal"
            className="w-20 rounded-md border border-divider bg-surface px-2 py-1 text-center font-mono text-xs text-ink outline-none focus:border-primary/50"
          />
          <ToolButton onClick={() => act('insert')} disabled={value === ''}>Insert</ToolButton>
          <ToolButton onClick={() => act('search')} disabled={value === ''}>Search</ToolButton>
          <ToolButton tone="danger" onClick={() => act('delete')} disabled={value === ''}>Delete</ToolButton>
        </Toolbar>
      )}
      {msg && !readOnly && <p role="status" className="max-w-md text-center text-[11px] text-ink-soft">{msg}</p>}
      <BinaryTreeDiagram data={data} updateData={updateData} />
      <p role="status" className={`text-[11px] font-medium ${bad < 0 ? 'text-green-600 dark:text-green-400' : 'text-danger'}`}>
        {nodes.some(present) ? (bad < 0 ? '✓ valid search tree — every left subtree is smaller, every right subtree larger' : `✗ not a search tree — ${nodes[bad]} is on the wrong side of an ancestor`) : ''}
      </p>
    </div>
  );
}

// ---------------------------------------------------------------------------
// UNION-FIND — the parent array drawn as a forest
// ---------------------------------------------------------------------------
export function UnionFindDiagram({ data, updateData }) {
  const { readOnly } = useDiagram();
  const parent = data.parent || [];
  const rank = data.rank || [];
  const n = parent.length;
  const highlight = data.highlight || [];
  const compress = data.compress !== false;
  const byRank = data.byRank !== false;
  const [a, setA] = useState('0');
  const [b, setB] = useState('1');
  const [err, setErr] = useState('');

  const childrenOf = parent.map(() => []);
  parent.forEach((p, i) => { if (p !== i && childrenOf[p]) childrenOf[p].push(i); });
  const build = (i) => ({ key: `u-${i}`, label: i, children: childrenOf[i].map(build) });
  const roots = parent.map((p, i) => (p === i ? i : -1)).filter((i) => i >= 0);

  const apply = (op) => {
    try {
      setErr('');
      updateData(applyUnionFindOp({ parent, rank, compress, byRank }, op));
    } catch (e) { setErr(e.message); }
  };
  const reset = () => updateData({ parent: parent.map((_, i) => i), rank: parent.map(() => 0), highlight: [], caption: undefined });
  // only a lone last element can go — removing one that others hang from would orphan them
  const canRemove = n > 1 && parent[n - 1] === n - 1 && !parent.some((p, i) => p === n - 1 && i !== n - 1);

  return (
    <div className="flex w-full flex-col items-center gap-3">
      {!readOnly && (
        <Toolbar>
          <input aria-label="First element" value={a} onChange={(e) => setA(e.target.value)} inputMode="numeric" className="w-10 rounded-md border border-divider bg-surface px-1 py-1 text-center font-mono text-xs text-ink outline-none focus:border-primary/50" />
          <input aria-label="Second element" value={b} onChange={(e) => setB(e.target.value)} inputMode="numeric" className="w-10 rounded-md border border-divider bg-surface px-1 py-1 text-center font-mono text-xs text-ink outline-none focus:border-primary/50" />
          <ToolButton onClick={() => apply(`union ${a} ${b}`)}>Union</ToolButton>
          <ToolButton onClick={() => apply(`find ${a}`)}>Find first</ToolButton>
          <ToolButton active={byRank} onClick={() => updateData({ byRank: !byRank })} title="Attach the shallower tree under the deeper one">By rank</ToolButton>
          <ToolButton active={compress} onClick={() => updateData({ compress: !compress })} title="After a find, point every node on the path at the root">Compression</ToolButton>
          <ToolButton onClick={() => updateData({ parent: [...parent, n], rank: [...rank, 0], highlight: [] })} disabled={n >= 16}>+ Element</ToolButton>
          <ToolButton tone="danger" onClick={() => updateData({ parent: parent.slice(0, -1), rank: rank.slice(0, -1), highlight: [] })} disabled={!canRemove}>− Element</ToolButton>
          <ToolButton tone="danger" onClick={reset}>Reset</ToolButton>
        </Toolbar>
      )}
      {err && <p role="alert" className="text-[11px] text-danger">{err}</p>}
      <div className="flex flex-wrap items-start justify-center gap-x-8 gap-y-4" role="group" aria-label="Disjoint sets">
        {roots.map((r) => (
          <TreeView
            key={r}
            label={`Set rooted at ${r}`}
            root={build(r)}
            nodeWidth={38}
            nodeHeight={38}
            gapX={10}
            gapY={30}
            inline
            renderNode={(node) => {
              const i = node.label;
              const isRoot = parent[i] === i;
              return (
                <div className={`relative flex h-9 w-9 items-center justify-center rounded-full border-2 font-mono text-xs font-semibold text-ink ${TONE[highlight.includes(i) ? 'focus' : isRoot ? 'active' : 'base']}`} title={isRoot ? `${i} is a root` : `parent of ${i} is ${parent[i]}`}>
                  {i}
                  {isRoot && byRank && <span className="absolute -right-2.5 -top-2 rounded bg-surface px-0.5 text-[8px] text-ink-muted">r{rank[i] ?? 0}</span>}
                </div>
              );
            }}
          />
        ))}
      </div>
      <div className="overflow-x-auto" role="group" aria-label="Parent array">
        <table className="border-collapse text-center font-mono text-xs">
          <tbody>
            <tr><th className="pr-2 text-right text-[10px] font-normal text-ink-muted">index</th>{parent.map((_, i) => <td key={i} className="min-w-[30px] text-[10px] text-ink-muted">{i}</td>)}</tr>
            <tr><th className="pr-2 text-right text-[10px] font-normal text-ink-muted">parent</th>{parent.map((p, i) => <td key={i} className={`h-8 min-w-[30px] border border-divider-strong ${highlight.includes(i) ? 'bg-amber-500/20' : p === i ? 'bg-primary/10' : ''}`}>{p}</td>)}</tr>
          </tbody>
        </table>
      </div>
      <Legend items={[['active', 'root of a set'], ['focus', 'touched by the last operation']]} />
      <Footnote>{roots.length} set{roots.length === 1 ? '' : 's'} · elements 0–{n - 1} · a root is its own parent</Footnote>
    </div>
  );
}
