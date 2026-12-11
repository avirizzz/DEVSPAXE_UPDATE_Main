import { useCallback, useEffect, useRef, useState } from 'react';
import { Plus, X, PanelLeft, Maximize2, Minimize2, ChevronDown, Eraser, AArrowDown, AArrowUp } from 'lucide-react';
import TerminalView from './TerminalView';
import TerminalEditor from './TerminalEditor';
import TerminalFiles from './TerminalFiles';
import { useTerminalState, setTerminal, takeRequests, linkFile, currentNote } from '../../lib/terminal/bus';
import { getTermFs, HOME } from '../../lib/terminal/termFs';
import { useDialog } from '../dialogContext';

// The terminal dock at the bottom of the app (Ctrl+`): tabs like VS Code's
// panel, a Files side like WebVM's and Killercoda's, an editor for nano/vim,
// and a drag handle to size it. It's printed "at night" in both themes —
// the same black as the rail.

const PREFS = 'devspaxe_terminal_ui';
const readPrefs = () => { try { return { files: true, font: 13, ...JSON.parse(localStorage.getItem(PREFS) || '{}') }; } catch { return { files: true, font: 13 }; } };
const q = (s) => (/^[\w./~-]+$/.test(s) ? s : `'${s.replace(/'/g, "'\\''")}'`);
const tilde = (p) => (p === HOME ? '~' : p?.startsWith(`${HOME}/`) ? `~${p.slice(HOME.length)}` : p || '~');
let tabSeq = 1;

