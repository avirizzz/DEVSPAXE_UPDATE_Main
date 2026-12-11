import { useEffect, useMemo, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight, ChevronsLeft, ChevronsRight, Play, Pause, CopyPlus, Trash2, Wand2, X, Eraser, Repeat, Pencil, Gauge, Shapes, TextCursorInput, RotateCcw, SkipBack } from 'lucide-react';
import { useDialog } from './dialogContext';
import { useContextMenu, inTextField } from './contextMenuUtils';
import { blockMenuItems } from './editor/blockActions';
import { DiagramContext } from './diagrams/context';
import { DIAGRAM_TEMPLATES, DIAGRAM_GROUPS, cloneData } from './diagrams/templates';
import { REGISTRY } from './diagrams/registry';

/**
 * Diagram block shell: type picker, simulation, per-step captions and the
 * step timeline. The renderers themselves live in ./diagrams.
 *
 * Content: { diagramType, title, snapshots: [data, …] }. Each snapshot is a
 * full data object for the diagram type; a simulation replaces the list.
 *
 * Which step is showing is local view state. It used to be saved into the
 * block on every step of playback — a database write (and a broadcast to
 * collaborators) every 600 ms, and playback couldn't advance at all on
 * read-only and public views.
 */

const SPEEDS = [0.5, 1, 2, 4, 8];
const BASE_DELAY = 800;

function normalizeSnapshots(content, type) {
  if (Array.isArray(content?.snapshots) && content.snapshots.length) return content.snapshots;
  if (content?.data) return [content.data];
  return [cloneData(DIAGRAM_TEMPLATES[type]?.defaultData)];
}

const noop = () => {};
const GHOST_CONTEXT = { readOnly: true };
const resolve = (v, data) => (typeof v === 'function' ? v(data) : v);

