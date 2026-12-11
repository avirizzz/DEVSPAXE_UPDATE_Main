import { useState, useEffect, useRef, useCallback } from 'react';
import Editor from '@monaco-editor/react';
import { getWebContainer, webContainerUnavailableReason } from '../lib/webcontainer';
import { Terminal } from '@xterm/xterm';
import { FitAddon } from '@xterm/addon-fit';
import { Play, Square, Loader2, RefreshCw, Globe, Terminal as TerminalIcon, Code2, Maximize2, Minimize2 } from 'lucide-react';
import '@xterm/xterm/css/xterm.css';

const VANILLA_PKG = JSON.stringify(
  { name: 'devspaxe-app', version: '1.0.0', main: 'index.js', scripts: { start: 'node index.js' } },
  null, 2
);
const REACT_PKG = JSON.stringify(
  { name: 'react-app', version: '0.0.0', type: 'module', scripts: { dev: 'vite --port 3000 --host' }, dependencies: { react: '^18.2.0', 'react-dom': '^18.2.0' }, devDependencies: { '@vitejs/plugin-react': '^4.0.0', vite: '^4.4.5' } },
  null, 2
);
const EXPRESS_PKG = JSON.stringify(
  { name: 'express-api', version: '1.0.0', main: 'index.js', scripts: { start: 'node index.js' }, dependencies: { express: '^4.18.2' } },
  null, 2
);

const TEMPLATES = {
  vanilla: {
    label: 'Vanilla JS',
    color: '#f7df1e',
    files: {
      'index.js': `const http = require('http');
const fs = require('fs');
const server = http.createServer((req, res) => {
  const html = fs.readFileSync('./index.html', 'utf-8');
  res.writeHead(200, { 'Content-Type': 'text/html' });
  res.end(html);
});
server.listen(3000, () => console.log('Server running at http://localhost:3000'));`,
      'index.html': `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <title>WebContainer App</title>
  <style>
    * { margin: 0; padding: 0; box-sizing: border-box; }
    body { font-family: 'Segoe UI', sans-serif; background: #0f0f12; color: #e2e8f0; display: flex; flex-direction: column; align-items: center; justify-content: center; min-height: 100vh; gap: 1rem; }
    h1 { font-size: 2.5rem; background: linear-gradient(135deg, #d4c94a, #a3b18a); -webkit-background-clip: text; -webkit-text-fill-color: transparent; }
    p { color: #94a3b8; }
  </style>
</head>
<body>
  <h1>Hello from DEVSPAXE! 🚀</h1>
  <p>Edit the files on the left and click Run.</p>
</body>
</html>`,
      'package.json': VANILLA_PKG,
    },
  },
  react: {
    label: 'React + Vite',
    color: '#61dafb',
    files: {
      'package.json': REACT_PKG,
      'vite.config.js': `import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
export default defineConfig({ plugins: [react()] });`,
      'index.html': `<!DOCTYPE html>
<html lang="en">
  <head><meta charset="UTF-8" /><title>React App</title></head>
  <body><div id="root"></div><script type="module" src="/src/main.jsx"></script></body>
</html>`,
      'src/main.jsx': `import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App.jsx';
ReactDOM.createRoot(document.getElementById('root')).render(
  <React.StrictMode><App /></React.StrictMode>
);`,
      'src/App.jsx': `import { useState } from 'react';
export default function App() {
  const [count, setCount] = useState(0);
  return (
    <div style={{ fontFamily: 'sans-serif', background: '#0f0f12', color: '#e2e8f0', minHeight: '100vh', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: '1rem' }}>
      <h1 style={{ fontSize: '2rem', background: 'linear-gradient(135deg,#d4c94a,#a3b18a)', WebkitBackgroundClip: 'text', WebkitTextFillColor: 'transparent' }}>
        DEVSPAXE React ⚛️
      </h1>
      <p>Count: <strong>{count}</strong></p>
      <button onClick={() => setCount(c => c + 1)} style={{ padding: '0.5rem 1.5rem', background: '#d4c94a', color: '#000', border: 'none', borderRadius: '8px', cursor: 'pointer', fontWeight: 'bold' }}>
        Click me
      </button>
    </div>
  );
}`,
    },
  },
  express: {
    label: 'Express API',
    color: '#68d391',
    files: {
      'package.json': EXPRESS_PKG,
      'index.js': `const express = require('express');
const app = express();
app.use(express.json());
const todos = [{ id: 1, text: 'Learn WebContainers', done: false }];
app.get('/', (req, res) => res.send('<h1 style="font-family:sans-serif;padding:2rem">Express API 🟢</h1><p style="padding:0 2rem"><a href="/todos">/todos</a></p>'));
app.get('/todos', (req, res) => res.json(todos));
app.post('/todos', (req, res) => {
  const t = { id: todos.length + 1, text: req.body.text, done: false };
  todos.push(t);
  res.status(201).json(t);
});
app.listen(3000, () => console.log('✅ Express API at http://localhost:3000'));`,
    },
  },
};

