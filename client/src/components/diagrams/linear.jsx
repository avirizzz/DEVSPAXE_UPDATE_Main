import { useDiagram } from './context';
import { EditableCell, ToolButton, Toolbar, Legend, Footnote, Stage } from './common';
import { TONE } from './tones';

const setAt = (arr, i, v) => { const next = [...arr]; next[i] = v; return next; };
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

function IndexLabel({ i, highlighted, onToggle }) {
  const { readOnly } = useDiagram();
  if (readOnly || !onToggle) return <span className="mt-1 font-mono text-[10px] text-ink-muted">{i}</span>;
  return (
    <button
      type="button"
      onClick={onToggle}
      title="Highlight this cell"
      aria-pressed={highlighted}
      className={`mt-1 rounded px-1 font-mono text-[10px] ${highlighted ? 'bg-primary/20 text-primary' : 'text-ink-muted hover:text-ink'}`}
    >
      {i}
    </button>
  );
}

export function Cell({ children, tone = 'base', className = '' }) {
  return <div className={`flex h-10 min-w-[42px] items-center justify-center border px-1.5 transition-colors ${TONE[tone]} ${className}`}>{children}</div>;
}

const toggleIn = (list, i) => (list.includes(i) ? list.filter((x) => x !== i) : [...list, i]);

// ---------------------------------------------------------------------------
// ARRAY
// ---------------------------------------------------------------------------
export function ArrayDiagram({ data, updateData }) {
  const items = data.items || [];
  const highlight = data.highlight || [];
  return (
    <div className="flex w-full flex-col items-center gap-3">
      <Toolbar>
        <ToolButton onClick={() => updateData({ items: [...items, ''] })}>+ Add</ToolButton>
        <ToolButton tone="danger" disabled={!items.length} onClick={() => updateData({ items: items.slice(0, -1), highlight: highlight.filter((h) => h < items.length - 1) })}>− Remove last</ToolButton>
      </Toolbar>
      <Stage>
        <div className="flex items-start">
          <span className="mr-1 mt-2 font-mono text-lg text-ink-muted">[</span>
          {items.map((item, i) => (
            <div key={i} className="flex flex-col items-center">
              <Cell tone={highlight.includes(i) ? 'active' : 'base'} className={`${i === 0 ? 'rounded-l' : ''} ${i === items.length - 1 ? 'rounded-r' : ''} -ml-px`}>
                <EditableCell label={`Index ${i}`} value={item} onChange={(v) => updateData({ items: setAt(items, i, v) })} />
              </Cell>
              <IndexLabel i={i} highlighted={highlight.includes(i)} onToggle={() => updateData({ highlight: toggleIn(highlight, i) })} />
            </div>
          ))}
          <span className="ml-1 mt-2 font-mono text-lg text-ink-muted">]</span>
        </div>
      </Stage>
      <Footnote>length = {items.length} · O(1) access by index</Footnote>
    </div>
  );
}

// ---------------------------------------------------------------------------
// STACK (index 0 = top)
// ---------------------------------------------------------------------------
export function StackDiagram({ data, updateData }) {
  const items = data.items || [];
  const highlight = data.highlight || [];
  return (
    <div className="flex flex-col items-center gap-3">
      <Toolbar>
        <ToolButton onClick={() => updateData({ items: ['', ...items], highlight: [] })}>+ Push</ToolButton>
        <ToolButton tone="danger" disabled={!items.length} onClick={() => updateData({ items: items.slice(1), highlight: [] })}>− Pop</ToolButton>
      </Toolbar>
      {items.length === 0 ? (
        <div className="rounded-lg border border-dashed border-divider-strong px-8 py-4 text-xs text-ink-muted">empty stack</div>
      ) : (
        <div className="flex flex-col items-stretch">
          {items.map((item, i) => (
            <div key={i} className="flex items-center gap-2">
              <span className="w-10 text-right font-mono text-[10px] font-bold text-primary">{i === 0 ? 'top →' : ''}</span>
              <Cell
                tone={highlight.includes(i) ? 'active' : i === 0 ? 'focus' : 'base'}
                className={`w-36 -mt-px ${i === 0 ? 'rounded-t-lg' : ''} ${i === items.length - 1 ? 'rounded-b-lg' : ''}`}
              >
                <EditableCell label={`Stack element ${i}`} value={item} onChange={(v) => updateData({ items: setAt(items, i, v) })} />
              </Cell>
              <span className="w-10 font-mono text-[10px] text-ink-muted">{items.length - 1 - i}</span>
            </div>
          ))}
        </div>
      )}
      <Footnote>LIFO · size = {items.length}</Footnote>
    </div>
  );
}

