import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import { SquareTerminal, RotateCcw, PanelBottomOpen } from 'lucide-react';
// xterm and the shell load only when a terminal block is actually on screen
const TerminalView = lazy(() => import('./terminal/TerminalView'));
const TerminalEditor = lazy(() => import('./terminal/TerminalEditor'));
import { currentNote, sendToTerminal } from '../lib/terminal/bus';
import { noteDir } from '../lib/terminal/blockFiles';
import { HOME } from '../lib/terminal/termFs';
import { useContextMenu, inTextField } from './contextMenuUtils';
import { blockMenuItems } from './editor/blockActions';
import { useDialog } from './dialogContext';

/**
 * A terminal inside a note (/terminal): the same shell as the docked panel,
 * starting in this note's folder (~/notes/<note>), optionally running a
 * command when it opens — `python3`, `node`, `docker run -it alpine sh`…
 */

const tilde = (p) => (p === HOME ? '~' : p.startsWith(`${HOME}/`) ? `~${p.slice(HOME.length)}` : p);

export default function TerminalBlock({ block, onUpdate, readOnly = false, blockActions = null, height = null }) {
  const c = block.content || {};
  const set = (patch) => onUpdate({ content: { ...c, ...patch } });
  const { confirmAsync } = useDialog();
  const menu = useContextMenu();
  const [run, setRun] = useState(0); // bump to restart
  const boxRef = useRef(null);
  const [started, setStarted] = useState(false);
  useEffect(() => {
    if (started || readOnly || !boxRef.current) return undefined;
    const io = new IntersectionObserver((entries) => { if (entries.some((e) => e.isIntersecting)) setStarted(true); });
    io.observe(boxRef.current);
    return () => io.disconnect();
  }, [started, readOnly]);
  const [editor, setEditor] = useState(null); // { path, resolve }
  const [tfs, setTfs] = useState(null);
  const [busy, setBusy] = useState(null);
  const [dir] = useState(() => noteDir(currentNote()?.title() || 'scratch'));
  const [cwd, setCwd] = useState(dir);
  const command = c.command || '';

  const openEditor = (path) => new Promise((resolve) => setEditor((cur) => { cur?.resolve?.(); return { path, resolve }; }));
  const closeEditor = () => { editor?.resolve?.(); setEditor(null); };

  const onContextMenu = (e) => {
    if (inTextField(e) || e.target.closest?.('.xterm, .monaco-editor')) return;
    menu.open(e, [
      { label: 'Restart the terminal', icon: RotateCcw, onSelect: () => setRun((r) => r + 1) },
      { label: 'Open the big terminal here', icon: PanelBottomOpen, onSelect: () => sendToTerminal({ cwd, newTab: true }) },
      ...(blockActions ? ['-', ...blockMenuItems(blockActions)] : []),
    ]);
  };

  const bodyHeight = height || 320;
  return (
    <div onContextMenu={onContextMenu} className="flex flex-col overflow-hidden rounded-xl border border-app-border bg-surface transition-colors hover:border-app-border-strong">
      <div className="flex flex-wrap items-center gap-2 border-b border-app-border bg-surface-bg px-3 py-2">
        <SquareTerminal size={14} aria-hidden="true" className="shrink-0 text-ink-soft" />
        <span className="text-xs font-semibold text-ink">Terminal</span>
        <span className="mono truncate text-[11px] text-ink-muted" title="The folder it starts in">{busy ? `running ${busy}` : tilde(cwd)}</span>
        {!readOnly && (
          <label className="ml-auto flex min-w-0 items-center gap-1.5 text-[11px] text-ink-muted">
            <span className="shrink-0">on open, run</span>
            <input
              value={command}
              onChange={(e) => set({ command: e.target.value })}
              onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); setRun((r) => r + 1); } }}
              placeholder="(nothing) — e.g. python3"
              aria-label="Command to run when the terminal opens (Enter restarts it)"
              className="mono w-44 min-w-0 rounded border border-app-border bg-surface px-1.5 py-0.5 text-[11px] text-ink"
            />
          </label>
        )}
        {!readOnly && (
          <>
            <button type="button" onClick={() => setRun((r) => r + 1)} aria-label="Restart the terminal" title="Restart" className="rounded p-1 text-ink-muted hover:bg-surface-hover hover:text-ink"><RotateCcw size={13} aria-hidden="true" /></button>
            <button type="button" onClick={() => sendToTerminal({ cwd, newTab: true })} aria-label="Open the big terminal in this folder" title="Open the big terminal here (Ctrl+`)" className="rounded p-1 text-ink-muted hover:bg-surface-hover hover:text-ink"><PanelBottomOpen size={13} aria-hidden="true" /></button>
          </>
        )}
      </div>
      <div ref={boxRef} data-resize-area className="term-scope relative bg-paper" style={{ height: bodyHeight }}>
        {readOnly ? (
          <p className="mono px-4 py-3 text-[12px] text-ink-muted">A terminal{command ? <> that runs <span className="text-ink">{command}</span></> : ''} — open this note in DEVSPAXE to use it.</p>
        ) : !started ? (
          <button type="button" onClick={() => setStarted(true)} className="mono h-full w-full px-4 text-left text-[12px] text-ink-muted">Starting the terminal…</button>
        ) : (
          <Suspense fallback={<p className="mono px-4 py-3 text-[12px] text-ink-muted">Starting the terminal…</p>}>
            <TerminalView
              key={run}
              active={!editor}
              options={{ cwd: dir, startup: command, banner: 'short' }}
              hooks={{
                openEditor,
                openFile: (p) => { openEditor(p); },
                onExit: () => setRun((r) => r + 1),
                onBusy: setBusy,
                onCwd: setCwd,
              }}
              onSession={(session) => { session.ready.then(() => setTfs(session.fs)); }}
            />
            {editor && tfs && <TerminalEditor key={editor.path} path={editor.path} tfs={tfs} onClose={closeEditor} confirmAsync={confirmAsync} />}
          </Suspense>
        )}
      </div>
      {menu.element}
    </div>
  );
}