export default function DiagramBlock({ block, onUpdate, readOnly = false, blockActions = null, height = null }) {
  const { confirmAsync } = useDialog();
  const content = useMemo(() => block.content || {}, [block.content]);
  // Blocks from before diagramType existed defaulted to a stack.
  const type = DIAGRAM_TEMPLATES[content.diagramType] ? content.diagramType : content.diagramType ? 'array' : 'stack';
  const entry = REGISTRY[type];
  const template = DIAGRAM_TEMPLATES[type];
  const snapshots = useMemo(() => normalizeSnapshots(content, type), [content, type]);

  const [idx, setIdx] = useState(() => content.currentSnapshot ?? 0);
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState(1);
  const [loop, setLoop] = useState(false);
  // Height of the tallest step. Every step is rendered once, invisibly, in a
  // single grid cell, so the grid is exactly as tall as the tallest step;
  // the stage is held at that height so nothing below it jumps as a stack
  // grows or a heap gains a level.
  const [stageH, setStageH] = useState(0);
  const ghostRef = useRef(null);
  const [simOpen, setSimOpen] = useState(false);
  const [simParams, setSimParams] = useState({});
  const [simError, setSimError] = useState('');
  const titleRef = useRef(null);
  const menu = useContextMenu();

  const current = Math.min(Math.max(idx, 0), snapshots.length - 1);
  const data = snapshots[current] || {};
  const atEnd = current >= snapshots.length - 1;
  const multi = snapshots.length > 1;
  // Steps produced by Simulate are a recording, not something to edit by
  // hand: they render view-only, and `base` keeps the diagram they came from.
  const generated = multi && !!content.base;
  const viewOnly = readOnly || generated;

  // Read-only views still get to simulate and step locally: the editor's
  // block store applies the update in memory and never saves it.
  const write = (patch) => {
    const next = { ...content, diagramType: type, ...patch };
    delete next.data;
    delete next.currentSnapshot;
    // Some types follow their own data (an automaton's steps all being DFAs
    // files the block as a DFA) — but not mid-recording, where `base` still
    // holds the diagram the steps came from.
    const follow = !next.base && REGISTRY[next.diagramType]?.typeFor?.(next.snapshots || []);
    if (follow && DIAGRAM_TEMPLATES[follow]) next.diagramType = follow;
    onUpdate({ content: next });
  };
  const updateData = (patch) => {
    if (viewOnly) return;
    setPlaying(false);
    const next = [...snapshots];
    next[current] = { ...data, ...patch };
    write({ snapshots: next });
  };

  useEffect(() => {
    if (!playing) return undefined;
    if (atEnd) {
      // Linger on the last step before looping so the result can be read.
      const t = setTimeout(() => (loop ? setIdx(0) : setPlaying(false)), loop ? 1400 / speed : 0);
      return () => clearTimeout(t);
    }
    const t = setTimeout(() => setIdx(current + 1), BASE_DELAY / speed);
    return () => clearTimeout(t);
  }, [playing, current, atEnd, speed, loop]);

  useEffect(() => {
    const el = ghostRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return undefined;
    const ro = new ResizeObserver(() => setStageH(el.offsetHeight));
    ro.observe(el);
    return () => ro.disconnect();
  }, [multi, snapshots, type]);

  const go = (i) => { setPlaying(false); setIdx(Math.min(Math.max(i, 0), snapshots.length - 1)); };
  const togglePlay = () => {
    if (playing) { setPlaying(false); return; }
    if (atEnd) setIdx(0);
    setPlaying(true);
  };

  const changeType = async (nextType) => {
    if (nextType === type) return;
    // Types that can take the current drawing over (DFA ⇄ NFA ⇄ PDA ⇄ TM) keep it.
    const adopted = REGISTRY[nextType]?.adopt?.(type, content.base || data, nextType);
    if (adopted) {
      const lossy = adopted.lossy ? 'The stack or tape part of each label is dropped. ' : '';
      const steps = snapshots.length > 1 && !content.base ? `Only step ${current + 1} is kept. ` : '';
      if ((lossy || steps) && !(await confirmAsync(`Switch to ${DIAGRAM_TEMPLATES[nextType].label}?`, `${lossy}${steps}The states and arrows stay where they are.`))) return;
      setPlaying(false);
      setIdx(0);
      setSimOpen(false);
      write({ diagramType: nextType, snapshots: [adopted.data], base: undefined });
      return;
    }
    const edited = snapshots.length > 1 || JSON.stringify(data) !== JSON.stringify(template.defaultData);
    if (edited && !(await confirmAsync('Change diagram type?', `This replaces the current ${template.label.toLowerCase()} and all its steps with a new ${DIAGRAM_TEMPLATES[nextType].label.toLowerCase()}.`))) return;
    setPlaying(false);
    setIdx(0);
    setSimOpen(false);
    write({ diagramType: nextType, snapshots: [cloneData(DIAGRAM_TEMPLATES[nextType].defaultData)], base: undefined });
  };

  const addStep = () => {
    const next = [...snapshots];
    next.splice(current + 1, 0, cloneData(data));
    write({ snapshots: next });
    // not go(): that clamps against the *old* step count and would stay put
    setPlaying(false);
    setIdx(current + 1);
  };
  const deleteStep = () => {
    if (snapshots.length <= 1) return;
    write({ snapshots: snapshots.filter((_, i) => i !== current) });
    go(Math.max(0, current - 1));
  };
  const keepOnlyThisStep = async () => {
    if (snapshots.length <= 1) return;
    if (!(await confirmAsync('Clear the other steps?', `Keeps step ${current + 1} and removes the other ${snapshots.length - 1}.`))) return;
    write({ snapshots: [cloneData(data)], base: undefined });
    go(0);
  };
  // Back to the diagram the simulation was run on.
  const backToOriginal = () => {
    if (!content.base) return;
    write({ snapshots: [cloneData(content.base)], base: undefined });
    go(0);
  };
  // Keep the recorded steps but make them hand-editable.
  const editSteps = () => write({ base: undefined });

  // Simulations always start from the original diagram, even when the
  // block is currently showing a previous simulation's steps.
  const sourceData = content.base || data;
  const openSimulate = () => {
    if (!entry.simulate) return;
    const params = {};
    entry.simulate.fields.forEach((f) => { params[f.key] = resolve(f.default, sourceData) ?? ''; });
    setSimParams(params);
    setSimError('');
    setSimOpen((o) => !o);
  };
  const runSimulation = () => {
    try {
      const steps = entry.simulate.run(sourceData, simParams);
      if (!steps?.length) throw new Error('The simulation produced no steps.');
      write({ snapshots: steps, base: sourceData });
      setSimOpen(false);
      setIdx(0);
      // Long recordings default to a brisker pace.
      setSpeed(steps.length > 30 ? 4 : steps.length > 14 ? 2 : 1);
      setPlaying(true);
    } catch (err) {
      setSimError(err.message || 'Simulation failed.');
    }
  };

  // Back to the type's sample data (one step), after asking.
  const resetToSample = async () => {
    if (!(await confirmAsync('Reset to the sample?', `Replaces this ${template.label.toLowerCase()}${multi ? ` and its ${snapshots.length} steps` : ''} with the starting example.`))) return;
    setPlaying(false);
    setIdx(0);
    setSimOpen(false);
    write({ snapshots: [cloneData(template.defaultData)], base: undefined });
  };

  // Right-click anywhere on the block (the freestyle canvas has its own menu).
  const onContextMenu = (e) => {
    if (inTextField(e)) return;
    // The same entries every time for a given diagram type — ones that don't
    // apply right now (one step, nothing simulated yet) are greyed out.
    const single = !multi;
    const canEditSteps = steppable && !viewOnly;
    menu.open(e, [
      steppable && { label: playing ? 'Pause' : 'Play steps', icon: playing ? Pause : Play, shortcut: 'Space', disabled: single, onSelect: togglePlay },
      steppable && { label: 'Next step', icon: ChevronRight, shortcut: '→', onSelect: () => go(current + 1), disabled: single || atEnd },
      steppable && { label: 'Previous step', icon: ChevronLeft, shortcut: '←', onSelect: () => go(current - 1), disabled: single || current === 0 },
      steppable && { label: 'First step', icon: SkipBack, shortcut: 'Home', onSelect: () => go(0), disabled: single || current === 0 },
      steppable && { label: 'Speed', icon: Gauge, disabled: single, submenu: SPEEDS.map((sp) => ({ label: `${sp}×`, checked: speed === sp, onSelect: () => setSpeed(sp) })) },
      steppable && { label: 'Loop', checked: loop, disabled: single, onSelect: () => setLoop((l) => !l) },
      '-',
      entry.simulate && { label: `${entry.simulate.label || 'Simulate'}…`, icon: Wand2, onSelect: () => { if (!simOpen) openSimulate(); } },
      entry.simulate && !readOnly && { label: 'Edit original (after a simulation)', icon: Pencil, disabled: !generated, onSelect: backToOriginal },
      entry.simulate && !readOnly && { label: 'Edit simulated steps by hand', disabled: !generated, onSelect: editSteps },
      '-',
      steppable && !readOnly && { label: 'Add step', icon: CopyPlus, disabled: !canEditSteps, onSelect: addStep },
      steppable && !readOnly && { label: 'Delete this step', icon: Trash2, disabled: !canEditSteps || single, onSelect: deleteStep },
      steppable && !readOnly && { label: 'Keep only this step', icon: Eraser, disabled: !canEditSteps || single, onSelect: keepOnlyThisStep },
      '-',
      !readOnly && { label: 'Rename diagram', icon: TextCursorInput, onSelect: () => titleRef.current?.focus() },
      !readOnly && {
        label: 'Change type', icon: Shapes,
        submenu: DIAGRAM_GROUPS.flatMap((g) => [
          { heading: g.name },
          ...g.types.map((t) => ({ label: DIAGRAM_TEMPLATES[t].label, checked: t === type, onSelect: () => changeType(t) })),
        ]),
      },
      // (state diagrams start empty and offer their example on the canvas instead)
      !readOnly && type !== 'freestyle' && !REGISTRY[type]?.adopt && { label: 'Reset to the sample', icon: RotateCcw, onSelect: resetToSample },
      ...blockMenuItems(blockActions),
    ]);
  };

  const onKeyDown = (e) => {
    if (e.target !== e.currentTarget) return; // typing inside a cell, not navigating
    if (e.key === 'ArrowRight') { e.preventDefault(); go(current + 1); }
    else if (e.key === 'ArrowLeft') { e.preventDefault(); go(current - 1); }
    else if (e.key === 'Home') { e.preventDefault(); go(0); }
    else if (e.key === 'End') { e.preventDefault(); go(snapshots.length - 1); }
    else if (e.key === ' ') { e.preventDefault(); togglePlay(); }
  };

  // The freestyle canvas sizes itself to the block: it needs the block's set
  // height (if any) and a way to grow it ("Add space below").
  const stageContext = useMemo(() => ({
    readOnly: viewOnly,
    blockHeight: height,
    setBlockHeight: blockActions ? (h) => blockActions.setSize({ height: h }) : null,
  }), [viewOnly, height, blockActions]);

  const caption = data.caption ?? (data.title && data.title !== template.label ? data.title : '');
  const Renderer = entry.Component;
  const ghosts = useMemo(
    () => (multi ? snapshots.map((snap, i) => <div key={i} style={{ gridArea: '1 / 1' }}><entry.Component data={snap} updateData={noop} /></div>) : null),
    [multi, snapshots, entry],
  );
  // A drawing has no steps, and a one-step diagram shouldn't wear a player:
  // the caption row and full timeline only appear once there's more than one step.
  const steppable = type !== 'freestyle';

  return (
    <div
      tabIndex={0}
      onKeyDown={onKeyDown}
      onContextMenu={onContextMenu}
      role="group"
      aria-label={`${content.title || template.label} diagram, step ${current + 1} of ${snapshots.length}. Arrow keys step, space plays.`}
      className="flex flex-col overflow-hidden rounded-xl border border-divider bg-surface outline-none focus-visible:ring-2 focus-visible:ring-primary/50"
    >
      {/* Header */}
      <div className="flex flex-wrap items-center gap-2 border-b border-divider bg-surface-sunk/60 px-3 py-2">
        {readOnly ? (
          <span className="rounded-md border border-primary/30 bg-primary/10 px-2 py-1 text-xs font-semibold text-primary">{template.label}</span>
        ) : (
          <select
            aria-label="Diagram type"
            value={type}
            onChange={(e) => changeType(e.target.value)}
            className="rounded-md border border-primary/30 bg-primary/10 px-2 py-1 text-xs font-semibold text-primary outline-none focus:ring-2 focus:ring-primary/40"
          >
            {DIAGRAM_GROUPS.map((g) => (
              <optgroup key={g.name} label={g.name}>
                {g.types.map((t) => <option key={t} value={t}>{DIAGRAM_TEMPLATES[t].label}</option>)}
              </optgroup>
            ))}
          </select>
        )}
        {readOnly ? (
          content.title ? <span className="text-xs text-ink-soft">{content.title}</span> : null
        ) : (
          <input
            ref={titleRef}
            aria-label="Diagram name"
            placeholder="Name this diagram…"
            value={content.title || ''}
            onChange={(e) => write({ title: e.target.value })}
            className="min-w-0 flex-1 bg-transparent text-xs text-ink-soft outline-none placeholder:text-ink-muted focus:text-ink"
          />
        )}
        <span className="ml-auto hidden text-[11px] text-ink-muted sm:inline">{template.description}</span>
        {entry.simulate && (
          <button
            type="button"
            onClick={openSimulate}
            aria-expanded={simOpen}
            className={`flex items-center gap-1.5 rounded-md border px-2.5 py-1 text-[11px] font-semibold transition-colors ${simOpen ? 'border-primary bg-primary text-accent-ink' : 'border-primary/40 text-primary hover:bg-primary/10'}`}
          >
            <Wand2 size={12} aria-hidden="true" /> {entry.simulate.label || 'Simulate'}
          </button>
        )}
      </div>

      {/* Simulation panel */}
      {simOpen && entry.simulate && (
        <form
          onSubmit={(e) => { e.preventDefault(); runSimulation(); }}
          className="flex flex-wrap items-end gap-3 border-b border-divider bg-primary/5 px-3 py-2.5"
        >
          {entry.simulate.fields.filter((f) => !f.showIf || f.showIf(simParams)).map((f) => (
            <label key={f.key} className="flex flex-col gap-1 text-[11px] text-ink-muted">
              {f.label}
              {f.type === 'select' ? (
                <select
                  value={simParams[f.key] ?? ''}
                  onChange={(e) => setSimParams((p) => ({ ...p, [f.key]: e.target.value }))}
                  className="rounded-md border border-divider-strong bg-paper px-2 py-1 text-xs text-ink outline-none focus:border-primary"
                >
                  {resolve(f.options, sourceData).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
                </select>
              ) : (
                <input
                  type="text"
                  inputMode={f.type === 'number' ? 'decimal' : undefined}
                  value={simParams[f.key] ?? ''}
                  onChange={(e) => setSimParams((p) => ({ ...p, [f.key]: e.target.value }))}
                  className={`rounded-md border border-divider-strong bg-paper px-2 py-1 font-mono text-xs text-ink outline-none focus:border-primary ${f.type === 'number' ? 'w-20' : 'w-56'}`}
                />
              )}
            </label>
          ))}
          <button type="submit" className="flex items-center gap-1.5 rounded-md bg-primary px-3 py-1.5 text-xs font-semibold text-accent-ink hover:bg-primary/85">
            <Play size={12} aria-hidden="true" /> Run on current data
          </button>
          <button type="button" onClick={() => setSimOpen(false)} aria-label="Close simulation" className="rounded p-1 text-ink-muted hover:text-ink"><X size={14} /></button>
          {simError && <p role="alert" className="w-full text-[11px] text-danger">{simError}</p>}
          {!simError && !readOnly && snapshots.length > 1 && !generated && (
            <p className="w-full text-[11px] text-ink-muted">Running replaces your {snapshots.length} hand-made steps with the simulation's steps.</p>
          )}
        </form>
      )}

      {/* Simulation banner */}
      {generated && !readOnly && (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-divider bg-primary/5 px-3 py-1.5 text-[11px] text-ink-soft">
          <span className="flex items-center gap-1.5 font-medium text-primary"><Wand2 size={12} aria-hidden="true" /> Simulation — {snapshots.length} steps</span>
          <span className="ml-auto flex items-center gap-1">
            <button type="button" onClick={backToOriginal} className="flex items-center gap-1 rounded-md px-2 py-1 font-medium text-ink-soft hover:bg-surface hover:text-primary">
              <Pencil size={11} aria-hidden="true" /> Edit original
            </button>
            <button type="button" onClick={editSteps} className="rounded-md px-2 py-1 font-medium text-ink-muted hover:bg-surface hover:text-ink">Edit these steps</button>
          </span>
        </div>
      )}

      {/* Diagram. The stage keeps the tallest height seen while stepping so
          nothing below it jumps between steps. */}
      <DiagramContext.Provider value={stageContext}>
        {/* A resized block keeps its stage at that height and scrolls inside it. */}
        <div data-resize-area className={`flex w-full min-w-0 justify-center overflow-x-auto px-4 py-5 ${height ? 'overflow-y-auto' : 'min-h-[180px]'}`} style={height ? { height } : undefined}>
          <div className="relative flex w-full min-w-0 justify-center" style={multi && stageH ? { minHeight: stageH } : undefined}>
            <Renderer data={data} updateData={updateData} />
            {ghosts && (
              <div aria-hidden="true" inert className="pointer-events-none invisible absolute inset-x-0 top-0 h-0 overflow-hidden">
                <DiagramContext.Provider value={GHOST_CONTEXT}>
                  <div ref={ghostRef} className="grid justify-items-center">{ghosts}</div>
                </DiagramContext.Provider>
              </div>
            )}
          </div>
        </div>
      </DiagramContext.Provider>

      {/* Step caption — the "why" of each step, so it gets real room and a
          fixed height (two lines) instead of jumping with its length. */}
      {steppable && (multi || caption) && (
        <div className="flex min-h-[3.5rem] items-center justify-center border-t border-divider px-5 py-2.5">
          {viewOnly ? (
            <p className="text-center text-sm leading-snug text-ink" aria-live="polite">{caption || '\u00a0'}</p>
          ) : (
            <input
              aria-label={`Note for step ${current + 1}`}
              value={caption}
              onChange={(e) => updateData({ caption: e.target.value })}
              placeholder="What happens in this step?"
              className="w-full bg-transparent text-center text-sm text-ink outline-none placeholder:text-ink-muted"
              aria-live="polite"
            />
          )}
        </div>
      )}

      {/* One step: just a quiet way to start making it step-by-step */}
      {steppable && !multi && !readOnly && (
        <div className="flex justify-end border-t border-divider px-3 py-1.5">
          <button type="button" onClick={addStep} title="Duplicate this as step 2 to build a step-by-step walkthrough" aria-label="Add step"
            className="flex items-center gap-1 rounded-md px-2 py-1 text-[11px] font-medium text-ink-muted transition-colors hover:bg-surface-sunk hover:text-primary">
            <CopyPlus size={12} aria-hidden="true" /> Add step
          </button>
        </div>
      )}

      {/* Timeline */}
      {steppable && multi && (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2 border-t border-divider bg-surface-sunk/60 px-3 py-2">
          <div className="flex items-center gap-0.5">
            <button type="button" onClick={() => go(0)} disabled={current === 0} aria-label="First step" title="First (Home)"
              className="rounded-md p-1.5 text-ink-soft hover:bg-surface hover:text-ink disabled:opacity-30"><ChevronsLeft size={14} /></button>
            <button type="button" onClick={() => go(current - 1)} disabled={current === 0} aria-label="Previous step" title="Previous (←)"
              className="rounded-md p-1.5 text-ink-soft hover:bg-surface hover:text-ink disabled:opacity-30"><ChevronLeft size={14} /></button>
            <button type="button" onClick={togglePlay} aria-label={playing ? 'Pause' : 'Play steps'} title={playing ? 'Pause (space)' : atEnd ? 'Replay (space)' : 'Play (space)'}
              className="mx-0.5 rounded-md bg-primary p-1.5 text-accent-ink hover:bg-primary/85">
              {playing ? <Pause size={14} /> : <Play size={14} />}
            </button>
            <button type="button" onClick={() => go(current + 1)} disabled={atEnd} aria-label="Next step" title="Next (→)"
              className="rounded-md p-1.5 text-ink-soft hover:bg-surface hover:text-ink disabled:opacity-30"><ChevronRight size={14} /></button>
            <button type="button" onClick={() => go(snapshots.length - 1)} disabled={atEnd} aria-label="Last step" title="Last (End)"
              className="rounded-md p-1.5 text-ink-soft hover:bg-surface hover:text-ink disabled:opacity-30"><ChevronsRight size={14} /></button>
          </div>

          <span className="min-w-[74px] text-center font-mono text-[11px] text-ink-soft" aria-live="off">{current + 1} / {snapshots.length}</span>

          <input
            type="range"
            aria-label="Step"
            min={0}
            max={Math.max(0, snapshots.length - 1)}
            value={current}
            onChange={(e) => go(Number(e.target.value))}
            className="min-w-[80px] flex-1 accent-[var(--accent)]"
          />

          <button type="button" onClick={() => setLoop((l) => !l)} aria-pressed={loop} aria-label="Loop playback" title="Loop"
            className={`rounded-md p-1.5 ${loop ? 'bg-primary/15 text-primary' : 'text-ink-muted hover:text-ink'}`}><Repeat size={13} /></button>
          <label className="flex items-center gap-1 text-[11px] text-ink-muted">
            <span className="sr-only sm:not-sr-only">speed</span>
            <select value={speed} onChange={(e) => setSpeed(Number(e.target.value))} className="rounded border border-divider bg-surface px-1 py-0.5 text-[11px] text-ink outline-none">
              {SPEEDS.map((sp) => <option key={sp} value={sp}>{sp}×</option>)}
            </select>
          </label>

          {!readOnly && !generated && (
            <div className="flex items-center gap-1">
              <button type="button" onClick={addStep} title="Duplicate this step as the next step" aria-label="Add step"
                className="flex items-center gap-1 rounded-md border border-divider px-2 py-1 text-[11px] font-medium text-ink-soft hover:border-divider-strong hover:text-primary">
                <CopyPlus size={12} aria-hidden="true" /> Add step
              </button>
              <button type="button" onClick={deleteStep} title="Delete this step" aria-label="Delete step"
                className="rounded-md border border-divider p-1 text-ink-soft hover:border-divider-strong hover:text-danger"><Trash2 size={13} /></button>
              <button type="button" onClick={keepOnlyThisStep} title="Keep only this step" aria-label="Keep only this step"
                className="rounded-md border border-divider p-1 text-ink-soft hover:border-divider-strong hover:text-danger"><Eraser size={13} /></button>
            </div>
          )}
        </div>
      )}
      {menu.element}
    </div>
  );
}