// The preview is the user's own app served from WebContainer's origin
// (*.webcontainer-api.io / local-credentialless) — cross-origin to this app,
// so allow-same-origin only lets it keep *its own* origin (its service
// worker, localStorage) and grants nothing on ours. What the sandbox takes
// away is top-level navigation: without it, a preview could redirect the
// whole DEVSPAXE tab.
const PREVIEW_SANDBOX = 'allow-scripts allow-same-origin allow-forms allow-modals allow-popups allow-downloads';

// WebContainer enforces a single instance per browser tab — calling boot()
// a second time throws — so every Web App block on the page necessarily
// shares one filesystem and one network namespace. Two consequences this
// component has to account for, that it previously didn't:
//  1. Files were written to the FS root with no per-block separation, so
//     running block B after block A silently overwrote block A's files.
//     Each block now gets its own "project-<blockId>" directory.
//  2. Two blocks' dev servers both trying to bind the same port (most
//     templates hardcode :3000) collide. Only one block's server can
//     meaningfully run at a time in the shared container, so starting a
//     different block's server now stops whichever one was running.
function projectDirFor(blockId) {
  return `project-${blockId}`;
}

let activeRun = null; // { blockId, process, stopListening, url } | null — the one Web App block currently running, across all block instances

// The editor can unmount a block and mount a fresh copy of it moments later
// (undo/redo, cut and paste, moving it). Its server is only stopped once
// the block has stayed gone for this long, so a remount picks the running
// server back up instead of losing it.
const REMOUNT_GRACE_MS = 1500;
const pendingStops = new Map(); // blockId -> timeout
// The mounted instance for each block id — where server output, the
// preview URL and "stopped" notices go, whichever instance started the run.
const owners = new Map(); // blockId -> { write, setPreviewUrl, onStopped }

function stopActiveRun() {
  if (!activeRun) return;
  activeRun.process?.kill();
  activeRun.stopListening?.();
  owners.get(activeRun.blockId)?.onStopped();
  activeRun = null;
}

