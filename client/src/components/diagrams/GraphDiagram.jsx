import { useId, useRef, useState } from 'react';
import { X } from 'lucide-react';
import { useDiagram } from './context';
import { EditableCell, ToolButton, Toolbar, Legend, Footnote } from './common';
import { parseGraph } from '../../lib/simulator';

const CLEAR = { visited: [], frontier: [], treeEdges: [], rejected: [], considering: null, dist: null, current: null };
const W = 380;
const H = 300;
const R = 19;

const circleLayout = (names) => {
  const cx = W / 2, cy = H / 2, rad = Math.min(W, H) / 2 - 36;
  return Object.fromEntries(names.map((n, i) => {
    const a = (2 * Math.PI * i) / Math.max(names.length, 1) - Math.PI / 2;
    return [n, { x: cx + rad * Math.cos(a), y: cy + rad * Math.sin(a) }];
  }));
};

const serializeEdges = (edges, directedGraph) => edges
  .map((e) => `${e.from}${e.directed && !directedGraph ? '->' : '-'}${e.to}${e.weighted ? `:${e.weight}` : ''}`)
  .join(', ');

const nextName = (names) => {
  for (let i = 0; i < 26 * 4; i++) {
    const n = i < 26 ? String.fromCharCode(65 + i) : `${String.fromCharCode(65 + (i % 26))}${Math.floor(i / 26)}`;
    if (!names.includes(n)) return n;
  }
  return `N${names.length}`;
};

function AdjacencyList({ names, edges, visited, current }) {
  return (
    <div className="flex w-full max-w-md flex-col gap-1" role="table" aria-label="Adjacency list">
      {names.map((n) => {
        const out = edges.flatMap((e) => (e.from === n ? [{ to: e.to, w: e.weight, weighted: e.weighted }] : !e.directed && e.to === n ? [{ to: e.from, w: e.weight, weighted: e.weighted }] : []))
          .sort((x, y) => x.to.localeCompare(y.to));
        return (
          <div key={n} role="row" className="flex items-center gap-2 font-mono text-xs">
            <span role="rowheader" className={`flex h-8 w-9 shrink-0 items-center justify-center rounded-md border-2 font-semibold text-ink ${current === n ? 'border-amber-500 bg-amber-500/20' : visited.has(n) ? 'border-sky-500/60 bg-sky-500/15' : 'border-divider-strong bg-surface'}`}>{n}</span>
            <span className="text-ink-muted" aria-hidden="true">→</span>
            <div className="flex flex-wrap items-center gap-1">
              {out.length === 0 && <span className="text-ink-muted">∅</span>}
              {out.map((o, i) => (
                <span key={i} role="cell" className="rounded border border-divider bg-surface px-2 py-1 text-ink">{o.to}{o.weighted && <span className="text-ink-muted">({o.w})</span>}</span>
              ))}
            </div>
          </div>
        );
      })}
    </div>
  );
}