export default function TerminalPanel() {
  const t = useTerminalState();
  const { confirmAsync, promptAsync } = useDialog();
  const [tabs, setTabs] = useState(() => [{ id: tabSeq++, busy: null, cwd: HOME }]);
  const [activeId, setActiveId] = useState(tabs[0].id);
  const [prefs, setPrefs] = useState(readPrefs);
  const [editor, setEditor] = useState(null); // { path, resolve }
  const [fsTick, setFsTick] = useState(0);
  const [tfs, setTfs] = useState(null);
  const [sandbox, setSandbox] = useState('starting');
  const sessions = useRef(new Map()); // tab id → { session, term }
  const waiting = useRef(new Map()); // tab id → resolve(session)
  const dragRef = useRef(null);
  const panelRef = useRef(null);

  useEffect(() => { try { localStorage.setItem(PREFS, JSON.stringify(prefs)); } catch { /* storage blocked */ } }, [prefs]);
  useEffect(() => {
    if (!t.open) return;
    let cancelled = false;
    getTermFs().then((f) => { if (!cancelled) { setTfs(f); setSandbox(f.kind === 'sandbox' ? 'ready' : 'off'); } });
    return () => { cancelled = true; };
  }, [t.open]);

  const patchTab = useCallback((id, patch) => setTabs((ts) => ts.map((x) => (x.id === id ? { ...x, ...patch } : x))), []);
  const newTab = useCallback(() => {
    const id = tabSeq++;
    setTabs((ts) => [...ts, { id, busy: null, cwd: HOME }]);
    setActiveId(id);
    return new Promise((resolve) => waiting.current.set(id, resolve));
  }, []);
  const closeTab = useCallback((id) => {
    setTabs((ts) => {
      const left = ts.filter((x) => x.id !== id);
      if (!left.length) { const fresh = { id: tabSeq++, busy: null, cwd: HOME }; setActiveId(fresh.id); return [fresh]; }
      setActiveId((a) => (a === id ? left[Math.max(0, ts.findIndex((x) => x.id === id) - 1)].id : a));
      return left;
    });
    sessions.current.delete(id);
  }, []);

  const openEditor = useCallback((path) => new Promise((resolve) => {
    setEditor((cur) => { cur?.resolve?.(); return { path, resolve }; });
  }), []);
  const closeEditor = () => { editor?.resolve?.(); setEditor(null); setFsTick((x) => x + 1); requestAnimationFrame(() => sessions.current.get(activeId)?.term.focus()); };

  const hooksFor = (id) => ({
    openEditor,
    openFile: (p) => { openEditor(p); },
    onExit: () => closeTab(id),
    onBusy: (name) => patchTab(id, { busy: name }),
    onCwd: (cwd) => patchTab(id, { cwd }),
    onFsChange: () => setFsTick((x) => x + 1),
  });

  // work sent from the rest of the app: "open this block in the terminal"
  useEffect(() => {
    if (!t.requests.length) return;
    const reqs = takeRequests();
    (async () => {
      for (const r of reqs) {
        let entry = sessions.current.get(activeId);
        if (!entry || entry.session.busy || r.newTab) entry = { session: await newTab() };
        const { session } = entry;
        await session.ready;
        const f = session.fs;
        for (const [p, text] of Object.entries(r.files || {})) await f.fs.writeFile(f.host(p), text);
        const note = currentNote();
        for (const [p, link] of Object.entries(r.links || {})) linkFile(p, { ...link, noteId: link.noteId || note?.noteId });
        f.save();
        setFsTick((x) => x + 1);
        if (r.command || r.cwd) session.run(`${r.cwd ? `cd ${q(tilde(r.cwd))}` : ''}${r.cwd && r.command ? ' && ' : ''}${r.command || ''}`);
      }
    })();
  }, [t.requests, activeId, newTab]);

  // drag the top edge to resize
  const onDragStart = (e) => {
    e.preventDefault();
    const startY = e.clientY;
    const startH = panelRef.current?.offsetHeight || t.height;
    dragRef.current = (ev) => {
      const h = Math.max(140, Math.min(window.innerHeight - 120, startH + (startY - ev.clientY)));
      setTerminal({ height: h, maximized: false });
    };
    const up = () => { window.removeEventListener('pointermove', dragRef.current); window.removeEventListener('pointerup', up); };
    window.addEventListener('pointermove', dragRef.current);
    window.addEventListener('pointerup', up);
  };

  if (!t.open) return null;
  const active = tabs.find((x) => x.id === activeId) || tabs[0];
  const title = (tab) => tab.busy || (tab.cwd === HOME ? '~' : tab.cwd.split('/').pop());
  const tool = 'flex h-7 w-7 items-center justify-center text-ink-muted hover:bg-surface-sunk hover:text-ink';

  return (
    <section
      ref={panelRef}
      aria-label="Terminal panel"
      className="term-scope relative flex shrink-0 flex-col border-t border-divider bg-paper text-ink"
      style={t.maximized ? { height: '100%' } : { height: t.height }}
    >
      {!t.maximized && (
        <div
          role="separator" aria-orientation="horizontal" aria-label="Resize the terminal" tabIndex={0}
          aria-valuenow={Math.round(t.height)} aria-valuemin={140} aria-valuemax={Math.round(window.innerHeight - 120)}
          onPointerDown={onDragStart}
          onKeyDown={(e) => { if (e.key === 'ArrowUp' || e.key === 'ArrowDown') { e.preventDefault(); setTerminal({ height: Math.max(140, Math.min(window.innerHeight - 120, t.height + (e.key === 'ArrowUp' ? 24 : -24))) }); } }}
          className="absolute -top-1 left-0 right-0 z-20 h-2 cursor-row-resize outline-none hover:bg-accent/40 focus-visible:bg-accent/60"
        />
      )}
      <div className="flex h-9 shrink-0 items-stretch border-b border-divider">
        <span className="label flex items-center px-3">Terminal</span>
        <div role="tablist" aria-label="Terminal tabs" className="flex min-w-0 items-stretch overflow-x-auto">
          {tabs.map((tab) => (
            <div key={tab.id} className={`group flex items-center border-r border-divider ${tab.id === active.id ? 'bg-surface text-ink' : 'text-ink-muted hover:text-ink'}`}>
              <button type="button" role="tab" aria-selected={tab.id === active.id} onClick={() => setActiveId(tab.id)} title={tab.busy ? `Running ${tab.busy}` : tilde(tab.cwd)}
                className="mono flex h-full items-center gap-2 pl-3 pr-1 text-[12px]">
                <span aria-hidden="true" className={`h-1.5 w-1.5 shrink-0 ${tab.busy ? 'bg-accent' : 'border border-ink-muted'}`} />
                <span className="max-w-[10rem] truncate">{title(tab)}</span>
              </button>
              <button type="button" onClick={() => { sessions.current.get(tab.id)?.session.dispose(); closeTab(tab.id); }} aria-label={`Close terminal ${title(tab)}`}
                className="mr-1 flex h-5 w-5 items-center justify-center text-ink-muted opacity-0 hover:bg-surface-sunk hover:text-ink focus:opacity-100 group-hover:opacity-100">
                <X size={11} aria-hidden="true" />
              </button>
            </div>
          ))}
          <button type="button" onClick={newTab} aria-label="New terminal tab" title="New tab" className="flex w-9 items-center justify-center text-ink-muted hover:bg-surface-sunk hover:text-ink"><Plus size={14} aria-hidden="true" /></button>
        </div>
        <div className="ml-auto flex items-center gap-0.5 pr-1">
          <span className="label mr-2 hidden items-center gap-1.5 !text-[10px] md:flex" title={sandbox === 'off' ? (tfs?.reason || '') : 'node, npm and docker run in the browser’s Node sandbox'}>
            <span aria-hidden="true" className={`h-1.5 w-1.5 rounded-full ${sandbox === 'ready' ? 'bg-[#8fd6a4]' : sandbox === 'off' ? 'bg-danger' : 'bg-ink-muted'}`} />
            {sandbox === 'ready' ? 'sandbox ready' : sandbox === 'off' ? 'no node sandbox' : 'starting'}
          </span>
          <button type="button" onClick={() => setPrefs((p) => ({ ...p, files: !p.files }))} aria-label={prefs.files ? 'Hide files' : 'Show files'} aria-pressed={prefs.files} title="Files" className={`${tool} ${prefs.files ? '!text-ink' : ''}`}><PanelLeft size={14} aria-hidden="true" /></button>
          <button type="button" onClick={() => setPrefs((p) => ({ ...p, font: Math.max(10, p.font - 1) }))} aria-label="Smaller text" title="Smaller text" className={tool}><AArrowDown size={15} aria-hidden="true" /></button>
          <button type="button" onClick={() => setPrefs((p) => ({ ...p, font: Math.min(22, p.font + 1) }))} aria-label="Larger text" title="Larger text" className={tool}><AArrowUp size={15} aria-hidden="true" /></button>
          <button type="button" onClick={() => { sessions.current.get(active.id)?.term.clear(); sessions.current.get(active.id)?.term.focus(); }} aria-label="Clear the screen" title="Clear (Ctrl+L)" className={tool}><Eraser size={14} aria-hidden="true" /></button>
          <button type="button" onClick={() => setTerminal({ maximized: !t.maximized })} aria-label={t.maximized ? 'Restore size' : 'Maximize'} title={t.maximized ? 'Restore' : 'Maximize'} className={tool}>{t.maximized ? <Minimize2 size={13} aria-hidden="true" /> : <Maximize2 size={13} aria-hidden="true" />}</button>
          <button type="button" onClick={() => setTerminal({ open: false, maximized: false })} aria-label="Hide the terminal (Ctrl+`)" title="Hide (Ctrl+`) — it keeps running" className={tool}><ChevronDown size={15} aria-hidden="true" /></button>
        </div>
      </div>
      <div className="flex min-h-0 flex-1">
        {prefs.files && tfs && (
          <aside aria-label="Files" className="hidden w-56 shrink-0 border-r border-divider md:block">
            <TerminalFiles tfs={tfs} tick={fsTick} cwd={active.cwd} onOpen={(p) => openEditor(p)}
              onRun={(cmd) => { const s = sessions.current.get(active.id)?.session; if (s && !s.busy) s.run(cmd); else newTab().then((ns) => ns.run(cmd)); }}
              onChanged={() => setFsTick((x) => x + 1)} promptAsync={promptAsync} confirmAsync={confirmAsync} />
          </aside>
        )}
        <div className="relative min-w-0 flex-1 bg-paper">
          {tabs.map((tab) => (
            <TerminalView
              key={tab.id}
              active={tab.id === active.id && !editor}
              fontSize={prefs.font}
              hooks={hooksFor(tab.id)}
              onSession={(session, term) => {
                sessions.current.set(tab.id, { session, term });
                waiting.current.get(tab.id)?.(session);
                waiting.current.delete(tab.id);
              }}
            />
          ))}
          {editor && tfs && <TerminalEditor key={editor.path} path={editor.path} tfs={tfs} onClose={closeEditor} confirmAsync={confirmAsync} />}
        </div>
      </div>
    </section>
  );
}
