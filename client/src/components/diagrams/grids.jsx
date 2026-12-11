import { useEffect, useId, useRef, useState } from 'react';
import { useDiagram } from './context';
import { EditableCell, ToolButton, Toolbar, Legend, Footnote, Stage } from './common';
import { TONE } from './tones';
import { routeStats, MUD_COST } from '../../lib/simulator';

// rows × cols grid with every row its own array (the old default used
// Array(rows).fill(Array(cols)) — every row the same array object).
const normalizeCells = (cells, rows, cols) =>
  Array.from({ length: rows }, (_, r) => Array.from({ length: cols }, (_, c) => cells?.[r]?.[c] ?? ''));

// ---------------------------------------------------------------------------
// MATRIX
// ---------------------------------------------------------------------------
export function MatrixDiagram({ data, updateData }) {
  const rows = Math.max(1, data.rows ?? data.cells?.length ?? 3);
  const cols = Math.max(1, data.cols ?? data.cells?.[0]?.length ?? 3);
  const cells = normalizeCells(data.cells, rows, cols);
  const setCell = (r, c, v) => updateData({ rows, cols, cells: cells.map((row, i) => (i === r ? row.map((x, j) => (j === c ? v : x)) : row)) });
  const resize = (nr, nc) => updateData({ rows: nr, cols: nc, cells: normalizeCells(cells, nr, nc) });

  return (
    <div className="flex w-full flex-col items-center gap-3">
      <Toolbar>
        <ToolButton onClick={() => resize(rows + 1, cols)}>+ Row</ToolButton>
        <ToolButton tone="danger" disabled={rows <= 1} onClick={() => resize(rows - 1, cols)}>− Row</ToolButton>
        <ToolButton onClick={() => resize(rows, cols + 1)}>+ Col</ToolButton>
        <ToolButton tone="danger" disabled={cols <= 1} onClick={() => resize(rows, cols - 1)}>− Col</ToolButton>
      </Toolbar>
      <Stage>
        <table className="border-collapse">
          <thead>
            <tr>
              <th aria-label="Row index" />
              {Array.from({ length: cols }, (_, c) => <th key={c} className="pb-1 font-mono text-[10px] font-normal text-ink-muted">{c}</th>)}
            </tr>
          </thead>
          <tbody>
            {cells.map((row, r) => (
              <tr key={r}>
                <th className="pr-2 font-mono text-[10px] font-normal text-ink-muted">{r}</th>
                {row.map((v, c) => (
                  <td key={c} className={`h-10 w-10 border p-0 text-center ${TONE.base}`}>
                    <EditableCell label={`Row ${r}, column ${c}`} value={v} onChange={(val) => setCell(r, c, val)} minWidth={30} />
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </Stage>
      <Footnote>{rows} × {cols} · cell [r][c]</Footnote>
    </div>
  );
}

// ---------------------------------------------------------------------------
// DP TABLE
// ---------------------------------------------------------------------------
export function DPTableDiagram({ data, updateData }) {
  const { readOnly } = useDiagram();
  const markerId = useId().replace(/:/g, '');
  const rows = Math.max(1, data.rows ?? data.cells?.length ?? 3);
  const cols = Math.max(1, data.cols ?? data.cells?.[0]?.length ?? 4);
  const cells = normalizeCells(data.cells, rows, cols);
  // Arrows pointing at rows/cols that no longer exist are dropped.
  const arrows = (data.arrows || []).filter((a) => a.fromR < rows && a.toR < rows && a.fromC < cols && a.toC < cols);
  const [mode, setMode] = useState('edit');
  const [source, setSource] = useState(null);

  const resize = (nr, nc) => updateData({ rows: nr, cols: nc, cells: normalizeCells(cells, nr, nc), arrows: arrows.filter((a) => a.fromR < nr && a.toR < nr && a.fromC < nc && a.toC < nc) });
  const setCell = (r, c, v) => updateData({ rows, cols, cells: cells.map((row, i) => (i === r ? row.map((x, j) => (j === c ? v : x)) : row)) });

  const clickCell = (r, c) => {
    if (mode !== 'draw' || readOnly) return;
    if (!source) { setSource({ r, c }); return; }
    if (source.r !== r || source.c !== c) {
      updateData({ arrows: [...arrows, { fromR: source.r, fromC: source.c, toR: r, toC: c }] });
    }
    setSource(null);
  };

  const cell = 44;
  const w = cols * cell;
  const h = rows * cell;

  return (
    <div className="flex w-full flex-col items-center gap-3">
      <Toolbar>
        <ToolButton onClick={() => resize(rows + 1, cols)}>+ Row</ToolButton>
        <ToolButton tone="danger" disabled={rows <= 1} onClick={() => resize(rows - 1, cols)}>− Row</ToolButton>
        <ToolButton onClick={() => resize(rows, cols + 1)}>+ Col</ToolButton>
        <ToolButton tone="danger" disabled={cols <= 1} onClick={() => resize(rows, cols - 1)}>− Col</ToolButton>
        <ToolButton active={mode === 'edit'} onClick={() => { setMode('edit'); setSource(null); }}>Edit values</ToolButton>
        <ToolButton active={mode === 'draw'} onClick={() => setMode('draw')}>Draw arrows</ToolButton>
        {arrows.length > 0 && <ToolButton tone="danger" onClick={() => { updateData({ arrows: [] }); setSource(null); }}>Clear arrows</ToolButton>}
      </Toolbar>
      {mode === 'draw' && !readOnly && (
        <div role="status" className="rounded-md border border-primary/30 bg-primary/10 px-3 py-1 font-mono text-[11px] text-primary">
          {source ? `From [${source.r}][${source.c}] — click the target cell` : 'Click the source cell, then the cell it feeds into · click an arrow to delete it'}
        </div>
      )}
      <Stage>
        <div className="flex">
          <div className="flex flex-col pt-4">
            {Array.from({ length: rows }, (_, r) => (
              <div key={r} className="flex items-center justify-end pr-1.5 font-mono text-[10px] text-ink-muted" style={{ height: cell }}>{r}</div>
            ))}
          </div>
          <div>
            <div className="flex h-4">
              {Array.from({ length: cols }, (_, c) => (
                <div key={c} className="text-center font-mono text-[10px] text-ink-muted" style={{ width: cell }}>{c}</div>
              ))}
            </div>
            <div className="relative" style={{ width: w, height: h }}>
              {cells.map((row, r) => row.map((v, c) => (
                <div
                  key={`${r}-${c}`}
                  onClick={() => clickCell(r, c)}
                  className={`absolute flex items-center justify-center border ${
                    source?.r === r && source?.c === c ? TONE.focus : r === 0 || c === 0 ? 'border-divider-strong bg-surface-sunk' : TONE.base
                  } ${mode === 'draw' && !readOnly ? 'cursor-pointer hover:bg-primary/10' : ''}`}
                  style={{ left: c * cell, top: r * cell, width: cell + 1, height: cell + 1 }}
                >
                  <span className={mode === 'draw' ? 'pointer-events-none' : ''}>
                    <EditableCell label={`dp[${r}][${c}]`} value={v} onChange={(val) => setCell(r, c, val)} minWidth={30} />
                  </span>
                </div>
              )))}
              <svg className="pointer-events-none absolute inset-0 overflow-visible text-violet-500" width={w} height={h} aria-hidden="true">
                <defs>
                  <marker id={markerId} markerWidth="7" markerHeight="5" refX="6" refY="2.5" orient="auto">
                    <polygon points="0 0, 7 2.5, 0 5" fill="currentColor" />
                  </marker>
                </defs>
                {arrows.map((a, i) => {
                  const x1 = a.fromC * cell + cell / 2, y1 = a.fromR * cell + cell / 2;
                  const x2 = a.toC * cell + cell / 2, y2 = a.toR * cell + cell / 2;
                  const mx = (x1 + x2) / 2 - (y2 - y1) * 0.18, my = (y1 + y2) / 2 + (x2 - x1) * 0.18;
                  return (
                    <path
                      key={i}
                      d={`M ${x1} ${y1} Q ${mx} ${my} ${x2} ${y2}`}
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="2"
                      strokeDasharray="4 2"
                      markerEnd={`url(#${markerId})`}
                      className={readOnly ? '' : 'cursor-pointer hover:text-red-500'}
                      style={{ pointerEvents: readOnly ? 'none' : 'stroke' }}
                      onClick={() => !readOnly && updateData({ arrows: arrows.filter((_, j) => j !== i) })}
                    />
                  );
                })}
              </svg>
            </div>
          </div>
        </div>
      </Stage>
      <Footnote>{rows} × {cols} · {arrows.length} transition{arrows.length === 1 ? '' : 's'} · row 0 / col 0 shaded as base cases</Footnote>
    </div>
  );
}

// ---------------------------------------------------------------------------
// GRID PATHFINDING
// ---------------------------------------------------------------------------
const key = (p) => `${p.r},${p.c}`;
const same = (a, b) => !!a && !!b && a.r === b.r && a.c === b.c;
const inBounds = (p, rows, cols) => p && p.r >= 0 && p.c >= 0 && p.r < rows && p.c < cols;

// Cells from `a` (exclusive) to `b` (inclusive), one step at a time, so a fast
// drag that skips cells still produces a connected route.
function stepsBetween(a, b, diagonal) {
  const out = [];
  let { r, c } = a;
  let guard = 0;
  while ((r !== b.r || c !== b.c) && guard++ < 200) {
    const dr = Math.sign(b.r - r), dc = Math.sign(b.c - c);
    if (diagonal) { r += dr; c += dc; }
    else if (Math.abs(b.r - r) >= Math.abs(b.c - c)) r += dr;
    else c += dc;
    out.push({ r, c });
  }
  return out;
}

export function PathfindingDiagram({ data, updateData }) {
  const { readOnly } = useDiagram();
  const rows = Math.max(1, data.rows ?? 6);
  const cols = Math.max(1, data.cols ?? 8);
  const diagonal = !!data.diagonal;
  const [paint, setPaint] = useState('wall');
  // While dragging, every cell gets the same action the first cell got —
  // the old toggle-per-cell meant dragging over existing walls erased them.
  const dragRef = useRef(null);
  // The route being drawn, kept here so fast drags (several cells between
  // renders) always extend the latest version.
  const routeRef = useRef([]);
  const walls = new Set((data.walls || []).map(key));
  const mud = new Set((data.mud || []).map(key));
  const visited = new Set((data.visited || []).map(key));
  const frontier = new Set((data.frontier || []).map(key));
  const path = new Set((data.path || []).map(key));
  const route = data.route || [];
  const routeIndex = new Map(route.map((p, i) => [key(p), i]));
  const stats = route.length > 1 ? routeStats(data, route) : null;

  useEffect(() => {
    const stop = () => { dragRef.current = null; };
    window.addEventListener('pointerup', stop);
    return () => window.removeEventListener('pointerup', stop);
  }, []);

  const clearSearch = { visited: [], frontier: [], path: [] };

  const extendRoute = (cell) => {
    const cur = routeRef.current;
    const last = cur[cur.length - 1];
    if (walls.has(key(cell))) return;
    if (!last) { routeRef.current = [cell]; }
    else if (same(last, cell)) return;
    else if (cur.length > 1 && same(cur[cur.length - 2], cell)) routeRef.current = cur.slice(0, -1); // dragged back: undo a step
    else {
      const at = cur.findIndex((p) => same(p, cell));
      if (at >= 0) routeRef.current = cur.slice(0, at + 1);
      else {
        const next = [...cur];
        for (const step of stepsBetween(last, cell, diagonal)) {
          if (walls.has(key(step)) || next.some((p) => same(p, step))) break;
          next.push(step);
        }
        routeRef.current = next;
      }
    }
    updateData({ route: routeRef.current, ...clearSearch });
  };

  const applyAt = (r, c, action) => {
    const cell = { r, c };
    const k = key(cell);
    if (paint === 'start') { updateData({ start: cell, walls: (data.walls || []).filter((w) => key(w) !== k), mud: (data.mud || []).filter((w) => key(w) !== k), ...clearSearch }); return; }
    if (paint === 'end') { updateData({ end: cell, walls: (data.walls || []).filter((w) => key(w) !== k), mud: (data.mud || []).filter((w) => key(w) !== k), ...clearSearch }); return; }
    if (same(data.start, cell) || same(data.end, cell)) return;
    const nextWalls = (data.walls || []).filter((w) => key(w) !== k);
    const nextMud = (data.mud || []).filter((w) => key(w) !== k);
    if (paint === 'wall' && action === 'add') nextWalls.push(cell);
    if (paint === 'mud' && action === 'add') nextMud.push(cell);
    updateData({ walls: nextWalls, mud: nextMud, ...clearSearch });
  };

  const onDown = (r, c) => {
    if (readOnly) return;
    if (paint === 'route') {
      const cell = { r, c };
      const cur = data.route || [];
      const last = cur[cur.length - 1];
      const at = cur.findIndex((p) => same(p, cell));
      // Press on the end of the route to keep going, on the middle to cut back
      // to it, next to the end to extend it — anywhere else starts a new one.
      const touching = last && Math.max(Math.abs(last.r - r), Math.abs(last.c - c)) === 1 && (diagonal || last.r === r || last.c === c);
      routeRef.current = at >= 0 ? cur.slice(0, at + 1) : touching ? cur : [];
      dragRef.current = 'route';
      extendRoute(cell);
      return;
    }
    const k = key({ r, c });
    const action = paint === 'wall' ? (walls.has(k) ? 'remove' : 'add') : paint === 'mud' ? (mud.has(k) ? 'remove' : 'add') : paint === 'erase' ? 'remove' : null;
    dragRef.current = action;
    applyAt(r, c, action);
  };
  const onEnter = (r, c, e) => {
    if (readOnly || e.buttons !== 1 || !dragRef.current) return;
    if (dragRef.current === 'route') { extendRoute({ r, c }); return; }
    applyAt(r, c, dragRef.current);
  };

  const resize = (nr, nc) => updateData({
    rows: nr, cols: nc,
    walls: (data.walls || []).filter((w) => inBounds(w, nr, nc)),
    mud: (data.mud || []).filter((w) => inBounds(w, nr, nc)),
    route: route.filter((w) => inBounds(w, nr, nc)),
    ...clearSearch,
    start: inBounds(data.start, nr, nc) ? data.start : { r: 0, c: 0 },
    end: inBounds(data.end, nr, nc) ? data.end : { r: nr - 1, c: nc - 1 },
  });

  const modes = [
    ['wall', 'Wall', 'bg-ink-soft'],
    ['mud', `Mud (${MUD_COST})`, 'bg-amber-700'],
    ['start', 'Start', 'bg-green-500'],
    ['end', 'End', 'bg-red-500'],
    ['route', 'Draw route', 'bg-violet-500'],
    ['erase', 'Erase', 'border border-dashed border-divider-strong'],
  ];

  let routeNote = '';
  if (stats) {
    if (stats.firstBad >= 0) routeNote = ` · route breaks at step ${stats.firstBad}`;
    else if (!stats.startsAtStart) routeNote = ` · route (${stats.steps} steps, cost ${stats.cost}) doesn't start at S`;
    else if (!stats.reachesEnd) routeNote = ` · route: ${stats.steps} steps — keep going to E`;
    else routeNote = ` · route reaches E: ${stats.steps} steps, cost ${stats.cost}`;
  }

  return (
    <div className="flex w-full flex-col items-center gap-3">
      <Toolbar>
        {modes.map(([id, label, swatch]) => (
          <ToolButton key={id} active={paint === id} onClick={() => setPaint(id)}>
            <span className="flex items-center gap-1.5"><span className={`h-2.5 w-2.5 rounded-sm ${swatch}`} aria-hidden="true" />{label}</span>
          </ToolButton>
        ))}
        <ToolButton active={diagonal} onClick={() => updateData({ diagonal: !diagonal, route: [], ...clearSearch })} title="Allow diagonal moves (no cutting corners)">8-way</ToolButton>
        <ToolButton onClick={() => updateData({ route: [] })} disabled={!route.length}>Clear route</ToolButton>
        <ToolButton onClick={() => updateData(clearSearch)} disabled={!visited.size && !path.size}>Clear search</ToolButton>
        <ToolButton tone="danger" onClick={() => updateData({ walls: [], mud: [], ...clearSearch })} disabled={!walls.size && !mud.size}>Clear walls</ToolButton>
        <ToolButton onClick={() => resize(rows + 1, cols)}>+ Row</ToolButton>
        <ToolButton tone="danger" disabled={rows <= 2} onClick={() => resize(rows - 1, cols)}>− Row</ToolButton>
        <ToolButton onClick={() => resize(rows, cols + 1)}>+ Col</ToolButton>
        <ToolButton tone="danger" disabled={cols <= 2} onClick={() => resize(rows, cols - 1)}>− Col</ToolButton>
      </Toolbar>
      <Stage>
        <div role="grid" aria-label="Pathfinding grid" className="grid select-none gap-0.5 rounded-lg border border-divider bg-surface-sunk p-1.5" style={{ gridTemplateColumns: `repeat(${cols}, 30px)`, touchAction: 'none' }}>
          {Array.from({ length: rows * cols }, (_, i) => {
            const r = Math.floor(i / cols), c = i % cols;
            const k = `${r},${c}`;
            const isStart = same(data.start, { r, c });
            const isEnd = same(data.end, { r, c });
            const ri = routeIndex.get(k);
            let cls = 'bg-surface border-divider';
            let label = '';
            if (isStart) { cls = 'bg-green-500 border-green-600 text-white'; label = 'S'; }
            else if (isEnd) { cls = 'bg-red-500 border-red-600 text-white'; label = 'E'; }
            else if (walls.has(k)) cls = 'bg-ink-soft border-ink-soft';
            else if (path.has(k)) { cls = 'bg-amber-400 border-amber-500 text-black/70'; label = mud.has(k) ? String(MUD_COST) : ''; }
            else if (ri !== undefined) { cls = 'bg-violet-500/70 border-violet-400 text-white'; label = String(ri); }
            else if (mud.has(k)) { cls = 'bg-amber-800/40 border-amber-700/60 text-amber-500'; label = String(MUD_COST); }
            else if (visited.has(k)) cls = 'bg-sky-500/30 border-sky-500/40';
            else if (frontier.has(k)) cls = 'bg-surface border-sky-400/70';
            if ((isStart || isEnd) && ri !== undefined) label = isStart ? 'S' : 'E';
            const tag = isStart ? ', start' : isEnd ? ', end' : walls.has(k) ? ', wall' : ri !== undefined ? `, route step ${ri}` : path.has(k) ? ', path' : mud.has(k) ? ', mud' : '';
            return (
              <div
                key={k}
                role="gridcell"
                aria-label={`Row ${r}, column ${c}${tag}`}
                onPointerDown={() => onDown(r, c)}
                onPointerEnter={(e) => onEnter(r, c, e)}
                className={`flex h-[30px] w-[30px] items-center justify-center rounded-sm border font-mono text-[10px] font-bold transition-colors duration-300 ${cls} ${readOnly ? '' : 'cursor-crosshair'}`}
              >
                {label}
              </div>
            );
          })}
        </div>
      </Stage>
      <Legend items={[['visited', 'explored'], ['focus', 'path'], ['route', 'your route']]} />
      <Footnote>
        {rows} × {cols} · {walls.size} wall{walls.size === 1 ? '' : 's'}{mud.size ? ` · ${mud.size} mud` : ''}{diagonal ? ' · 8-way' : ''}
        {path.size ? ` · path ${path.size - 1} steps` : ''}{routeNote}
      </Footnote>
    </div>
  );
}