// ---------------------------------------------------------------------------
// QUEUE (index 0 = front)
// ---------------------------------------------------------------------------
export function QueueDiagram({ data, updateData }) {
  const items = data.items || [];
  const highlight = data.highlight || [];
  return (
    <div className="flex w-full flex-col items-center gap-3">
      <Toolbar>
        <ToolButton onClick={() => updateData({ items: [...items, ''], highlight: [] })}>+ Enqueue</ToolButton>
        <ToolButton tone="danger" disabled={!items.length} onClick={() => updateData({ items: items.slice(1), highlight: [] })}>− Dequeue</ToolButton>
      </Toolbar>
      {items.length === 0 ? (
        <div className="rounded-lg border border-dashed border-divider-strong px-8 py-4 text-xs text-ink-muted">empty queue</div>
      ) : (
        <Stage>
          <div className="flex items-start">
            {items.map((item, i) => (
              <div key={i} className="-ml-px flex flex-col items-center">
                <Cell
                  tone={highlight.includes(i) ? 'active' : i === 0 ? 'done' : i === items.length - 1 ? 'visited' : 'base'}
                  className={`${i === 0 ? 'rounded-l-lg' : ''} ${i === items.length - 1 ? 'rounded-r-lg' : ''}`}
                >
                  <EditableCell label={`Queue element ${i}`} value={item} onChange={(v) => updateData({ items: setAt(items, i, v) })} />
                </Cell>
                <span className="mt-1 h-4 font-mono text-[10px] font-bold">
                  {i === 0 && <span className="text-green-600 dark:text-green-400">front</span>}
                  {i === items.length - 1 && i !== 0 && <span className="text-sky-600 dark:text-sky-400">rear</span>}
                  {i === 0 && items.length === 1 && <span className="text-sky-600 dark:text-sky-400"> / rear</span>}
                </span>
              </div>
            ))}
          </div>
        </Stage>
      )}
      <Footnote>FIFO · dequeue from the front, enqueue at the rear · size = {items.length}</Footnote>
    </div>
  );
}

// ---------------------------------------------------------------------------
// LINKED LIST — singly, doubly, circular, circular doubly
// ---------------------------------------------------------------------------
const NODE_H = 44;
const GAP = 38;
const HEAD_W = 54;

function Arrows({ doubly }) {
  return (
    <svg width={GAP} height={doubly ? 26 : 14} className="shrink-0 text-ink-muted" aria-hidden="true">
      <line x1="3" y1={doubly ? 8 : 7} x2={GAP - 9} y2={doubly ? 8 : 7} stroke="currentColor" strokeWidth="1.5" />
      <polygon points={`${GAP - 9},${doubly ? 4 : 3} ${GAP - 2},${doubly ? 8 : 7} ${GAP - 9},${doubly ? 12 : 11}`} fill="currentColor" />
      {doubly && (
        <>
          <line x1="9" y1="19" x2={GAP - 3} y2="19" stroke="currentColor" strokeWidth="1.5" />
          <polygon points="9,15 2,19 9,23" fill="currentColor" />
        </>
      )}
    </svg>
  );
}

