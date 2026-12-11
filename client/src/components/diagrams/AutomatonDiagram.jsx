import { Fragment, useEffect, useId, useMemo, useRef, useState } from 'react';
import {
  Plus, Undo2, Redo2, Trash2, Pencil, LogIn, CircleDot, CircleX, Repeat, LayoutGrid, ArrowLeftRight, Minus,
  TriangleAlert, CircleCheck, Info, MousePointer2, Circle, ArrowUpRight, Eraser, ZoomIn, ZoomOut, X, BookOpen,
} from 'lucide-react';
import { useDiagram } from './context';
import { useContextMenu } from '../contextMenuUtils';
import {
  KIND_INFO, isTocKind, analyze, compile, formatLabel, labelToRows, rowsToLabel, stateRadius, arrange, nextStateName,
  newId, formalParts, transitionGrid, notationOf, NOTATION_EXAMPLE, exampleFor, EPS, BLANK,
} from '../../lib/automata';
import { buildScene, sceneBounds, edgeGeometry, loopGeometry, arrowHead, segDist, clamp, f, LINE, HEAD, FONT } from './automatonGeometry';

/**
 * State diagrams for theory of computation: DFA, NFA, pushdown automata and
 * Turing machines (the data and the maths are in lib/automata.js, the shapes
 * in ./automatonGeometry.js).
 *
 * Drawing works without picking a tool — double-click for a state, drag from
 * a state's dashed ring for an arrow, click a label to edit it — and the
 * toolbar has the same as explicit tools (Select, State, Transition, Eraser)
 * for anyone who'd rather draw that way. Labels are edited one symbol per box.
 */

const GROUP_COLORS = ['#3b82f6', '#22c55e', '#f59e0b', '#a855f7', '#ec4899', '#14b8a6', '#ef4444', '#64748b'];
const LOOP_ANGLES = [-90, 90, 0, 180, -45, -135, 45, 135];
const ZOOMS = [0.5, 0.67, 0.8, 1, 1.25, 1.5, 2, 2.5];
const EXAMPLE_NAME = { dfa: 'strings ending in ab', nfa: 'strings ending in 01', pda: '0ⁿ1ⁿ with a stack', tm: '0ⁿ1ⁿ on a tape' };
const TOOLS = [
  ['select', MousePointer2, 'Select and move (V)', 'v'],
  ['state', Circle, 'State: click to place one (S)', 's'],
  ['link', ArrowUpRight, 'Transition: drag from one state to another (T)', 't'],
  ['erase', Eraser, 'Eraser: click a state or arrow to delete it (E)', 'e'],
];
const TOOL_HINT = {
  select: 'Double-click to add a state · drag from a state’s dashed ring to draw a move · click a label to edit it',
  state: 'Click anywhere to place a state',
  link: 'Drag from one state to another, back onto itself for a loop, or into empty space for a new state',
  erase: 'Click a state or an arrow to delete it',
};

// ─── Small pieces ────────────────────────────────────────────────────────────

function Chip({ onClick, active, icon: Icon, children, tone, title }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active ?? undefined}
      title={title}
      className={`flex items-center gap-1 rounded-md border px-2 py-1 text-[11px] font-medium transition-colors ${
        active ? 'border-primary/50 bg-primary/15 text-primary'
          : tone === 'danger' ? 'border-divider bg-surface text-ink-soft hover:border-danger/40 hover:text-danger'
            : 'border-divider bg-surface text-ink-soft hover:border-divider-strong hover:text-ink'
      }`}
    >
      {Icon && <Icon size={12} aria-hidden="true" />}
      {children}
    </button>
  );
}

function IconButton({ onClick, disabled, label, icon: Icon, children, danger, active }) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      title={label}
      aria-label={label}
      aria-pressed={active ?? undefined}
      className={`flex items-center gap-1 rounded-md px-1.5 py-1 text-[11px] font-medium transition-colors disabled:pointer-events-none disabled:opacity-35 ${
        active ? 'bg-primary/20 text-primary' : danger ? 'text-ink-soft hover:bg-danger-wash hover:text-danger' : 'text-ink-soft hover:bg-surface-sunk hover:text-ink'
      }`}
    >
      {Icon && <Icon size={14} aria-hidden="true" />}
      {children}
    </button>
  );
}

const Group = ({ children, label, role = 'group' }) => (
  <div className="flex items-center gap-0.5 rounded-lg border border-divider bg-surface p-0.5" role={role} aria-label={label}>{children}</div>
);

// One row of cells: the input being read, the stack, or a TM's tape.
function Cells({ label, cells, mark, markAbove, dim = () => false, hot = () => false, extra }) {
  return (
    <div className="flex items-center gap-2">
      <span className="w-12 shrink-0 text-right text-[10px] font-semibold uppercase tracking-wider text-ink-muted">{label}</span>
      <div className="flex items-end gap-0.5 overflow-x-auto pb-0.5">
        {cells.map((c, i) => (
          <div key={i} className="flex flex-col items-center">
            {markAbove && <span className="h-4 whitespace-nowrap font-mono text-[10px] leading-4 text-amber-600">{mark === i ? markAbove : ''}</span>}
            <span className={`flex h-7 min-w-[26px] items-center justify-center rounded border px-1 font-mono text-xs transition-colors duration-300 ${
              hot(i) ? 'border-amber-500 bg-amber-500/15 text-ink' : 'border-divider-strong bg-surface text-ink'
            } ${dim(i) ? 'opacity-40' : ''}`}>{c}</span>
            {!markAbove && <span className="h-3 text-[9px] leading-3 text-amber-500">{mark === i ? '▲' : ''}</span>}
          </div>
        ))}
        {extra}
      </div>
    </div>
  );
}

function RunStrip({ kind, run, nameOf }) {
  if (!run || (!run.input && !run.tape)) return null;
  const verdict = run.verdict === 'accept'
    ? <span className="rounded-full bg-green-500/15 px-2.5 py-0.5 text-[11px] font-semibold text-green-600">Accepted</span>
    : run.verdict === 'reject'
      ? <span className="rounded-full bg-red-500/15 px-2.5 py-0.5 text-[11px] font-semibold text-red-600">Rejected</span>
      : null;

  if (kind === 'tm' && run.tape) {
    const from = Math.max(0, run.head - 9);
    const to = Math.min(run.tape.length, Math.max(run.head + 10, from + 16));
    const cells = [...(from > 0 ? ['…'] : []), ...run.tape.slice(from, to), ...(to < run.tape.length ? ['…'] : [])];
    const headAt = run.head - from + (from > 0 ? 1 : 0);
    return (
      <div className="flex w-full max-w-[760px] flex-wrap items-center justify-center gap-x-4 gap-y-2" aria-label="Tape">
        <Cells label="Tape" cells={cells} mark={headAt} markAbove={`${nameOf(run.active?.[0])} ▼`} hot={(i) => i === headAt} />
        {verdict}
      </div>
    );
  }

  const input = run.input || [];
  const pos = run.pos ?? 0;
  const ended = pos >= input.length;
  return (
    <div className="flex w-full max-w-[760px] flex-col items-center gap-1.5">
      <div className="flex flex-wrap items-center justify-center gap-x-4 gap-y-2">
        <Cells
          label="Input"
          cells={input.length ? input : [EPS]}
          mark={input.length ? (ended ? -1 : pos) : -1}
          dim={(i) => input.length > 0 && i < pos}
          hot={(i) => input.length > 0 && i === pos}
          extra={(
            <div className="flex flex-col items-center">
              <span className="flex h-7 items-center px-1 font-mono text-[10px] text-ink-muted">end</span>
              <span className="h-3 text-[9px] leading-3 text-amber-500">{ended ? '▲' : ''}</span>
            </div>
          )}
        />
        {verdict}
      </div>
      {kind === 'pda' && (
        <Cells
          label="Stack"
          cells={run.stack?.length ? run.stack : ['empty']}
          dim={() => !run.stack?.length}
          hot={(i) => i === 0 && !!run.stack?.length}
          extra={run.stack?.length ? <span className="mb-3 self-center pl-1 text-[10px] text-ink-muted">← top first</span> : null}
        />
      )}
    </div>
  );
}