function AdjacencyMatrix({ names, edges, visited, current }) {
  const cell = (a, b) => {
    const e = edges.find((x) => (x.from === a && x.to === b) || (!x.directed && x.from === b && x.to === a));
    return e ? (e.weighted ? e.weight : 1) : 0;
  };
  return (
    <div className="max-w-full overflow-x-auto">
      <table className="border-collapse text-center font-mono text-xs" aria-label="Adjacency matrix">
        <thead>
          <tr><th className="p-1" />{names.map((n) => <th key={n} scope="col" className={`min-w-[34px] p-1 font-semibold ${current === n ? 'text-amber-500' : visited.has(n) ? 'text-sky-500' : 'text-ink-soft'}`}>{n}</th>)}</tr>
        </thead>
        <tbody>
          {names.map((a) => (
            <tr key={a}>
              <th scope="row" className={`p-1 pr-2 font-semibold ${current === a ? 'text-amber-500' : visited.has(a) ? 'text-sky-500' : 'text-ink-soft'}`}>{a}</th>
              {names.map((b) => {
                const v = cell(a, b);
                return <td key={b} className={`h-8 min-w-[34px] border border-divider-strong ${v ? 'bg-primary/15 font-semibold text-ink' : 'text-ink-muted'}`}>{v || '·'}</td>;
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function GraphDiagram({ data, updateData }) {
  const { readOnly } = useDiagram();
  const markerId = useId().replace(/:/g, '');
  const svgRef = useRef(null);
  const [drag, setDrag] = useState(null); // { name, x, y } while dragging

  const names = (data.nodes || []).filter((n) => n !== '');
  const { edges, errors } = parseGraph(names, data.edges, data.directed);
  const base = circleLayout(names);
  const pos = (n) => (drag?.name === n ? drag : data.positions?.[n] || base[n]);

  const visited = new Set(data.visited || []);
  const frontier = new Set(data.frontier || []);
  const tree = new Set(data.treeEdges || []);
  const rejected = new Set(data.rejected || []);
  const dist = data.dist || null;
  // Viewers can flip views locally; editors save the choice with the diagram.
  const [localView, setLocalView] = useState(null);
  const chosen = readOnly ? (localView ?? data.view) : data.view;
  const view = ['list', 'matrix'].includes(chosen) ? chosen : 'drawing';
  const setView = (id) => { if (readOnly) setLocalView(id); else updateData({ view: id }); };

  const toSvg = (e) => {
    const svg = svgRef.current;
    const pt = svg.createSVGPoint();
    pt.x = e.clientX; pt.y = e.clientY;
    const p = pt.matrixTransform(svg.getScreenCTM().inverse());
    return { x: Math.max(R, Math.min(W - R, p.x)), y: Math.max(R, Math.min(H - R, p.y)) };
  };

  const startDrag = (name, e) => {
    if (readOnly) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    setDrag({ name, ...toSvg(e) });
  };
  const moveDrag = (e) => { if (drag) setDrag({ name: drag.name, ...toSvg(e) }); };
  const endDrag = () => {
    if (!drag) return;
    updateData({ positions: { ...(data.positions || {}), [drag.name]: { x: Math.round(drag.x), y: Math.round(drag.y) } } });
    setDrag(null);
  };

  const rename = (i, value) => {
    const old = names[i];
    const nextNames = names.map((n, j) => (j === i ? value : n));
    const renamed = edges.map((e) => ({ ...e, from: e.from === old ? value : e.from, to: e.to === old ? value : e.to }));
    const positions = { ...(data.positions || {}) };
    if (positions[old]) { positions[value] = positions[old]; delete positions[old]; }
    updateData({ nodes: nextNames, edges: serializeEdges(renamed, data.directed), positions, visited: [], frontier: [], treeEdges: [], rejected: [], considering: null, dist: null });
  };
  const removeNode = (name) => {
    const positions = { ...(data.positions || {}) };
    delete positions[name];
    updateData({
      nodes: names.filter((n) => n !== name),
      edges: serializeEdges(edges.filter((e) => e.from !== name && e.to !== name), data.directed),
      positions, visited: [], frontier: [], treeEdges: [], rejected: [], considering: null, dist: null,
    });
  };

  const inSet = (set, e) => set.has(`${e.from}|${e.to}`) || (!e.directed && set.has(`${e.to}|${e.from}`));
  const edgeHighlighted = (e) => inSet(tree, e);
  const considering = (e) => !!data.considering && inSet(new Set([data.considering]), e);

  return (
    <div className="flex w-full flex-col items-center gap-3">
      <Toolbar>
        <ToolButton onClick={() => updateData({ nodes: [...names, nextName(names)] })}>+ Node</ToolButton>
        <ToolButton active={!!data.directed} onClick={() => updateData({ directed: !data.directed })}>{data.directed ? 'Directed' : 'Undirected'}</ToolButton>
        <ToolButton onClick={() => updateData({ positions: {} })} disabled={!data.positions || !Object.keys(data.positions).length}>Re-layout</ToolButton>
        <ToolButton onClick={() => updateData(CLEAR)}>Clear marks</ToolButton>
      </Toolbar>
      <div className="flex items-center gap-0.5 rounded-lg border border-divider bg-surface p-0.5" role="radiogroup" aria-label="Graph view">
        {[['drawing', 'Drawing'], ['list', 'Adjacency list'], ['matrix', 'Adjacency matrix']].map(([id, label]) => (
          <button key={id} type="button" role="radio" aria-checked={view === id} onClick={() => setView(id)}
            className={`rounded-md px-2.5 py-1 text-[11px] font-medium transition-colors ${view === id ? 'bg-primary/15 text-primary' : 'text-ink-muted hover:text-ink'}`}>{label}</button>
        ))}
      </div>

      {view === 'drawing' && (
        <svg
          ref={svgRef}
          viewBox={`0 0 ${W} ${H}`}
          className="w-full max-w-[460px] touch-none select-none"
          role="img"
          aria-label={`Graph with ${names.length} nodes and ${edges.length} edges`}
          onPointerMove={moveDrag}
          onPointerUp={endDrag}
          onPointerCancel={endDrag}
        >
          <defs>
            <marker id={markerId} markerWidth="8" markerHeight="6" refX="7" refY="3" orient="auto">
              <polygon points="0 0, 8 3, 0 6" className="fill-ink-soft" />
            </marker>
          </defs>
          {edges.map((e, i) => {
            const a = pos(e.from), b = pos(e.to);
            if (!a || !b) return null;
            const dx = b.x - a.x, dy = b.y - a.y;
            const len = Math.hypot(dx, dy) || 1;
            const ux = dx / len, uy = dy / len;
            const x1 = a.x + ux * R, y1 = a.y + uy * R;
            const x2 = b.x - ux * (R + (e.directed ? 3 : 0)), y2 = b.y - uy * (R + (e.directed ? 3 : 0));
            const hot = edgeHighlighted(e);
            const now = considering(e);
            const skipped = inSet(rejected, e);
            const tone = now ? 'text-amber-500' : hot ? 'text-primary' : skipped ? 'text-red-500/70' : 'text-divider-strong';
            return (
              <g key={i} className={`transition-colors duration-300 ${tone}`}>
                <line x1={x1} y1={y1} x2={x2} y2={y2} stroke="currentColor" strokeWidth={hot || now ? 3 : 1.6} strokeDasharray={skipped && !hot && !now ? '5 4' : undefined} markerEnd={e.directed ? `url(#${markerId})` : undefined} />
                {e.weighted && (
                  <text x={(x1 + x2) / 2 - uy * 10} y={(y1 + y2) / 2 + ux * 10 + 3} textAnchor="middle" fontSize="11" fontFamily="ui-monospace, monospace" className="fill-ink-soft">{e.weight}</text>
                )}
              </g>
            );
          })}
          {names.map((n) => {
            const p = pos(n);
            const isCurrent = data.current === n;
            const fill = isCurrent ? 'fill-amber-500/40' : visited.has(n) ? 'fill-sky-500/30' : frontier.has(n) ? 'fill-primary/25' : 'fill-surface';
            const stroke = isCurrent ? 'stroke-amber-500' : visited.has(n) ? 'stroke-sky-500' : frontier.has(n) ? 'stroke-primary' : 'stroke-divider-strong';
            return (
              <g key={n} onPointerDown={(e) => startDrag(n, e)} className={readOnly ? '' : 'cursor-grab active:cursor-grabbing'}>
                <circle cx={p.x} cy={p.y} r={R} className={`${fill} ${stroke} transition-[fill,stroke] duration-300`} strokeWidth="2" />
                <text x={p.x} y={p.y + 4} textAnchor="middle" fontSize="12" fontWeight="600" fontFamily="ui-monospace, monospace" className="fill-ink">{n}</text>
                {dist && dist[n] !== undefined && (
                  <text x={p.x} y={p.y + R + 13} textAnchor="middle" fontSize="10" fontFamily="ui-monospace, monospace" className="fill-primary">{String(dist[n])}</text>
                )}
              </g>
            );
          })}
        </svg>
      )}
      {view === 'list' && <AdjacencyList names={names} edges={edges} directed={!!data.directed} visited={visited} current={data.current} />}
      {view === 'matrix' && <AdjacencyMatrix names={names} edges={edges} visited={visited} current={data.current} />}

      {!readOnly && (
        <div className="flex w-full max-w-md flex-col gap-2">
          <div className="flex flex-wrap items-center justify-center gap-1">
            <span className="mr-1 text-[11px] text-ink-muted">nodes</span>
            {names.map((n, i) => (
              <span key={i} className="flex items-center rounded border border-divider bg-surface pl-0.5">
                <EditableCell label={`Node ${i} name`} value={n} onChange={(v) => v.trim() && !names.includes(v.trim()) && rename(i, v.trim())} minWidth={22} />
                <button type="button" aria-label={`Remove node ${n}`} onClick={() => removeNode(n)} className="px-1 text-ink-muted hover:text-danger"><X size={11} /></button>
              </span>
            ))}
          </div>
          <label className="flex flex-col gap-1 text-[11px] text-ink-muted">
            <span>Edges — <span className="font-mono">A-B</span>, <span className="font-mono">A-&gt;C</span> (one-way), <span className="font-mono">B-D:5</span> (weight)</span>
            <input
              className="rounded-md border border-divider bg-surface px-2.5 py-1.5 font-mono text-xs text-ink outline-none focus:border-primary/50"
              value={data.edges || ''}
              onChange={(e) => updateData({ edges: e.target.value, ...CLEAR })}
              placeholder="A-B, B-C:3, A->C"
            />
          </label>
          {errors.length > 0 && (
            <p role="alert" className="text-[11px] text-danger">Couldn't read: {errors.join(', ')} — both ends must be existing node names.</p>
          )}
        </div>
      )}

      <Legend items={[['focus', 'current'], ['visited', 'visited'], ['active', 'frontier / tree edge'], ...(rejected.size ? [['compare', 'skipped edge']] : [])]} />
      <Footnote>V = {names.length} · E = {edges.length}{data.directed ? ' · directed' : ''}{!readOnly ? ' · drag nodes to rearrange' : ''}</Footnote>
    </div>
  );
}