export function LinkedListDiagram({ data, updateData }) {
  const nodes = data.nodes || [];
  const highlight = data.highlight || [];
  const kind = ['singly', 'doubly', 'circular', 'dcircular'].includes(data.kind) ? data.kind : 'singly';
  const doubly = kind === 'doubly' || kind === 'dcircular';
  const circular = kind === 'circular' || kind === 'dcircular';
  const setKind = (d, c) => updateData({ kind: d ? (c ? 'dcircular' : 'doubly') : c ? 'circular' : 'singly' });
  // Pointers are derived from position — older data stored `next` per node and could disagree with the layout.
  const write = (next) => updateData({ nodes: next.map((n) => ({ val: n.val })) });
  const nodeW = doubly ? 118 : 92;
  const pitch = nodeW + GAP;
  const first = HEAD_W + nodeW / 2;
  const last = HEAD_W + (nodes.length - 1) * pitch + nodeW / 2;
  const n = nodes.length;
  const ptr = (hasLink) => <span className="text-xs text-ink-soft">{hasLink ? '•' : '∅'}</span>;

  return (
    <div className="flex w-full flex-col items-center gap-3">
      <Toolbar>
        <ToolButton onClick={() => write([...nodes, { val: '' }])}>+ Append</ToolButton>
        <ToolButton onClick={() => write([{ val: '' }, ...nodes])}>+ Prepend</ToolButton>
        <ToolButton tone="danger" disabled={!n} onClick={() => write(nodes.slice(0, -1))}>− Remove last</ToolButton>
        <ToolButton active={doubly} onClick={() => setKind(!doubly, circular)} title="Each node also points back to the previous one">Doubly</ToolButton>
        <ToolButton active={circular} onClick={() => setKind(doubly, !circular)} title="The last node points back to the first">Circular</ToolButton>
      </Toolbar>
      <Stage>
        <div className="relative" style={{ paddingBottom: circular ? 30 : 0 }}>
          <div className="flex items-center">
            <span className="mr-2 text-right font-mono text-[10px] font-bold text-primary" style={{ width: HEAD_W - 8 }}>head →</span>
            {n === 0 && <span className="font-mono text-xs text-ink-muted">null</span>}
            {nodes.map((node, i) => (
              <div key={i} className="flex items-center">
                <div className={`flex overflow-hidden rounded-lg border ${highlight.includes(i) ? TONE.active : TONE.base}`} style={{ width: nodeW, height: NODE_H }}>
                  {doubly && (
                    <div className="flex w-[26px] flex-col items-center justify-center border-r border-divider-strong">
                      <span className="text-[8px] leading-none text-ink-muted">prev</span>
                      {ptr(circular || i > 0)}
                    </div>
                  )}
                  <div className="flex min-w-0 flex-1 flex-col items-center justify-center px-1">
                    <span className="text-[9px] leading-none text-ink-muted">val</span>
                    <EditableCell label={`Node ${i} value`} value={node.val} onChange={(v) => write(setAt(nodes, i, { ...node, val: v }))} fill />
                  </div>
                  <div className="flex w-[26px] flex-col items-center justify-center border-l border-divider-strong">
                    <span className="text-[8px] leading-none text-ink-muted">next</span>
                    {ptr(circular || i < n - 1)}
                  </div>
                </div>
                {i < n - 1 && <Arrows doubly={doubly} />}
                {i === n - 1 && !circular && (
                  <>
                    <svg width="28" height="14" className="mx-0.5 shrink-0 text-ink-muted" aria-hidden="true">
                      <line x1="2" y1="7" x2="20" y2="7" stroke="currentColor" strokeWidth="1.5" />
                      <polygon points="20,3 27,7 20,11" fill="currentColor" />
                    </svg>
                    <span className="font-mono text-xs text-ink-muted">null</span>
                  </>
                )}
              </div>
            ))}
          </div>
          {circular && n >= 1 && (
            <svg className="absolute text-ink-muted" aria-hidden="true" style={{ left: 0, top: NODE_H }} width={last + 12} height={30} overflow="visible">
              {n > 1 ? (
                <>
                  <path d={`M ${last} 0 V 18 Q ${last} 24 ${last - 6} 24 H ${first + 6} Q ${first} 24 ${first} 18 V 4`} fill="none" stroke="currentColor" strokeWidth="1.5" />
                  <polygon points={`${first - 4},7 ${first},0 ${first + 4},7`} fill="currentColor" />
                  {doubly && <polygon points={`${last - 4},7 ${last},0 ${last + 4},7`} fill="currentColor" />}
                </>
              ) : (
                <>
                  <path d={`M ${first + 16} 0 V 14 Q ${first + 16} 22 ${first + 8} 22 H ${first - 8} Q ${first - 16} 22 ${first - 16} 14 V 4`} fill="none" stroke="currentColor" strokeWidth="1.5" />
                  <polygon points={`${first - 20},7 ${first - 16},0 ${first - 12},7`} fill="currentColor" />
                </>
              )}
            </svg>
          )}
        </div>
      </Stage>
      <Footnote>
        {kind === 'singly' && `nodes = ${n} · O(n) search · O(1) insert at head · one pointer per node`}
        {kind === 'doubly' && `nodes = ${n} · walk either way · O(1) delete when you hold the node · two pointers per node`}
        {kind === 'circular' && `nodes = ${n} · the last node's next is the head, so a walk never reaches null`}
        {kind === 'dcircular' && `nodes = ${n} · circular and doubly linked — head.prev is the tail, tail.next is the head`}
      </Footnote>
    </div>
  );
}