// The transition table the way it's drawn on paper: states down the side,
// symbols across the top, the move in each cell.
function TableView({ data, kind }) {
  const { tuple, parts } = formalParts(data);
  const grid = transitionGrid(data);
  const line = 'border-ink-soft/60';
  return (
    <div className="flex w-full max-w-[760px] flex-col items-center gap-3">
      {grid.rows.length && grid.columns.length ? (
        <div className="max-w-full overflow-x-auto">
          <table className="border-collapse font-mono text-[13px] text-ink" aria-label="Transition table">
            <thead>
              <tr>
                <th scope="col" className={`border-b-2 border-r-2 ${line} px-4 py-2.5 text-left font-sans text-sm font-semibold`}>States</th>
                {grid.columns.map((c, i) => (
                  <th key={c} scope="col" className={`border-b-2 ${line} ${i ? 'border-l' : ''} px-5 py-2.5 text-center text-sm font-semibold`}>{c}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {grid.rows.map((r) => (
                <tr key={r.state} className={`border-b ${line}`}>
                  <th scope="row" className={`border-r-2 ${line} whitespace-nowrap px-4 py-2.5 text-left font-semibold`}>
                    <span className="inline-block w-6 text-primary" title={[r.start && 'start', r.accept && 'accepting', r.reject && 'reject'].filter(Boolean).join(', ') || undefined}>
                      {r.start ? '→' : ''}{r.accept ? '*' : ''}
                    </span>
                    {r.state}
                  </th>
                  {r.cells.map((c, j) => (
                    <td key={j} className={`${j ? `border-l ${line}` : ''} whitespace-nowrap px-5 py-2.5 text-center ${c.bad ? 'text-danger' : c.empty ? 'text-ink-muted' : ''}`}>{c.text}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <p className="py-6 text-center text-xs text-ink-muted">Nothing to tabulate yet: draw some states and moves first.</p>
      )}
      <div className="w-full rounded-lg border border-divider bg-surface-sunk/50 px-3 py-2 font-mono text-xs text-ink">
        <span className="text-ink-soft">{tuple}</span>
        <div className="mt-1 flex flex-wrap gap-x-4 gap-y-1">
          {parts.map(([k, v]) => <span key={k}><span className="text-ink-muted">{k} = </span>{v}</span>)}
        </div>
      </div>
      <p className="text-[11px] text-ink-muted">
        → start · * accepting{kind === 'tm' ? ' · cells are (next state, write, move) · ␣ blank' : kind === 'pda' ? ' · columns are input, top of stack · cells are (next state, push)' : ''}
      </p>
    </div>
  );
}

function StatusLine({ g, kind, issues, open, setOpen, onPick }) {
  const set = (xs) => `{${xs.join(', ')}}`;
  const summary = [
    `${g.states.length} state${g.states.length === 1 ? '' : 's'}`,
    `Σ = ${set(g.sigma)}`,
    ...(kind === 'pda' || kind === 'tm' ? [`Γ = ${set(g.gamma)}`] : []),
  ].join(' · ');
  const serious = issues.filter((i) => i.level !== 'note');
  const worst = issues.some((i) => i.level === 'error') ? 'error' : serious.length ? 'warn' : 'note';
  const first = serious[0] || issues[0];
  const Icon = worst === 'note' ? Info : TriangleAlert;
  const tone = worst === 'error' ? 'text-danger' : worst === 'warn' ? 'text-amber-600' : 'text-ink-muted';
  return (
    <div className="flex w-full max-w-[760px] flex-col gap-1 text-[11px]">
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
        <span className="font-mono text-ink-muted">{summary}</span>
        {!serious.length && (
          <span className="flex items-center gap-1 font-medium text-green-600"><CircleCheck size={12} aria-hidden="true" /> {KIND_INFO[kind].ok}</span>
        )}
      </div>
      {first && (
        <div className={`flex items-start gap-1.5 ${tone}`} role={worst === 'error' ? 'alert' : undefined}>
          <Icon size={12} className="mt-[1px] shrink-0" aria-hidden="true" />
          <div className="min-w-0 flex-1">
            {(open ? issues : [first]).map((it, i) => (
              <button key={i} type="button" onClick={() => onPick(it)}
                className={`block text-left hover:underline ${it.level === 'error' ? 'text-danger' : it.level === 'warn' ? 'text-amber-600' : 'text-ink-muted'}`}>
                {it.text}
              </button>
            ))}
          </div>
          {issues.length > 1 && (
            <button type="button" onClick={() => setOpen(!open)} className="shrink-0 font-medium text-ink-soft hover:text-ink" aria-expanded={open}>
              {open ? 'Less' : `+${issues.length - 1} more`}
            </button>
          )}
        </div>
      )}
    </div>
  );
}

// ─── The label editor: one box per symbol ────────────────────────────────────

const CELL_NAMES = { pda: ['read', 'pop', 'push'], tm: ['read', 'write', 'move'] };

/**
 * Edits an arrow's moves as rows of boxes, one symbol each, but types like
 * one line: ← → cross between boxes at their edges, the separator you'd type
 * (`,` `/` `;`) jumps to the next box or row, Backspace in an empty box goes
 * back. Enter saves, Esc cancels, clicking away saves.
 */
function LabelEditor({ kind, notation, initial, focusLast, onDone }) {
  const finite = kind === 'dfa' || kind === 'nfa';
  const [rows, setRowsState] = useState(initial);
  const rowsRef = useRef(initial);
  const refs = useRef({});
  const rootRef = useRef(null);
  const lastFocus = useRef({ ri: 0, ci: 0 });
  const finished = useRef(false);
  const setRows = (next) => { rowsRef.current = next; setRowsState(next); };
  const finish = (save) => {
    if (finished.current) return;
    finished.current = true;
    onDone(save ? rowsRef.current : null);
  };
  const focusCell = (ri, ci, caret = 'end') => requestAnimationFrame(() => {
    const el = refs.current[`${ri}:${ci}`];
    if (!el) return;
    el.focus();
    const at = caret === 'end' ? el.value.length : 0;
    el.setSelectionRange(at, at);
  });

  useEffect(() => {
    const ri = focusLast ? initial.length - 1 : 0;
    focusCell(ri, focusLast ? initial[ri].length - 1 : 0, 'end');
    // only when the editor opens
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const order = rows.flatMap((r, ri) => r.map((_, ci) => [ri, ci]));
  const setCell = (ri, ci, value) => setRows(rows.map((r, i) => (i === ri ? r.map((c, j) => (j === ci ? value : c)) : r)));
  const addRow = (after) => {
    setRows([...rows.slice(0, after + 1), ['', '', ''], ...rows.slice(after + 1)]);
    focusCell(after + 1, 0, 'start');
  };
  const addCell = (after) => {
    setRows([[...rows[0].slice(0, after + 1), '', ...rows[0].slice(after + 1)]]);
    focusCell(0, after + 1, 'start');
  };
  const removeRow = (ri) => {
    const next = rows.filter((_, i) => i !== ri);
    setRows(next.length ? next : [['', '', '']]);
    focusCell(Math.max(0, ri - 1), 0, 'end');
  };

  // the separator that moves you on from each box, as you'd type the label
  const nextOn = (ci, key) => {
    if (finite) return key === ',' || key === ' ';
    if (kind === 'pda') return (ci === 0 && key === ',') || (ci === 1 && (key === '/' || key === '>'));
    return (ci === 0 && (key === '/' || key === '>')) || (ci === 1 && key === ',');
  };

  const onKey = (e, ri, ci) => {
    e.stopPropagation();
    const el = e.currentTarget;
    const atStart = el.selectionStart === 0 && el.selectionEnd === 0;
    const atEnd = el.selectionStart === el.value.length && el.selectionEnd === el.value.length;
    const idx = order.findIndex(([r, c]) => r === ri && c === ci);
    if (e.key === 'Enter') {
      e.preventDefault();
      if (e.shiftKey && !finite) addRow(ri); else finish(true);
    } else if (e.key === 'Escape') {
      e.preventDefault();
      finish(false);
    } else if (e.key === 'ArrowRight' && atEnd && idx < order.length - 1) {
      e.preventDefault();
      focusCell(...order[idx + 1], 'start');
    } else if (e.key === 'ArrowLeft' && atStart && idx > 0) {
      e.preventDefault();
      focusCell(...order[idx - 1], 'end');
    } else if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && !finite) {
      const to = ri + (e.key === 'ArrowDown' ? 1 : -1);
      if (to >= 0 && to < rows.length) { e.preventDefault(); focusCell(to, ci, 'end'); }
    } else if (e.key === 'Backspace' && !el.value) {
      if (finite && rows[0].length > 1) {
        e.preventDefault();
        setRows([rows[0].filter((_, j) => j !== ci)]);
        focusCell(0, Math.max(0, ci - 1), 'end');
      } else if (!finite && ci === 0 && rows.length > 1 && rows[ri].every((c) => !c)) {
        e.preventDefault();
        removeRow(ri);
      } else if (idx > 0) {
        e.preventDefault();
        focusCell(...order[idx - 1], 'end');
      }
    } else if (e.key === ';' && !finite) {
      e.preventDefault();
      addRow(ri);
    } else if (atEnd && nextOn(ci, e.key)) {
      e.preventDefault();
      if (finite) addCell(ci);
      else if (idx < order.length - 1 && order[idx + 1][0] === ri) focusCell(ri, ci + 1, 'start');
    }
  };

  const insert = (sym) => {
    const { ri, ci } = lastFocus.current;
    const el = refs.current[`${ri}:${ci}`];
    const cur = rows[ri]?.[ci] ?? '';
    const a = el?.selectionStart ?? cur.length;
    const b = el?.selectionEnd ?? a;
    setCell(ri, ci, cur.slice(0, a) + sym + cur.slice(b));
    requestAnimationFrame(() => { el?.focus(); el?.setSelectionRange(a + sym.length, a + sym.length); });
  };

  const sep = (ci) => {
    if (finite) return ',';
    if (kind === 'pda') return ci === 1 ? ',' : notation === 'arrow' ? '→' : '/';
    return ci === 1 ? (notation === 'arrow' ? '→' : '/') : ',';
  };
  const placeholder = (ci, row) => {
    if (finite) return 'a';
    if (kind === 'pda') return EPS;
    return [BLANK, row[0] || 'same', 'R'][ci];
  };
  const helpers = kind === 'nfa' || kind === 'pda' ? [EPS] : kind === 'tm' ? [BLANK, 'L', 'R', 'S'] : [];
  const noBlur = (e) => e.preventDefault();

  return (
    <div
      ref={rootRef}
      onBlur={(e) => { if (!rootRef.current?.contains(e.relatedTarget)) finish(true); }}
      className="flex flex-col gap-1 rounded-lg border border-primary/60 bg-paper p-1.5 shadow-xl"
      role="group"
      aria-label="Edit this move"
    >
      {rows.map((row, ri) => (
        <div key={ri} className="flex items-center gap-1">
          {row.map((cell, ci) => (
            <Fragment key={ci}>
              {ci > 0 && <span className="font-mono text-sm text-ink-muted" aria-hidden="true">{sep(ci)}</span>}
              <input
                ref={(el) => { refs.current[`${ri}:${ci}`] = el; }}
                value={cell}
                placeholder={placeholder(ci, row)}
                onFocus={() => { lastFocus.current = { ri, ci }; }}
                onChange={(e) => setCell(ri, ci, kind === 'tm' && ci === 2 ? e.target.value.toUpperCase() : e.target.value)}
                onKeyDown={(e) => onKey(e, ri, ci)}
                aria-label={finite ? `Symbol ${ci + 1}` : `Move ${ri + 1}: ${CELL_NAMES[kind][ci]}`}
                spellCheck={false}
                autoComplete="off"
                className="h-7 rounded-md border border-divider-strong bg-surface px-1 text-center font-mono text-sm text-ink outline-none placeholder:text-ink-muted/60 focus:border-primary focus:ring-1 focus:ring-primary/40"
                style={{ width: `${Math.max(1, Array.from(cell || placeholder(ci, row)).length) + 2}ch` }}
              />
            </Fragment>
          ))}
          {finite && (
            <button type="button" tabIndex={-1} onMouseDown={noBlur} onClick={() => addCell(row.length - 1)} title="Add a symbol (or type a comma)" aria-label="Add a symbol"
              className="rounded-md px-1 text-ink-muted hover:bg-surface-sunk hover:text-primary"><Plus size={13} /></button>
          )}
          {!finite && rows.length > 1 && (
            <button type="button" tabIndex={-1} onMouseDown={noBlur} onClick={() => removeRow(ri)} title="Remove this move" aria-label={`Remove move ${ri + 1}`}
              className="rounded-md px-0.5 text-ink-muted hover:bg-danger-wash hover:text-danger"><X size={12} /></button>
          )}
        </div>
      ))}
      <div className="flex items-center gap-1 border-t border-divider pt-1 text-[10px] text-ink-muted">
        {!finite && (
          <button type="button" tabIndex={-1} onMouseDown={noBlur} onClick={() => addRow(rows.length - 1)} title="Add another move on this arrow (or type ;)"
            className="flex items-center gap-0.5 rounded px-1 py-0.5 font-medium hover:bg-surface-sunk hover:text-primary"><Plus size={11} aria-hidden="true" /> move</button>
        )}
        {helpers.map((h) => (
          <button key={h} type="button" tabIndex={-1} onMouseDown={noBlur} onClick={() => insert(h)} title={`Insert ${h}`} aria-label={`Insert ${h}`}
            className="rounded px-1.5 py-0.5 font-mono text-xs text-ink-soft hover:bg-surface-sunk hover:text-primary">{h}</button>
        ))}
        <span className="ml-auto whitespace-nowrap pl-2">Enter ✓ · Esc ✕</span>
      </div>
    </div>
  );
}

// ─── The diagram ─────────────────────────────────────────────────────────────

export function AutomatonDiagram({ data, updateData }) {
  const { readOnly } = useDiagram();
  const uid = useId().replace(/:/g, '');
  const kind = isTocKind(data.kind) ? data.kind : 'dfa';
  const info = KIND_INFO[kind];
  const states = useMemo(() => data.states || [], [data.states]);
  const transitions = useMemo(() => data.transitions || [], [data.transitions]);
  const start = data.start ?? null;
  const run = data.run || null;
  const recording = !!(run || data.phase);
  const editable = !readOnly;

  const svgRef = useRef(null);
  const scrollRef = useRef(null);
  const editLive = useRef(null);
  const history = useRef({ past: [], future: [] });
  const [hist, setHist] = useState({ past: 0, future: 0 }); // how much undo/redo there is, for the buttons
  const [tool, setTool] = useState('select');
  const [zoom, setZoom] = useState(1);
  const [sel, setSel] = useState(null); // { type: 'state' | 'edge', id }
  const [drag, setDrag] = useState(null);
  const [hover, setHover] = useState(null);
  const [edit, setEditState] = useState(null); // state: { type, id, value } · edge: { type, id, rows | null, text, fresh, focusLast }
  const [issuesOpen, setIssuesOpen] = useState(false);
  const [localView, setLocalView] = useState(null);
  const [localNotation, setLocalNotation] = useState(null);
  const menu = useContextMenu();

  const setEdit = (e) => { editLive.current = e; setEditState(e); };
  const view = !recording && (readOnly ? (localView ?? data.view) : data.view) === 'table' ? 'table' : 'diagram';
  const setView = (v) => { if (readOnly) setLocalView(v); else updateData({ view: v }); };
  const notation = readOnly ? (localNotation ?? notationOf(data)) : notationOf(data);
  const setNotation = (n) => { if (readOnly) setLocalNotation(n); else updateData({ notation: n }); };

  // Ctrl/Cmd + wheel zooms the canvas (a native listener: React's wheel handler can't stop the page zooming)
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return undefined;
    const onWheel = (e) => {
      if (!e.ctrlKey && !e.metaKey) return;
      e.preventDefault();
      setZoom((z) => {
        const i = ZOOMS.findIndex((x) => x >= z - 0.001);
        return ZOOMS[clamp(i + (e.deltaY < 0 ? 1 : -1), 0, ZOOMS.length - 1)];
      });
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [view]);
  const zoomBy = (step) => setZoom((z) => ZOOMS[clamp(ZOOMS.findIndex((x) => x >= z - 0.001) + step, 0, ZOOMS.length - 1)]);

  const live = drag?.type === 'move' ? { move: drag } : drag?.type === 'bend' && drag.moved ? { bend: drag } : null;
  const scene = buildScene(kind, states, transitions, live, notation);
  // the canvas size comes from the diagram at rest, so it doesn't jump around mid-drag
  const bounds = sceneBounds(live ? buildScene(kind, states, transitions, null, notation) : scene, states, start);
  const vb = drag?.vb || bounds;
  const { byId, P } = scene;
  const radius = (s) => stateRadius(s.name);

  const checked = useMemo(() => (recording ? null : analyze(data)), [recording, data]);
  const g = checked?.g || compile(data);
  const badEdges = new Set((checked?.issues || []).filter((i) => i.edge && i.level === 'error').map((i) => i.edge));

  // ── history: each entry restores exactly the keys it changed ──
  const syncHist = () => setHist({ past: history.current.past.length, future: history.current.future.length });
  const commit = (patch) => {
    const undo = Object.fromEntries(Object.keys(patch).map((k) => [k, data[k] ?? null]));
    const h = history.current;
    h.past.push({ undo, redo: patch });
    if (h.past.length > 100) h.past.shift();
    h.future = [];
    updateData(patch);
    syncHist();
  };
  // Fold a follow-up change (a new arrow's label) into the entry that made it.
  const amendLast = (patch) => {
    const last = history.current.past[history.current.past.length - 1];
    if (last) last.redo = { ...last.redo, ...patch };
    updateData(patch);
  };
  const dropLast = () => {
    const last = history.current.past.pop();
    if (last) updateData(last.undo);
    syncHist();
  };
  const undo = () => {
    const e = history.current.past.pop();
    if (!e) return;
    history.current.future.push(e);
    updateData(e.undo);
    setSel(null);
    syncHist();
  };
  const redo = () => {
    const e = history.current.future.pop();
    if (!e) return;
    history.current.past.push(e);
    updateData(e.redo);
    syncHist();
  };

  // ── pointer helpers ──
  const toSvg = (e) => {
    const m = svgRef.current?.getScreenCTM?.();
    if (!m) return { x: 0, y: 0 };
    const p = new DOMPoint(e.clientX, e.clientY).matrixTransform(m.inverse());
    return { x: p.x, y: p.y };
  };
  const capture = (e) => { try { svgRef.current?.setPointerCapture(e.pointerId); } catch { /* not capturable */ } };
  const focusCanvas = () => svgRef.current?.focus({ preventScroll: true });
  const stateAt = (p) => [...states].reverse().find((s) => Math.hypot(p.x - s.x, p.y - s.y) <= radius(s) + 6) || null;
  const edgeAt = (p) => {
    const onLabel = scene.edges.find(({ box }) => p.x >= box.left - 4 && p.x <= box.left + box.w + 4 && p.y >= box.top - 3 && p.y <= box.top + box.h + 3);
    if (onLabel) return onLabel.t;
    const near = scene.edges.find(({ g: geo }) => geo.pts.some((q, i) => i > 0 && segDist(p, geo.pts[i - 1], q) < 8));
    return near ? near.t : null;
  };
  const clampPoint = (p, r, v = bounds) => ({
    x: Math.round(clamp(p.x, Math.max(r + 4, v.x + r + 4), v.x + v.w - r - 4)),
    y: Math.round(clamp(p.y, Math.max(r + 4, v.y + r + 4), v.y + v.h - r - 4)),
  });

  // A loop goes where the state's other arrows aren't.
  const freeLoopAngle = (id) => {
    const s = byId[id];
    const taken = transitions.filter((t) => t.from !== t.to && (t.from === id || t.to === id)).map((t) => {
      const o = byId[t.from === id ? t.to : t.from];
      return o ? Math.atan2(o.y - s.y, o.x - s.x) * (180 / Math.PI) : null;
    }).filter((a) => a !== null);
    transitions.filter((t) => t.from === id && t.to === id).forEach((t) => taken.push(t.angle ?? -90));
    if (s.id === start) taken.push(180);
    const gap = (a) => Math.min(360, ...taken.map((b) => Math.abs(((a - b) % 360 + 540) % 360 - 180)));
    return LOOP_ANGLES.reduce((best, a) => (gap(a) > gap(best) + 1 ? a : best), LOOP_ANGLES[0]);
  };

  const makeState = (p) => {
    const name = nextStateName(states);
    const at = clampPoint(p, stateRadius(name));
    return { id: newId('s', states), name, x: at.x, y: at.y };
  };
  const addStateAt = (p) => {
    const s = makeState(p);
    commit({ states: [...states, s], ...(!states.length || !byId[start] ? { start: s.id } : {}) });
    setSel({ type: 'state', id: s.id });
  };
  const loadExample = () => { commit(exampleFor(kind)); setSel(null); };

  // ── editing ──
  const openStateEdit = (s) => setEdit({ type: 'state', id: s.id, value: s.name });
  const openEdgeEdit = (t, append = false) => {
    const rows = labelToRows(kind, t.label);
    if (!rows) { setEdit({ type: 'edge', id: t.id, rows: null, text: formatLabel(kind, t.label, notation), fresh: false }); return; }
    const finite = kind === 'dfa' || kind === 'nfa';
    const grown = !append || !t.label ? rows : finite ? [[...rows[0], '']] : [...rows, ['', '', '']];
    setEdit({ type: 'edge', id: t.id, rows: grown, fresh: false, focusLast: append });
  };

  const connect = (from, to, at) => {
    let nextStates = states;
    let target = to;
    if (!target) {
      const s = makeState(at);
      nextStates = [...states, s];
      target = s.id;
    }
    const existing = transitions.find((t) => t.from === from && t.to === target);
    if (existing) {
      setSel({ type: 'edge', id: existing.id });
      openEdgeEdit(existing, true);
      return;
    }
    const id = newId('t', transitions);
    const t = { id, from, to: target, label: '', ...(from === target ? { angle: freeLoopAngle(from) } : {}) };
    commit({ ...(nextStates !== states ? { states: nextStates } : {}), transitions: [...transitions, t] });
    setSel({ type: 'edge', id });
    setEdit({ type: 'edge', id, rows: labelToRows(kind, ''), fresh: true });
  };

  const finishStateEdit = (save) => {
    const ed = editLive.current;
    if (!ed || ed.type !== 'state') return;
    setEdit(null);
    const s = byId[ed.id];
    const name = ed.value.trim();
    if (save && s && name && name !== s.name) commit({ states: states.map((x) => (x.id === ed.id ? { ...x, name } : x)) });
    focusCanvas();
  };
  // label: the new label, or null to cancel. An emptied label removes the arrow.
  const finishEdgeEdit = (label) => {
    const ed = editLive.current;
    if (!ed || ed.type !== 'edge') return;
    setEdit(null);
    const t = transitions.find((x) => x.id === ed.id);
    if (!t) return;
    if (ed.fresh && !label) { dropLast(); setSel(null); focusCanvas(); return; }
    if (label === '') { removeEdge(t.id); focusCanvas(); return; }
    if (label != null && label !== t.label) {
      const next = transitions.map((x) => (x.id === ed.id ? { ...x, label } : x));
      if (ed.fresh) amendLast({ transitions: next }); else commit({ transitions: next });
    }
    focusCanvas();
  };

  // ── actions on the selection ──
  const toggleStart = (id) => commit({ start: start === id ? null : id });
  const toggleFlag = (id, flag) => commit({
    states: states.map((s) => (s.id !== id ? s : { ...s, [flag]: !s[flag], ...(flag === 'accept' && !s.accept ? { reject: false } : {}), ...(flag === 'reject' && !s.reject ? { accept: false } : {}) })),
  });
  const removeState = (id) => {
    commit({ states: states.filter((s) => s.id !== id), transitions: transitions.filter((t) => t.from !== id && t.to !== id), ...(start === id ? { start: null } : {}) });
    setSel(null);
  };
  const removeEdge = (id) => { commit({ transitions: transitions.filter((t) => t.id !== id) }); setSel(null); };
  const unbent = (t) => Object.fromEntries(Object.entries(t).filter(([k]) => k !== 'bend'));
  const straighten = (id) => commit({ transitions: transitions.map((t) => (t.id === id ? unbent(t) : t)) });
  const reverse = (id) => commit({ transitions: transitions.map((t) => (t.id === id ? { ...t, from: t.to, to: t.from } : t)) });
  const clearAll = () => { commit({ states: [], transitions: [], start: null, caption: '' }); setSel(null); };
  const tidy = () => commit(arrange(data));

  const selState = sel?.type === 'state' ? byId[sel.id] : null;
  const selEdge = sel?.type === 'edge' ? transitions.find((t) => t.id === sel.id) : null;

  // ── pointer handling ──
  const downState = (e, s, zone) => {
    if (!editable || e.button !== 0) return;
    e.stopPropagation();
    focusCanvas();
    if (tool === 'erase') { removeState(s.id); return; }
    const p = toSvg(e);
    setSel({ type: 'state', id: s.id });
    capture(e);
    if (tool === 'link' || zone === 'ring' || e.shiftKey) setDrag({ type: 'link', from: s.id, x: p.x, y: p.y, target: null, vb: bounds });
    else setDrag({ type: 'move', id: s.id, x: s.x, y: s.y, dx: p.x - s.x, dy: p.y - s.y, sx: p.x, sy: p.y, moved: false, vb: bounds });
  };
  const downEdge = (e, t, onLabel) => {
    if (!editable || e.button !== 0) return;
    e.stopPropagation();
    focusCanvas();
    if (tool === 'erase') { removeEdge(t.id); return; }
    const p = toSvg(e);
    setSel({ type: 'edge', id: t.id });
    capture(e);
    setDrag({ type: 'bend', id: t.id, onLabel, sx: p.x, sy: p.y, moved: false, vb: bounds, bend: t.bend ?? null, angle: t.angle ?? -90 });
  };
  const downBlank = (e) => {
    if (!editable || e.button !== 0) return;
    focusCanvas();
    if (tool === 'state') { addStateAt(toSvg(e)); return; }
    setSel(null);
  };

  const onMove = (e) => {
    if (!drag) return;
    const p = toSvg(e);
    if (drag.type === 'move') {
      const s = byId[drag.id];
      if (!s) return;
      const at = clampPoint({ x: p.x - drag.dx, y: p.y - drag.dy }, radius(s), drag.vb);
      setDrag({ ...drag, ...at, moved: drag.moved || Math.hypot(p.x - drag.sx, p.y - drag.sy) > 3 });
    } else if (drag.type === 'link') {
      setDrag({ ...drag, x: p.x, y: p.y, target: stateAt(p)?.id ?? null });
    } else if (drag.type === 'bend') {
      const t = transitions.find((x) => x.id === drag.id);
      const moved = drag.moved || Math.hypot(p.x - drag.sx, p.y - drag.sy) > 3;
      if (!t || !moved) return;
      const a = byId[t.from], b = byId[t.to];
      if (t.from === t.to) {
        let angle = (Math.atan2(p.y - a.y, p.x - a.x) * 180) / Math.PI;
        const snap = Math.round(angle / 45) * 45;
        if (Math.abs(angle - snap) < 9) angle = snap;
        setDrag({ ...drag, moved, angle: Math.round(angle) });
      } else {
        const dx = b.x - a.x, dy = b.y - a.y;
        const len = Math.hypot(dx, dy) || 1;
        let bend = (p.x - (a.x + b.x) / 2) * (dy / len) + (p.y - (a.y + b.y) / 2) * (-dx / len);
        if (Math.abs(bend) < 8) bend = transitions.some((x) => x.from === t.to && x.to === t.from) ? null : 0;
        setDrag({ ...drag, moved, bend: bend === null ? null : Math.round(bend) });
      }
    }
  };

  const onUp = (e) => {
    const d = drag;
    if (!d) return;
    setDrag(null);
    if (d.type === 'move') {
      if (d.moved) commit({ states: states.map((s) => (s.id === d.id ? { ...s, x: d.x, y: d.y } : s)) });
    } else if (d.type === 'bend') {
      const t = transitions.find((x) => x.id === d.id);
      if (!t) return;
      if (!d.moved) { if (d.onLabel) openEdgeEdit(t); return; } // a click on a label edits it
      commit({
        transitions: transitions.map((x) => {
          if (x.id !== d.id) return x;
          if (x.from === x.to) return { ...x, angle: d.angle };
          return d.bend === null ? unbent(x) : { ...x, bend: d.bend };
        }),
      });
    } else if (d.type === 'link') {
      const p = toSvg(e);
      const target = stateAt(p);
      const from = byId[d.from];
      if (target) connect(d.from, target.id);
      else if (from && Math.hypot(p.x - from.x, p.y - from.y) > radius(from) + 28) connect(d.from, null, p);
    }
  };

  // Pointer capture retargets double-clicks to the canvas, so find what's under the pointer here.
  const onDoubleClick = (e) => {
    if (!editable || recording || tool === 'erase') return;
    const p = toSvg(e);
    const s = stateAt(p);
    if (s) { openStateEdit(s); return; }
    const t = edgeAt(p);
    if (t) { setSel({ type: 'edge', id: t.id }); openEdgeEdit(t); return; }
    if (tool === 'select') addStateAt(p);
  };

  const onKeyDown = (e) => {
    if (!editable || editLive.current) return;
    const mod = e.metaKey || e.ctrlKey;
    const key = e.key.toLowerCase();
    if (mod && (key === 'z' || key === 'y')) {
      e.preventDefault();
      e.stopPropagation();
      if (key === 'y' || e.shiftKey) redo(); else undo();
      return;
    }
    if (!mod && !e.altKey) {
      const t = TOOLS.find((x) => x[3] === key);
      if (t) { e.preventDefault(); setTool(t[0]); return; }
    }
    if (!sel) return;
    if (e.key === 'Delete' || e.key === 'Backspace') {
      e.preventDefault();
      e.stopPropagation();
      if (selState) removeState(selState.id);
      if (selEdge) removeEdge(selEdge.id);
    } else if (e.key === 'Enter') {
      e.preventDefault();
      if (selState) openStateEdit(selState);
      if (selEdge) openEdgeEdit(selEdge);
    } else if (e.key === 'Escape') {
      setSel(null);
    }
  };

  // ── right-click ──
  const later = (fn) => () => setTimeout(fn, 0); // after the closing menu has handed focus back
  const stateMenu = (e, s) => {
    if (!editable) return;
    setSel({ type: 'state', id: s.id });
    menu.open(e, [
      { label: 'Rename', icon: Pencil, shortcut: 'Enter', onSelect: later(() => openStateEdit(s)) },
      { label: 'Start state', checked: start === s.id, onSelect: () => toggleStart(s.id) },
      { label: kind === 'tm' ? 'Accept state' : 'Accepting state', checked: !!s.accept, onSelect: () => toggleFlag(s.id, 'accept') },
      kind === 'tm' && { label: 'Reject state', checked: !!s.reject, onSelect: () => toggleFlag(s.id, 'reject') },
      '-',
      { label: 'Add a loop', icon: Repeat, onSelect: later(() => connect(s.id, s.id)) },
      '-',
      { label: 'Delete state', icon: Trash2, shortcut: 'Delete', danger: true, onSelect: () => removeState(s.id) },
    ]);
  };
  const edgeMenu = (e, t) => {
    if (!editable) return;
    setSel({ type: 'edge', id: t.id });
    const loop = t.from === t.to;
    menu.open(e, [
      { label: 'Edit label', icon: Pencil, shortcut: 'Enter', onSelect: later(() => openEdgeEdit(t)) },
      !loop && { label: 'Straighten', icon: Minus, disabled: t.bend == null, onSelect: () => straighten(t.id) },
      !loop && { label: 'Reverse direction', icon: ArrowLeftRight, disabled: transitions.some((x) => x.from === t.to && x.to === t.from), onSelect: () => reverse(t.id) },
      '-',
      { label: 'Delete move', icon: Trash2, shortcut: 'Delete', danger: true, onSelect: () => removeEdge(t.id) },
    ]);
  };
  const blankMenu = (e) => {
    if (!editable) return;
    const p = toSvg(e);
    menu.open(e, [
      { label: 'Add a state here', icon: Plus, onSelect: () => addStateAt(p) },
      { label: 'Arrange automatically', icon: LayoutGrid, disabled: states.length < 2, onSelect: tidy },
      { label: `Load the example (${EXAMPLE_NAME[kind]})`, icon: BookOpen, onSelect: loadExample },
      '-',
      { label: 'Undo', icon: Undo2, shortcut: 'Mod+Z', disabled: !hist.past, onSelect: undo },
      { label: 'Redo', icon: Redo2, shortcut: 'Mod+Shift+Z', disabled: !hist.future, onSelect: redo },
      '-',
      { label: 'Clear diagram', icon: Trash2, danger: true, disabled: !states.length, onSelect: clearAll },
    ]);
  };

  const pickIssue = (it) => {
    if (!editable) return;
    if (it.state && byId[it.state]) setSel({ type: 'state', id: it.state });
    else if (it.edge) setSel({ type: 'edge', id: it.edge });
  };

  // ── what each thing looks like ──
  const active = new Set(run?.active || []);
  const taken = new Set(run?.taken || []);
  const fresh = new Set(run?.fresh || []);
  const groups = run?.groups || null;

  const stateLook = (s) => {
    if (active.has(s.id)) {
      const v = run?.verdict;
      return { cls: v === 'accept' ? 'fill-green-500/25 stroke-green-500' : v === 'reject' ? 'fill-red-500/20 stroke-red-500' : 'fill-amber-500/25 stroke-amber-500', sw: 2.4 };
    }
    if (fresh.has(s.id)) return { cls: 'fill-sky-500/20 stroke-sky-500', sw: 2.2 };
    if (groups && groups[s.id] !== undefined) {
      const c = GROUP_COLORS[groups[s.id] % GROUP_COLORS.length];
      return { cls: '', sw: 2.2, style: { fill: c, fillOpacity: 0.2, stroke: c } };
    }
    if (editable && tool === 'erase' && hover === s.id) return { cls: 'fill-red-500/20 stroke-red-500', sw: 2.2 };
    if (editable && selState?.id === s.id) return { cls: 'fill-primary/10 stroke-primary', sw: 2.4 };
    if (s.reject && kind === 'tm') return { cls: 'fill-surface stroke-red-500/80', sw: 1.8, dash: '4 3' };
    return { cls: 'fill-surface stroke-ink-soft', sw: 1.6 };
  };
  const edgeTone = (t) => {
    if (taken.has(t.id)) return { stroke: 'stroke-amber-500', fill: 'fill-amber-500', text: 'fill-amber-600', sw: 2.6 };
    if (editable && selEdge?.id === t.id) return { stroke: 'stroke-primary', fill: 'fill-primary', text: 'fill-primary', sw: 2.2 };
    if (editable && !recording && badEdges.has(t.id)) return { stroke: 'stroke-ink-muted', fill: 'fill-ink-muted', text: 'fill-danger', sw: 1.5 };
    return { stroke: 'stroke-ink-muted', fill: 'fill-ink-muted', text: 'fill-ink', sw: 1.5 };
  };

  // the arrow being drawn
  let preview = null;
  if (drag?.type === 'link' && byId[drag.from]) {
    const a = byId[drag.from];
    const tgt = drag.target ? byId[drag.target] : null;
    if (tgt && tgt.id === a.id) preview = loopGeometry(a, radius(a), freeLoopAngle(a.id));
    else if (tgt) preview = edgeGeometry(a, radius(a), tgt, radius(tgt), 0);
    else if (Math.hypot(drag.x - a.x, drag.y - a.y) > radius(a) + 2) preview = edgeGeometry(a, radius(a), { x: drag.x, y: drag.y }, 0.01, 0);
  }

  const editAt = (() => {
    if (!edit) return null;
    if (edit.type === 'state') { const s = byId[edit.id]; return s ? P(s) : null; }
    const e = scene.edges.find((x) => x.t.id === edit.id);
    return e ? { x: e.box.cx, y: e.box.cy } : null;
  })();
  const pct = (p) => ({ left: `${((p.x - vb.x) / vb.w) * 100}%`, top: `${((p.y - vb.y) / vb.h) * 100}%` });

  const startArrow = byId[start] ? (() => {
    const p = P(byId[start]);
    const r = radius(byId[start]);
    return { d: `M${f(p.x - r - 34)} ${f(p.y)}L${f(p.x - r - HEAD * 0.8)} ${f(p.y)}`, head: arrowHead({ x: p.x - r, y: p.y }, { x: 1, y: 0 }) };
  })() : null;

  const accepting = states.filter((s) => s.accept).map((s) => s.name);
  const ariaLabel = `${info.short} with ${states.length} state${states.length === 1 ? '' : 's'}${byId[start] ? `, start ${byId[start].name}` : ''}${accepting.length ? `, accepting ${accepting.join(', ')}` : ''}. The transition table view lists every move.`;
  const canvasCursor = !editable ? 'default' : tool === 'state' ? 'copy' : tool === 'link' || tool === 'erase' ? 'crosshair' : 'default';
  const drawing = editable && !recording;

  return (
    <div className="flex w-full min-w-0 flex-col items-center gap-2.5">
      <div className="flex flex-wrap items-center justify-center gap-1.5">
        {drawing && view === 'diagram' && (
          <>
            <Group label="Drawing tools" role="toolbar">
              {TOOLS.map(([id, Icon, tip]) => <IconButton key={id} onClick={() => setTool(id)} label={tip} icon={Icon} active={tool === id} />)}
            </Group>
            <Group label="Edit">
              <IconButton onClick={undo} disabled={!hist.past} label="Undo (Ctrl/Cmd+Z)" icon={Undo2} />
              <IconButton onClick={redo} disabled={!hist.future} label="Redo (Ctrl/Cmd+Shift+Z)" icon={Redo2} />
              <IconButton onClick={clearAll} disabled={!states.length} label="Clear the diagram (undo brings it back)" icon={Trash2} danger />
            </Group>
          </>
        )}
        {view === 'diagram' && (
          <Group label="Zoom">
            <IconButton onClick={() => zoomBy(-1)} disabled={zoom <= ZOOMS[0]} label="Zoom out (Ctrl/Cmd + scroll)" icon={ZoomOut} />
            <button type="button" onClick={() => setZoom(1)} title="Back to 100%" className="min-w-[44px] rounded-md px-1 py-1 text-center font-mono text-[11px] text-ink-soft hover:bg-surface-sunk hover:text-ink">{Math.round(zoom * 100)}%</button>
            <IconButton onClick={() => zoomBy(1)} disabled={zoom >= ZOOMS[ZOOMS.length - 1]} label="Zoom in (Ctrl/Cmd + scroll)" icon={ZoomIn} />
          </Group>
        )}
        {!recording && (
          <Group label="View" role="radiogroup">
            {[['diagram', 'Diagram'], ['table', 'Transition table']].map(([id, label]) => (
              <button key={id} type="button" role="radio" aria-checked={view === id} onClick={() => setView(id)}
                className={`rounded-md px-2.5 py-1 text-[11px] font-medium transition-colors ${view === id ? 'bg-primary/15 text-primary' : 'text-ink-muted hover:text-ink'}`}>{label}</button>
            ))}
          </Group>
        )}
        {(kind === 'pda' || kind === 'tm') && !recording && (
          <Group label="Label style" role="radiogroup">
            {['slash', 'arrow'].map((n) => (
              <button key={n} type="button" role="radio" aria-checked={notation === n} onClick={() => setNotation(n)} title={n === 'slash' ? 'Labels like a/X, R' : 'Labels like a → X, R'}
                className={`rounded-md px-2 py-1 font-mono text-[11px] transition-colors ${notation === n ? 'bg-primary/15 text-primary' : 'text-ink-muted hover:text-ink'}`}>{NOTATION_EXAMPLE[kind][n]}</button>
            ))}
          </Group>
        )}
      </div>

      {view === 'table' ? <TableView data={{ ...data, notation }} kind={kind} /> : (
        <div ref={scrollRef} className="w-full max-w-[760px] overflow-auto">
          <div className={`relative mx-auto ${drawing ? 'rounded-xl border border-divider bg-surface-sunk/30' : ''}`} style={{ width: `${zoom * 100}%` }}>
            <svg
              ref={svgRef}
              viewBox={`${vb.x} ${vb.y} ${vb.w} ${vb.h}`}
              className="block h-auto w-full touch-none select-none outline-none focus-visible:ring-2 focus-visible:ring-primary/40"
              style={{ borderRadius: 12, cursor: canvasCursor }}
              role="img"
              aria-label={ariaLabel}
              tabIndex={editable ? 0 : -1}
              onPointerMove={onMove}
              onPointerUp={onUp}
              onPointerCancel={() => setDrag(null)}
              onDoubleClick={onDoubleClick}
              onKeyDown={onKeyDown}
            >
              <defs>
                <pattern id={`dots-${uid}`} width="20" height="20" patternUnits="userSpaceOnUse">
                  <circle cx="1" cy="1" r="0.9" className="fill-ink-muted" opacity="0.28" />
                </pattern>
              </defs>
              <rect x={vb.x} y={vb.y} width={vb.w} height={vb.h} fill={drawing ? `url(#dots-${uid})` : 'transparent'} onPointerDown={downBlank} onContextMenu={blankMenu} />

              {!states.length && !editable && (
                <text x={vb.x + vb.w / 2} y={vb.y + vb.h / 2} textAnchor="middle" fontSize="13" className="pointer-events-none fill-ink-muted">An empty diagram</text>
              )}

              {/* arrows */}
              {scene.edges.map(({ t, g: geo, lines, box }) => {
                const tone = edgeTone(t);
                const shown = lines.length ? lines : editable ? ['?'] : [];
                const isEditing = edit?.type === 'edge' && edit.id === t.id;
                return (
                  <g key={t.id} onContextMenu={(e) => edgeMenu(e, t)}>
                    {editable && (
                      <path d={geo.d} fill="none" stroke="transparent" strokeWidth={14} pointerEvents="stroke" style={{ cursor: tool === 'erase' ? 'crosshair' : 'pointer' }} onPointerDown={(e) => downEdge(e, t, false)} />
                    )}
                    <path d={geo.d} fill="none" strokeWidth={tone.sw} strokeLinecap="round" className={`${tone.stroke} pointer-events-none transition-[stroke] duration-300`} />
                    <polygon points={arrowHead(geo.tip, geo.dir)} className={`${tone.fill} pointer-events-none transition-[fill] duration-300`} />
                    {!isEditing && shown.length > 0 && (
                      <g style={editable ? { cursor: tool === 'erase' ? 'crosshair' : 'text' } : undefined} onPointerDown={(e) => downEdge(e, t, true)}>
                        {editable && <rect x={box.left - 3} y={box.top - 1} width={box.w + 6} height={box.h + 2} fill="transparent" />}
                        <text x={box.x} textAnchor={box.anchor} fontSize="12" fontFamily={FONT}
                          className={`${tone.text} stroke-surface transition-[fill] duration-300`}
                          style={{ paintOrder: 'stroke', strokeWidth: 4, strokeLinejoin: 'round' }}>
                          {shown.map((ln, i) => <tspan key={i} x={box.x} y={box.top + (i + 1) * LINE - 3.5}>{ln}</tspan>)}
                        </text>
                      </g>
                    )}
                  </g>
                );
              })}

              {startArrow && (
                <g className="pointer-events-none">
                  <path d={startArrow.d} className="stroke-ink-soft" strokeWidth="1.6" fill="none" />
                  <polygon points={startArrow.head} className="fill-ink-soft" />
                </g>
              )}

              {preview && (
                <g className="pointer-events-none">
                  <path d={preview.d} fill="none" className="stroke-primary" strokeWidth="2" strokeDasharray="5 4" />
                  <polygon points={arrowHead(preview.tip, preview.dir)} className="fill-primary" />
                </g>
              )}

              {/* states */}
              {states.map((s) => {
                const p = P(s);
                const r = radius(s);
                const look = stateLook(s);
                const ringOn = drawing && !drag && tool === 'select' && (hover === s.id || selState?.id === s.id);
                const isTarget = drag?.type === 'link' && drag.target === s.id;
                const long = Array.from(s.name).length > 9;
                const isEditing = edit?.type === 'state' && edit.id === s.id;
                const bodyCursor = !editable ? 'default' : tool === 'link' || tool === 'erase' ? 'crosshair' : drag?.type === 'move' ? 'grabbing' : 'grab';
                return (
                  <g key={s.id} onPointerEnter={() => setHover(s.id)} onPointerLeave={() => setHover((h) => (h === s.id ? null : h))} onContextMenu={(e) => stateMenu(e, s)}>
                    {editable && (
                      <circle cx={p.x} cy={p.y} r={r + 6} fill="none" stroke="transparent" strokeWidth={12} pointerEvents="stroke"
                        style={{ cursor: 'crosshair' }} onPointerDown={(e) => downState(e, s, 'ring')} />
                    )}
                    {(ringOn || isTarget) && (
                      <circle cx={p.x} cy={p.y} r={r + 6} fill="none" className="pointer-events-none stroke-primary" strokeOpacity={isTarget ? 0.9 : 0.55} strokeWidth={isTarget ? 2.4 : 1.4} strokeDasharray={isTarget ? undefined : '3 3'} />
                    )}
                    <circle cx={p.x} cy={p.y} r={r} className={`${look.cls} transition-[fill,stroke] duration-300`} style={{ ...look.style, cursor: bodyCursor }}
                      strokeWidth={look.sw} strokeDasharray={look.dash} onPointerDown={(e) => downState(e, s, 'body')} />
                    {s.accept && (
                      <circle cx={p.x} cy={p.y} r={r - 4} fill="none" className={`pointer-events-none ${look.cls.split(' ').filter((c) => c.startsWith('stroke')).join(' ')}`}
                        style={look.style ? { stroke: look.style.stroke } : undefined} strokeWidth={Math.max(1.4, look.sw - 0.6)} />
                    )}
                    {!isEditing && (
                      <text x={p.x} y={p.y + 4} textAnchor="middle" fontSize={long ? 10 : 12} fontWeight="600" fontFamily={FONT} className="pointer-events-none fill-ink">{s.name}</text>
                    )}
                  </g>
                );
              })}
            </svg>

            {/* A new diagram is a clean slate; the worked example is one click away */}
            {drawing && !states.length && (
              <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center gap-2 px-6 text-center">
                <p className="text-xs text-ink-muted">Double-click anywhere to add your first state, or pick a tool above</p>
                <button type="button" onClick={loadExample}
                  className="pointer-events-auto flex items-center gap-1.5 rounded-md border border-divider bg-surface px-2.5 py-1 text-[11px] font-medium text-ink-soft transition-colors hover:border-primary/50 hover:text-primary">
                  <BookOpen size={12} aria-hidden="true" /> Open the example: {EXAMPLE_NAME[kind]}
                </button>
              </div>
            )}

            {edit && editAt && editable && (
              <div className="absolute z-10 -translate-x-1/2 -translate-y-1/2" style={pct(editAt)}>
                {edit.type === 'state' ? (
                  <input
                    autoFocus
                    value={edit.value}
                    onChange={(e) => setEdit({ ...edit, value: e.target.value })}
                    onFocus={(e) => e.target.select()}
                    onKeyDown={(e) => {
                      e.stopPropagation();
                      if (e.key === 'Enter' || e.key === 'Tab') { e.preventDefault(); finishStateEdit(true); } else if (e.key === 'Escape') { e.preventDefault(); finishStateEdit(false); }
                    }}
                    onBlur={() => finishStateEdit(true)}
                    placeholder="name"
                    aria-label="State name"
                    className="rounded-md border border-primary bg-paper px-1.5 py-0.5 text-center font-mono text-xs text-ink shadow-lg outline-none"
                    style={{ width: Math.max(56, Array.from(edit.value).length * 7.6 + 24) }}
                  />
                ) : edit.rows ? (
                  <LabelEditor key={edit.id} kind={kind} notation={notation} initial={edit.rows} focusLast={edit.focusLast}
                    onDone={(rows) => finishEdgeEdit(rows ? rowsToLabel(kind, rows, notation) : null)} />
                ) : (
                  <input
                    autoFocus
                    value={edit.text}
                    onChange={(e) => setEdit({ ...edit, text: e.target.value })}
                    onKeyDown={(e) => {
                      e.stopPropagation();
                      if (e.key === 'Enter') { e.preventDefault(); finishEdgeEdit(formatLabel(kind, editLive.current.text, notation)); } else if (e.key === 'Escape') { e.preventDefault(); finishEdgeEdit(null); }
                    }}
                    onBlur={() => editLive.current && finishEdgeEdit(formatLabel(kind, editLive.current.text, notation))}
                    aria-label="Label for this move (it can't be split into boxes until it's fixed)"
                    className="rounded-md border border-danger bg-paper px-1.5 py-0.5 text-center font-mono text-xs text-ink shadow-lg outline-none"
                    style={{ width: Math.max(120, Array.from(edit.text).length * 7.6 + 24) }}
                  />
                )}
              </div>
            )}
          </div>
        </div>
      )}

      <RunStrip kind={kind} run={run} nameOf={(id) => g.byId[id]?.name || ''} />

      {/* what you can do with what's selected — one quiet line */}
      {drawing && view === 'diagram' && (
        <div className="flex min-h-[30px] w-full max-w-[760px] flex-wrap items-center justify-center gap-1.5 text-[11px]">
          {selState && tool !== 'erase' ? (
            <>
              <span className="mr-1 font-mono text-xs font-semibold text-ink">{selState.name}</span>
              <Chip active={start === selState.id} onClick={() => toggleStart(selState.id)} icon={LogIn} title="The machine starts here">Start</Chip>
              <Chip active={!!selState.accept} onClick={() => toggleFlag(selState.id, 'accept')} icon={CircleDot} title={kind === 'tm' ? 'Halt and accept here' : 'Accept if the input ends here'}>{kind === 'tm' ? 'Accept' : 'Accepting'}</Chip>
              {kind === 'tm' && <Chip active={!!selState.reject} onClick={() => toggleFlag(selState.id, 'reject')} icon={CircleX} title="Halt and reject here">Reject</Chip>}
              <Chip onClick={() => openStateEdit(selState)} icon={Pencil}>Rename</Chip>
              <Chip onClick={() => removeState(selState.id)} icon={Trash2} tone="danger">Delete</Chip>
            </>
          ) : selEdge && !edit && tool !== 'erase' ? (
            <>
              <span className="mr-1 font-mono text-xs text-ink">{byId[selEdge.from]?.name} → {byId[selEdge.to]?.name}</span>
              <Chip onClick={() => openEdgeEdit(selEdge)} icon={Pencil}>Edit label</Chip>
              {selEdge.bend != null && selEdge.from !== selEdge.to && <Chip onClick={() => straighten(selEdge.id)} icon={Minus}>Straighten</Chip>}
              <Chip onClick={() => removeEdge(selEdge.id)} icon={Trash2} tone="danger">Delete</Chip>
            </>
          ) : edit?.type === 'edge' ? (
            <span className="text-center text-ink-muted">
              {kind === 'pda' ? `read, pop ${notation === 'arrow' ? '→' : '/'} push · empty box = ε · ; or Shift+Enter adds a move`
                : kind === 'tm' ? `read ${notation === 'arrow' ? '→' : '/'} write, move · empty write keeps the symbol · ; or Shift+Enter adds a move`
                  : kind === 'nfa' ? 'one symbol per box · comma adds a box · ε for an empty move' : 'one symbol per box · comma adds a box'}
              {' · ← → move between boxes'}
            </span>
          ) : (
            <span className="text-center text-ink-muted">{TOOL_HINT[tool]}</span>
          )}
        </div>
      )}

      {!recording && checked && states.length > 0 && (
        <StatusLine g={g} kind={kind} issues={checked.issues} open={issuesOpen} setOpen={setIssuesOpen} onPick={pickIssue} />
      )}
      {menu.element}
    </div>
  );
}