export default function WebProjectBlock({ block, onUpdate, readOnly = false, height = null }) {
  const templateKey = block.content?.template || 'vanilla';
  const savedFiles = block.content?.files || TEMPLATES[templateKey]?.files || TEMPLATES.vanilla.files;

  const [files, setFiles] = useState(savedFiles);
  const [activeFile, setActiveFile] = useState(Object.keys(savedFiles)[0]);
  // A remounted block whose server is still running picks it up as is.
  const adopted = activeRun?.blockId === block.id ? activeRun : null;
  const [status, setStatus] = useState(adopted ? 'running' : 'idle'); // idle | booting | installing | running | error
  const [previewUrl, setPreviewUrl] = useState(adopted?.url || '');
  const [showTerminal, setShowTerminal] = useState(!!adopted);
  const [serverProcess, setServerProcess] = useState(adopted?.process || null);
  const [expandedPreview, setExpandedPreview] = useState(false);

  const terminalRef = useRef(null);
  const xtermRef = useRef(null);
  const iframeRef = useRef(null);
  const serverReadyUnsubRef = useRef(null);
  const projectDir = projectDirFor(block.id);


  // Stop this block's server (and release it as the active run) if the
  // block is deleted or the note is navigated away from while it's still
  // running — otherwise it keeps running in the shared container,
  // invisibly holding the port, until some other block's Run is clicked.
  // (After a short grace period — see REMOUNT_GRACE_MS.)
  useEffect(() => {
    const id = block.id;
    const me = {
      write: (text) => xtermRef.current?.write(text),
      setPreviewUrl,
      onStopped: () => { setStatus('idle'); setPreviewUrl(''); setServerProcess(null); },
    };
    owners.set(id, me);
    clearTimeout(pendingStops.get(id));
    pendingStops.delete(id);
    const unsubOnUnmount = serverReadyUnsubRef;
    return () => {
      if (owners.get(id) === me) owners.delete(id);
      if (activeRun?.blockId === id) {
        pendingStops.set(id, setTimeout(() => {
          pendingStops.delete(id);
          if (activeRun?.blockId === id && !owners.has(id)) stopActiveRun();
        }, REMOUNT_GRACE_MS));
      } else if (unsubOnUnmount.current) {
        unsubOnUnmount.current();
      }
    };
  }, [block.id]);

  // Initialize xterm terminal when panel opens
  useEffect(() => {
    if (!showTerminal || xtermRef.current) return;
    const term = new Terminal({
      theme: { background: '#0d0d0d', foreground: '#d4d4d4', cursor: '#d4c94a', selectionBackground: '#d4c94a33' },
      fontFamily: 'Consolas, "Cascadia Code", monospace',
      fontSize: 12,
      cursorBlink: true,
      convertEol: true,
    });
    const fitAddon = new FitAddon();
    term.loadAddon(fitAddon);
    if (terminalRef.current) {
      term.open(terminalRef.current);
      fitAddon.fit();
    }
    xtermRef.current = term;
    return () => {
      term.dispose();
      xtermRef.current = null;
    };
  }, [showTerminal]);

  const writeToTerminal = useCallback((text) => {
    xtermRef.current?.write(text);
  }, []);

  const handleRun = async () => {
    if (status === 'running') {
      if (activeRun?.blockId === block.id) stopActiveRun();
      else serverProcess?.kill();
      setStatus('idle');
      setPreviewUrl('');
      return;
    }

    // Only one block's server can run at a time in the one shared
    // WebContainer — stop whichever block was running before starting
    // this one, instead of letting them collide on the same port.
    if (activeRun && activeRun.blockId !== block.id) {
      writeToTerminal('\x1b[33m⚠ Stopping another running Web App block (only one can run at a time)...\x1b[0m\r\n');
      stopActiveRun();
    }

    setShowTerminal(true);

    // WebContainers need a cross-origin isolated page (see public/coi-sw.js).
    // Say why plainly instead of failing with a SharedArrayBuffer error.
    const unavailable = webContainerUnavailableReason();
    if (unavailable) {
      setStatus('error');
      setTimeout(() => writeToTerminal(`\x1b[31m✗ Web Apps can't start on this page.\x1b[0m\r\n  ${unavailable}\r\n`), 300);
      return;
    }

    setStatus('booting');
    // Use setTimeout to let xterm mount before writing
    setTimeout(() => writeToTerminal('\x1b[33m⚡ Booting WebContainer...\x1b[0m\r\n'), 300);

    try {
      const wc = await getWebContainer();

      // Write all files under this block's own directory — writing to the
      // FS root meant a second Web App block silently overwrote the
      // first's files the moment it ran.
      await wc.fs.mkdir(projectDir, { recursive: true });
      for (const [filePath, fileContent] of Object.entries(files)) {
        const fullPath = `${projectDir}/${filePath}`;
        const parts = fullPath.split('/');
        if (parts.length > 1) {
          await wc.fs.mkdir(parts.slice(0, -1).join('/'), { recursive: true });
        }
        await wc.fs.writeFile(fullPath, fileContent);
      }
      writeToTerminal('\x1b[32m✓ Files written to virtual filesystem\x1b[0m\r\n');

      // Check if npm install is needed
      const hasDeps = (() => {
        try {
          const pkg = JSON.parse(files['package.json'] || '{}');
          return Object.keys({ ...pkg.dependencies, ...pkg.devDependencies }).length > 0;
        } catch { return false; }
      })();

      if (hasDeps) {
        setStatus('installing');
        writeToTerminal('\x1b[33m📦 Running npm install...\x1b[0m\r\n');
        const installProcess = await wc.spawn('npm', ['install'], { cwd: projectDir });
        installProcess.output.pipeTo(new WritableStream({ write(data) { writeToTerminal(data); } }));
        const installCode = await installProcess.exit;
        if (installCode !== 0) {
          setStatus('error');
          writeToTerminal('\x1b[31m✗ npm install failed\x1b[0m\r\n');
          return;
        }
        writeToTerminal('\x1b[32m✓ Dependencies installed!\x1b[0m\r\n');
      }

      // Determine start command
      const pkg = (() => { try { return JSON.parse(files['package.json'] || '{}'); } catch { return {}; } })();
      const startScript = pkg.scripts?.dev ? 'dev' : pkg.scripts?.start ? 'start' : null;
      const startArgs = startScript ? ['run', startScript] : ['node', 'index.js'];

      // Registered BEFORE spawning — a fast-booting server could otherwise
      // emit 'server-ready' before a listener attached after spawn() was
      // in place, and the preview would just never appear. Also unsubscribe
      // the previous listener first so these don't accumulate across runs.
      // Output and the URL go to whichever instance of this block is mounted
      // by the time they arrive (see `owners`), not just the one that started it.
      const id = block.id;
      if (serverReadyUnsubRef.current) serverReadyUnsubRef.current();
      const run = { blockId: id, process: null, stopListening: null, url: '' };
      serverReadyUnsubRef.current = wc.on('server-ready', (port, url) => {
        run.url = url;
        owners.get(id)?.write(`\x1b[32m✓ Server ready at ${url}\x1b[0m\r\n`);
        owners.get(id)?.setPreviewUrl(url);
      });
      run.stopListening = serverReadyUnsubRef.current;
      activeRun = run;

      setStatus('running');
      writeToTerminal(`\x1b[33m🚀 Running: npm ${startArgs.join(' ')}\x1b[0m\r\n`);

      const proc = await wc.spawn('npm', startArgs, { cwd: projectDir });
      run.process = proc;
      setServerProcess(proc);
      proc.output.pipeTo(new WritableStream({ write(data) { owners.get(id)?.write(data); } }));
    } catch (err) {
      if (activeRun?.blockId === block.id && !activeRun.process) { activeRun.stopListening?.(); activeRun = null; }
      setStatus('error');
      writeToTerminal(`\x1b[31m✗ Error: ${err.message}\x1b[0m\r\n`);
      console.error('WebContainer error:', err);
    }
  };

  const handleFileChange = (newContent) => {
    const newFiles = { ...files, [activeFile]: newContent || '' };
    setFiles(newFiles);
    onUpdate({ content: { ...block.content, files: newFiles } });
  };

  const handleTemplateChange = (key) => {
    const tpl = TEMPLATES[key];
    if (!tpl) return;
    const firstFile = Object.keys(tpl.files)[0];
    setFiles(tpl.files);
    setActiveFile(firstFile);
    setStatus('idle');
    setPreviewUrl('');
    onUpdate({ content: { ...block.content, template: key, files: tpl.files } });
  };

  const statusColors = { idle: '#6b7280', booting: '#f59e0b', installing: '#3b82f6', running: '#22c55e', error: '#ef4444' };
  const statusLabels = { idle: 'Ready', booting: 'Booting…', installing: 'Installing packages…', running: 'Running', error: 'Error' };
  const isLoading = status === 'booting' || status === 'installing';

  return (
    <div className="rounded-xl border border-app-border bg-surface flex flex-col overflow-hidden group transition-all hover:border-app-border-strong">
      {/* Header */}
      <div className="flex items-center justify-between px-3 py-2 bg-surface-bg border-b border-app-border">
        <div className="flex items-center gap-2">
          {/* Status dot */}
          <div className="flex items-center gap-1.5">
            <div
              className="w-2 h-2 rounded-full transition-all"
              style={{
                background: statusColors[status],
                boxShadow: status === 'running' ? `0 0 8px ${statusColors[status]}` : 'none',
              }}
            />
            <span className="text-[10px] text-ink-muted uppercase tracking-wider font-bold">{statusLabels[status]}</span>
          </div>
          <div className="w-px h-4 bg-app-border" />
          {/* Template selector */}
          {!readOnly && (
            <div className="flex items-center gap-1">
              {Object.entries(TEMPLATES).map(([key, tpl]) => (
                <button
                  key={key}
                  onClick={() => handleTemplateChange(key)}
                  className={`px-2 py-0.5 rounded text-[10px] font-medium transition-colors ${
                    templateKey === key ? 'bg-surface-hover' : 'text-ink-muted hover:text-ink'
                  }`}
                  style={{ color: templateKey === key ? tpl.color : undefined }}
                >
                  {tpl.label}
                </button>
              ))}
            </div>
          )}
        </div>
        <div className="flex items-center gap-1">
          <button
            onClick={() => setShowTerminal((t) => !t)}
            className={`flex items-center gap-1.5 px-2 py-1 text-[10px] uppercase tracking-wider font-bold rounded transition-colors ${
              showTerminal ? 'text-[#d4c94a] bg-[#d4c94a]/10' : 'text-ink-muted hover:text-ink hover:bg-surface-hover'
            }`}
          >
            <TerminalIcon size={11} /> Console
          </button>
          {previewUrl && (
            <>
              <button
                onClick={() => { if (iframeRef.current) iframeRef.current.src = previewUrl; }}
                className="flex items-center gap-1.5 px-2 py-1 text-[10px] uppercase tracking-wider font-bold text-ink-muted hover:text-ink hover:bg-surface-hover rounded transition-colors"
              >
                <RefreshCw size={11} /> Refresh
              </button>
              <button
                onClick={() => setExpandedPreview(true)}
                className="flex items-center gap-1.5 px-2 py-1 text-[10px] uppercase tracking-wider font-bold text-ink-muted hover:text-primary hover:bg-[#d4c94a]/10 rounded transition-colors"
                title="Expand preview to full screen"
              >
                <Maximize2 size={11} /> Expand
              </button>
            </>
          )}
          <button
            onClick={handleRun}
            disabled={isLoading}
            className={`flex items-center gap-1.5 px-3 py-1 text-xs font-medium rounded-md transition-colors disabled:opacity-50 ${
              status === 'running'
                ? 'bg-red-500/20 text-danger hover:bg-red-500/30'
                : 'bg-primary text-accent-ink hover:bg-primary/85'
            }`}
          >
            {isLoading ? (
              <Loader2 size={12} className="animate-spin" />
            ) : status === 'running' ? (
              <Square size={12} />
            ) : (
              <Play size={12} />
            )}
            {status === 'running' ? 'Stop' : isLoading ? (status === 'booting' ? 'Booting…' : 'Installing…') : 'Run'}
          </button>
        </div>
      </div>

      {/* Split Pane: Editor | Preview */}
      <div data-resize-area className="flex flex-1" style={height ? { height } : { minHeight: '440px' }}>
        {/* Left: File tabs + Monaco editor */}
        <div
          className="flex flex-col border-r border-app-border"
          style={{ width: previewUrl ? '50%' : '100%' }}
        >
          {/* File Tabs */}
          <div className="flex overflow-x-auto border-b border-app-border bg-surface custom-scrollbar" style={{ minHeight: '32px' }}>
            {Object.keys(files).map((fname) => (
              <button
                key={fname}
                onClick={() => setActiveFile(fname)}
                className={`flex items-center gap-1.5 px-3 py-1.5 text-[11px] whitespace-nowrap border-r border-app-border transition-colors flex-shrink-0 ${
                  activeFile === fname
                    ? 'bg-surface text-primary-text border-b-2 border-b-[#d4c94a]'
                    : 'text-ink-muted hover:text-ink hover:bg-surface-hover'
                }`}
              >
                <Code2 size={10} />
                {fname}
              </button>
            ))}
          </div>
          {/* Monaco Editor */}
          <div className="flex-1">
            <Editor
              height="100%"
              path={activeFile}
              language={
                activeFile.endsWith('.jsx') || activeFile.endsWith('.tsx') || activeFile.endsWith('.js')
                  ? 'javascript'
                  : activeFile.endsWith('.ts')
                  ? 'typescript'
                  : activeFile.endsWith('.html')
                  ? 'html'
                  : activeFile.endsWith('.css')
                  ? 'css'
                  : activeFile.endsWith('.json')
                  ? 'json'
                  : 'javascript'
              }
              theme="note-dark"
              value={files[activeFile] || ''}
              onChange={handleFileChange}
              options={{
                minimap: { enabled: false },
                fontSize: 13,
                fontFamily: 'Consolas, "Cascadia Code", monospace',
                scrollBeyondLastLine: false,
                padding: { top: 12, bottom: 12 },
                automaticLayout: true,
                lineNumbersMinChars: 3,
                wordWrap: 'on',
                readOnly: readOnly,
              }}
            />
          </div>
        </div>

        {/* Right: Browser Preview */}
        {previewUrl && (
          <div className="flex flex-col" style={{ width: '50%' }}>
            <div className="flex items-center gap-2 px-3 py-1.5 bg-surface border-b border-app-border">
              <Globe size={11} className="text-ink-muted" />
              <span className="text-[10px] text-ink-muted font-mono truncate flex-1">{previewUrl}</span>
              <div className="w-2 h-2 rounded-full bg-green-400 animate-pulse flex-shrink-0" />
            </div>
            <iframe
              ref={iframeRef}
              src={previewUrl}
              sandbox={PREVIEW_SANDBOX}
              className="flex-1 w-full border-0 bg-white"
              title="WebContainer Preview"
            />
          </div>
        )}
      </div>

      {/* Waiting for server */}
      {status === 'running' && !previewUrl && (
        <div className="flex items-center justify-center gap-2 py-4 border-t border-app-border text-ink-muted text-xs">
          <Loader2 size={13} className="animate-spin" />
          Waiting for dev server to bind to a port…
        </div>
      )}

      {/* Fullscreen Preview Modal */}
      {expandedPreview && previewUrl && (
        <div className="fixed inset-0 z-[9999] bg-black/90 flex flex-col" style={{ backdropFilter: 'blur(4px)' }}>
          <div className="flex items-center justify-between px-4 py-2 bg-surface border-b border-divider flex-shrink-0">
            <div className="flex items-center gap-2">
              <Globe size={13} className="text-ink-soft" />
              <span className="text-xs text-ink-soft font-mono">{previewUrl}</span>
              <div className="w-2 h-2 rounded-full bg-green-400 animate-pulse" />
            </div>
            <button
              onClick={() => setExpandedPreview(false)}
              className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-bold text-ink-soft hover:text-ink hover:bg-surface-sunk rounded-lg transition-colors"
            >
              <Minimize2 size={13} /> Exit Full Screen
            </button>
          </div>
          <iframe
            src={previewUrl}
            sandbox={PREVIEW_SANDBOX}
            className="flex-1 w-full border-0 bg-white"
            title="WebContainer Preview (Fullscreen)"
          />
        </div>
      )}

      {/* Terminal Panel */}
      {showTerminal && (
        <div className="border-t border-app-border">
          <div className="flex items-center justify-between px-3 py-1.5 bg-sidebar-bg border-b border-app-border">
            <span className="text-[10px] font-bold text-ink-muted uppercase tracking-wider flex items-center gap-1.5">
              <TerminalIcon size={10} /> Console Output
            </span>
            <button onClick={() => setShowTerminal(false)} className="text-ink-muted hover:text-ink text-xs transition-colors">
              Hide
            </button>
          </div>
          <div ref={terminalRef} style={{ height: '180px', padding: '4px', background: '#0d0d0d' }} />
        </div>
      )}
    </div>
  );
}