// ---------------------------------------------------------------------------
// HASH MAP (separate chaining)
// ---------------------------------------------------------------------------
const bucketOf = (key, buckets) => [...String(key)].reduce((s, ch) => s + ch.charCodeAt(0), 0) % buckets;

export function HashMapDiagram({ data, updateData }) {
  const { readOnly } = useDiagram();
  const entries = data.entries || [];
  const buckets = Math.max(1, data.buckets || 5);
  const chains = Array.from({ length: buckets }, () => []);
  entries.forEach((e, i) => { if (e.key !== '') chains[bucketOf(e.key, buckets)].push({ ...e, i }); });
  const collisions = chains.filter((c) => c.length > 1).length;

  return (
    <div className="flex w-full flex-col items-center gap-3">
      <Toolbar>
        <ToolButton onClick={() => updateData({ entries: [...entries, { key: '', val: '' }] })}>+ Pair</ToolButton>
        <ToolButton onClick={() => updateData({ buckets: Math.max(1, buckets - 1) })} disabled={buckets <= 1}>− Bucket</ToolButton>
        <ToolButton onClick={() => updateData({ buckets: buckets + 1 })}>+ Bucket</ToolButton>
      </Toolbar>
      <div className="flex flex-wrap items-start justify-center gap-6">
        <table className="border-collapse text-xs">
          <thead>
            <tr className="text-[10px] uppercase tracking-wider text-ink-muted">
              <th className="px-2 pb-1 font-semibold">key</th>
              <th className="px-2 pb-1 font-semibold">value</th>
              <th className="px-2 pb-1 font-semibold">bucket</th>
              {!readOnly && <th aria-label="Actions" />}
            </tr>
          </thead>
          <tbody>
            {entries.map((e, i) => (
              <tr key={i} className="border-t border-divider">
                <td className="px-1 py-1"><EditableCell label={`Key ${i}`} value={e.key} onChange={(v) => updateData({ entries: setAt(entries, i, { ...e, key: v }) })} /></td>
                <td className="px-1 py-1"><EditableCell label={`Value ${i}`} value={e.val} onChange={(v) => updateData({ entries: setAt(entries, i, { ...e, val: v }) })} /></td>
                <td className="px-2 text-center font-mono text-ink-muted">{e.key === '' ? '—' : bucketOf(e.key, buckets)}</td>
                {!readOnly && (
                  <td>
                    <button type="button" aria-label={`Remove ${e.key || 'pair'}`} onClick={() => updateData({ entries: entries.filter((_, j) => j !== i) })} className="rounded px-1.5 text-ink-muted hover:text-danger">×</button>
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
        <div className="flex flex-col gap-1" aria-label="Buckets">
          {chains.map((chain, b) => (
            <div key={b} className="flex items-center gap-1.5">
              <span className={`flex h-7 w-8 items-center justify-center rounded border font-mono text-[11px] ${chain.length > 1 ? TONE.compare : TONE.base}`}>{b}</span>
              {chain.length === 0 && <span className="font-mono text-[10px] text-ink-muted">∅</span>}
              {chain.map((e, k) => (
                <span key={e.i} className="flex items-center gap-1.5">
                  {k > 0 && <span className="text-ink-muted" aria-hidden="true">→</span>}
                  <span className={`rounded border px-1.5 py-0.5 font-mono text-[11px] ${TONE.active}`}>{e.key}: {e.val || '·'}</span>
                </span>
              ))}
            </div>
          ))}
        </div>
      </div>
      <Footnote>bucket = (sum of key's char codes) mod {buckets} · {collisions ? `${collisions} bucket${collisions > 1 ? 's' : ''} with collisions` : 'no collisions'}</Footnote>
    </div>
  );
}

// ---------------------------------------------------------------------------
// SLIDING WINDOW
// ---------------------------------------------------------------------------
export function SlidingWindowDiagram({ data, updateData }) {
  const items = data.items || [];
  const max = Math.max(0, items.length - 1);
  const ws = clamp(data.windowStart ?? 0, 0, max);
  const we = clamp(data.windowEnd ?? ws, ws, max);
  const size = items.length ? we - ws + 1 : 0;
  const sum = items.slice(ws, we + 1).reduce((s, v) => s + (Number(v) || 0), 0);
  const allNumeric = items.slice(ws, we + 1).every((v) => v !== '' && Number.isFinite(Number(v)));
  return (
    <div className="flex w-full flex-col items-center gap-3">
      <Toolbar>
        <ToolButton disabled={ws === 0} onClick={() => updateData({ windowStart: ws - 1, windowEnd: we - 1 })}>← Slide</ToolButton>
        <ToolButton disabled={we >= max} onClick={() => updateData({ windowStart: ws + 1, windowEnd: we + 1 })}>Slide →</ToolButton>
        <ToolButton disabled={we >= max} onClick={() => updateData({ windowEnd: we + 1 })}>Grow</ToolButton>
        <ToolButton disabled={we <= ws} onClick={() => updateData({ windowStart: ws + 1 })}>Shrink</ToolButton>
        <ToolButton onClick={() => updateData({ items: [...items, ''] })}>+ Element</ToolButton>
        <ToolButton tone="danger" disabled={items.length <= 1} onClick={() => updateData({ items: items.slice(0, -1) })}>− Element</ToolButton>
      </Toolbar>
      <Stage>
        <div className="flex items-start">
          {items.map((item, i) => {
            const inWindow = i >= ws && i <= we;
            return (
              <div key={i} className="-ml-px flex flex-col items-center">
                <div className={`h-1.5 w-full ${inWindow ? 'bg-primary/70' : ''} ${i === ws ? 'rounded-l-full' : ''} ${i === we ? 'rounded-r-full' : ''}`} />
                <Cell tone={inWindow ? 'active' : 'base'} className="mt-1">
                  <EditableCell label={`Index ${i}`} value={item} onChange={(v) => updateData({ items: setAt(items, i, v) })} />
                </Cell>
                <span className="mt-1 font-mono text-[10px] text-ink-muted">{i}</span>
              </div>
            );
          })}
        </div>
      </Stage>
      <Footnote>window [{ws}..{we}] · size {size}{allNumeric ? ` · sum ${sum}` : ''}</Footnote>
    </div>
  );
}

// ---------------------------------------------------------------------------
// TWO POINTERS
// ---------------------------------------------------------------------------
export function TwoPointersDiagram({ data, updateData }) {
  const items = data.items || [];
  const max = Math.max(0, items.length - 1);
  const left = clamp(data.left ?? 0, 0, max);
  const right = clamp(data.right ?? max, 0, max);
  const found = !!data.found;
  return (
    <div className="flex w-full flex-col items-center gap-3">
      <Toolbar>
        <ToolButton disabled={left === 0} onClick={() => updateData({ left: left - 1, found: false })}>← L</ToolButton>
        <ToolButton disabled={left >= right} onClick={() => updateData({ left: left + 1, found: false })}>L →</ToolButton>
        <ToolButton disabled={right <= left} onClick={() => updateData({ right: right - 1, found: false })}>← R</ToolButton>
        <ToolButton disabled={right >= max} onClick={() => updateData({ right: right + 1, found: false })}>R →</ToolButton>
        <ToolButton onClick={() => updateData({ items: [...items, ''] })}>+ Element</ToolButton>
        <ToolButton tone="danger" disabled={items.length <= 1} onClick={() => updateData({ items: items.slice(0, -1) })}>− Element</ToolButton>
      </Toolbar>
      <Stage>
        <div className="flex items-end">
          {items.map((item, i) => {
            const isL = i === left, isR = i === right;
            const tone = found && (isL || isR) ? 'done' : isL && isR ? 'focus' : isL ? 'active' : isR ? 'visited' : i > left && i < right ? 'base' : 'muted';
            return (
              <div key={i} className="-ml-px flex flex-col items-center">
                <span className="mb-1 h-4 font-mono text-[10px] font-bold">
                  {isL && isR ? <span className="text-amber-600 dark:text-amber-400">L=R</span>
                    : isL ? <span className="text-primary">L↓</span>
                    : isR ? <span className="text-sky-600 dark:text-sky-400">R↓</span> : null}
                </span>
                <Cell tone={tone}>
                  <EditableCell label={`Index ${i}`} value={item} onChange={(v) => updateData({ items: setAt(items, i, v), found: false })} />
                </Cell>
                <span className="mt-1 font-mono text-[10px] text-ink-muted">{i}</span>
              </div>
            );
          })}
        </div>
      </Stage>
      <Footnote>L = {left} · R = {right} · gap = {right - left}</Footnote>
    </div>
  );
}

// ---------------------------------------------------------------------------
// BINARY SEARCH
// ---------------------------------------------------------------------------
export function BinarySearchDiagram({ data, updateData }) {
  const items = data.items || [];
  const max = Math.max(0, items.length - 1);
  const left = clamp(data.left ?? 0, 0, max);
  const right = clamp(data.right ?? max, -1, max);
  const mid = data.mid ?? -1;
  const found = data.found ?? -1;
  return (
    <div className="flex w-full flex-col items-center gap-3">
      <Toolbar>
        <ToolButton onClick={() => updateData({ left: clamp(left - 1, 0, max), found: -1 })}>← L</ToolButton>
        <ToolButton onClick={() => updateData({ left: clamp(left + 1, 0, max), found: -1 })}>L →</ToolButton>
        <ToolButton tone="accent" onClick={() => updateData({ mid: Math.floor((left + right) / 2), found: -1 })}>mid = ⌊(L+R)/2⌋</ToolButton>
        <ToolButton onClick={() => updateData({ right: clamp(right - 1, 0, max), found: -1 })}>← R</ToolButton>
        <ToolButton onClick={() => updateData({ right: clamp(right + 1, 0, max), found: -1 })}>R →</ToolButton>
        <ToolButton onClick={() => updateData({ items: [...items, ''] })}>+ Element</ToolButton>
        <ToolButton tone="danger" disabled={items.length <= 1} onClick={() => updateData({ items: items.slice(0, -1), right: Math.min(right, items.length - 2) })}>− Element</ToolButton>
      </Toolbar>
      <Stage>
        <div className="flex items-end">
          {items.map((item, i) => {
            const inRange = i >= left && i <= right;
            const tone = i === found ? 'done' : i === mid ? 'focus' : i === left || i === right ? 'active' : inRange ? 'base' : 'muted';
            return (
              <div key={i} className="-ml-px flex flex-col items-center">
                <span className="mb-1 flex h-4 gap-0.5 font-mono text-[10px] font-bold">
                  {i === left && <span className="text-primary">L</span>}
                  {i === mid && <span className="text-amber-600 dark:text-amber-400">M</span>}
                  {i === right && <span className="text-primary">R</span>}
                </span>
                <Cell tone={tone}>
                  <EditableCell label={`Index ${i}`} value={item} onChange={(v) => updateData({ items: setAt(items, i, v) })} />
                </Cell>
                <span className="mt-1 font-mono text-[10px] text-ink-muted">{i}</span>
              </div>
            );
          })}
        </div>
      </Stage>
      <Legend items={[['active', 'L / R bounds'], ['focus', 'mid'], ['done', 'found']]} />
    </div>
  );
}

// ---------------------------------------------------------------------------
// SORTING
// ---------------------------------------------------------------------------
export function SortingDiagram({ data, updateData }) {
  const { readOnly } = useDiagram();
  const items = data.items || [];
  const comparing = data.comparing || [];
  const sorted = data.sorted || [];
  const values = items.map((v) => Number(v));
  const maxAbs = Math.max(1, ...values.filter(Number.isFinite).map(Math.abs));

  const toggleCompare = (i) => {
    let next = comparing.includes(i) ? comparing.filter((x) => x !== i) : [...comparing, i];
    if (next.length > 2) next = next.slice(-2);
    updateData({ comparing: next });
  };
  const swap = () => {
    if (comparing.length !== 2) return;
    const [a, b] = comparing;
    const next = [...items];
    [next[a], next[b]] = [next[b], next[a]];
    updateData({ items: next, comparing: [] });
  };

  return (
    <div className="flex w-full flex-col items-center gap-3">
      <Toolbar>
        <ToolButton tone="accent" disabled={comparing.length !== 2} onClick={swap}>Swap selected</ToolButton>
        <ToolButton disabled={!comparing.length} onClick={() => updateData({ sorted: [...new Set([...sorted, ...comparing])], comparing: [] })}>Mark sorted</ToolButton>
        <ToolButton onClick={() => updateData({ comparing: [], sorted: [], pivot: -1 })}>Clear marks</ToolButton>
        <ToolButton onClick={() => updateData({ items: [...items, String(Math.floor(Math.random() * 90) + 10)] })}>+ Random bar</ToolButton>
        <ToolButton tone="danger" disabled={items.length <= 1} onClick={() => updateData({ items: items.slice(0, -1), comparing: [], sorted: sorted.filter((i) => i < items.length - 1) })}>− Bar</ToolButton>
      </Toolbar>
      <Stage>
        <div className="flex items-end gap-1.5" style={{ height: 170 }}>
          {items.map((raw, i) => {
            const v = Number.isFinite(values[i]) ? values[i] : 0;
            const h = Math.max(6, (Math.abs(v) / maxAbs) * 130);
            const color = comparing.includes(i) ? 'bg-red-500' : data.pivot === i ? 'bg-amber-500' : sorted.includes(i) ? 'bg-green-500' : 'bg-primary/45';
            return (
              <div key={i} className="flex flex-col items-center justify-end" style={{ height: '100%' }}>
                <span className="mb-1 font-mono text-[10px] text-ink-soft">{raw}</span>
                {readOnly ? (
                  <div className={`w-7 rounded-t ${color} ${v < 0 ? 'opacity-60' : ''}`} style={{ height: h }} />
                ) : (
                  <button
                    type="button"
                    onClick={() => toggleCompare(i)}
                    aria-label={`Bar ${i}, value ${raw}${comparing.includes(i) ? ', selected' : ''}`}
                    aria-pressed={comparing.includes(i)}
                    className={`w-7 rounded-t transition-[height,background-color] duration-300 hover:opacity-80 ${color} ${v < 0 ? 'opacity-60' : ''}`}
                    style={{ height: h }}
                  />
                )}
                <span className="mt-1 font-mono text-[10px] text-ink-muted">{i}</span>
              </div>
            );
          })}
        </div>
      </Stage>
      {!readOnly && (
        <div className="flex flex-wrap justify-center gap-1">
          {items.map((raw, i) => (
            <span key={i} className={`rounded border ${TONE.base}`}>
              <EditableCell numeric label={`Value of bar ${i}`} value={raw} onChange={(v) => updateData({ items: setAt(items, i, v) })} />
            </span>
          ))}
        </div>
      )}
      <Legend items={[['compare', 'comparing'], ['focus', 'pivot / key'], ['done', 'in final place']]} />
    </div>
  );
}
