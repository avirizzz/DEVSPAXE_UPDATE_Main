import { useEffect, useRef } from 'react';
import { Terminal } from '@xterm/xterm';
import { FitAddon } from '@xterm/addon-fit';
import '@xterm/xterm/css/xterm.css';
import { createSession } from '../../lib/terminal/session';

// One terminal tab: xterm.js on screen, a session (lib/terminal/session.js)
// behind it. Stays mounted while hidden so its scrollback and running
// program survive switching tabs.

const THEME = {
  background: '#0d0d0d', foreground: '#e9e9e5', cursor: '#7f9cf5', cursorAccent: '#0d0d0d',
  selectionBackground: '#7f9cf54d',
  black: '#2a2a2c', red: '#f08b7f', green: '#8fd6a4', yellow: '#e6c47e', blue: '#7f9cf5', magenta: '#c9a2f0', cyan: '#7fd3e6', white: '#d4d4d0',
  brightBlack: '#6e6e72', brightRed: '#ffa69b', brightGreen: '#a7e8b9', brightYellow: '#f2d594', brightBlue: '#a3b8ff', brightMagenta: '#dcbcfb', brightCyan: '#a2e4f2', brightWhite: '#f2f2ef',
};

// options: { cwd, startup, banner } for the session (read once, when it starts)
export default function TerminalView({ active, hooks, onSession, fontSize = 13, options = {} }) {
  const boxRef = useRef(null);
  const hooksRef = useRef(hooks);
  const onSessionRef = useRef(onSession);
  const termRef = useRef(null);
  const fitRef = useRef(null);
  const sessionRef = useRef(null);
  useEffect(() => { hooksRef.current = hooks; onSessionRef.current = onSession; });

  useEffect(() => {
    const term = new Terminal({
      theme: THEME,
      fontFamily: 'ui-monospace, "SFMono-Regular", "Cascadia Code", Menlo, Consolas, monospace',
      fontSize,
      lineHeight: 1.25,
      cursorBlink: true,
      cursorStyle: 'bar',
      convertEol: true,
      scrollback: 5000,
      allowProposedApi: true,
      screenReaderMode: false,
      macOptionIsMeta: true,
    });
    const fit = new FitAddon();
    term.loadAddon(fit);
    term.open(boxRef.current);
    termRef.current = term;
    fitRef.current = fit;
    try { fit.fit(); } catch { /* not laid out yet */ }

    // copy with a selection instead of interrupting; Ctrl+Shift+C/V like Linux terminals
    term.attachCustomKeyEventHandler((e) => {
      if (e.type !== 'keydown') return true;
      const k = e.key.toLowerCase();
      if ((e.ctrlKey || e.metaKey) && k === 'c' && term.hasSelection()) { navigator.clipboard?.writeText(term.getSelection()).catch(() => {}); term.clearSelection(); return false; }
      if (e.ctrlKey && e.shiftKey && k === 'v') { navigator.clipboard?.readText().then((t) => term.paste(t)).catch(() => {}); return false; }
      if (e.ctrlKey && e.key === '`') return false; // the panel's own shortcut
      return true;
    });

    const session = createSession({
      ...options,
      term: {
        write: (s) => term.write(s),
        flushed: () => new Promise((r) => term.write('', r)),
        cursorX: () => term.buffer.active.cursorX,
        cols: () => term.cols,
        rows: () => term.rows,
        clear: () => term.write('\x1b[2J\x1b[3J\x1b[H'),
      },
      hooks: {
        openEditor: (p) => hooksRef.current.openEditor?.(p),
        openFile: (p) => hooksRef.current.openFile?.(p),
        onExit: () => hooksRef.current.onExit?.(),
        onBusy: (n) => hooksRef.current.onBusy?.(n),
        onCwd: (c) => hooksRef.current.onCwd?.(c),
        onFsChange: () => hooksRef.current.onFsChange?.(),
      },
    });
    sessionRef.current = session;
    onSessionRef.current?.(session, term);
    const sub = term.onData((d) => session.input(d));
    const subResize = term.onResize(({ cols, rows }) => session.resize(cols, rows));
    const ro = new ResizeObserver(() => { if (boxRef.current?.offsetParent) { try { fit.fit(); } catch { /* hidden */ } } });
    ro.observe(boxRef.current);
    return () => { ro.disconnect(); sub.dispose(); subResize.dispose(); session.dispose(); term.dispose(); };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!active) return;
    requestAnimationFrame(() => { try { fitRef.current?.fit(); } catch { /* hidden */ } termRef.current?.focus(); });
  }, [active]);

  useEffect(() => {
    const term = termRef.current;
    if (!term || term.options.fontSize === fontSize) return;
    term.options.fontSize = fontSize;
    try { fitRef.current?.fit(); } catch { /* hidden */ }
  }, [fontSize]);

  return (
    <div className={`absolute inset-0 px-3 pb-1 pt-2 ${active ? '' : 'invisible'}`} aria-hidden={!active} data-terminal-view>
      <div ref={boxRef} className="h-full w-full" role="region" aria-label="Terminal" />
    </div>
  );
}
