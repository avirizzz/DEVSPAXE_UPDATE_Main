import { useEffect, useMemo, useRef, useState, useContext } from 'react';
import Editor from '@monaco-editor/react';
import { Container, CheckCircle2, XCircle, AlertTriangle, Lightbulb, Hammer, Play, LayoutTemplate, Layers, Loader2, Copy, Square, Plus, X, SquareTerminal } from 'lucide-react';
import { openBlockInTerminal } from '../lib/terminal/openBlock';
import { ThemeContext } from '../lib/themeContext';
import { checkDockerfile, simulateBuild, describeRun, DOCKER_TEMPLATES } from '../lib/dockerfile';
import { buildImage, runContainer } from '../lib/dockerRun';
import { webContainerUnavailableReason } from '../lib/webcontainer';
import { useContextMenu, inTextField } from './contextMenuUtils';
import { blockMenuItems } from './editor/blockActions';
import { useDialog } from './dialogContext';

/**
 * A Dockerfile, checked line by line against good practice (every check
 * listed, pass or fail, like a test run). Run builds it and starts the
 * container in the browser's sandbox (see dockerRun.js); "Layers & cache"
 * simulates `docker build`'s cache so the order of lines can be seen to matter.
 */

const LEVEL = {
  error: { Icon: XCircle, cls: 'text-danger', label: 'Error' },
  warning: { Icon: AlertTriangle, cls: 'text-amber-600 dark:text-amber-400', label: 'Warning' },
  tip: { Icon: Lightbulb, cls: 'text-[var(--accent)]', label: 'Tip' },
};
const BUILD_SPEED = 60; // ms per simulated second

// The build context — the files next to the Dockerfile that COPY can use.
const DEFAULT_CONTEXT = {
  'hello.txt': 'Hello from a file inside the image!\n',
  'app.js': "console.log(`Hello from Node, ${process.env.NAME || 'stranger'}!`);\n",
};
const FILE_LANG = (f) => (/\.(js|mjs|cjs)$/.test(f) ? 'javascript' : /\.json$/.test(f) ? 'json' : /\.py$/.test(f) ? 'python' : /\.(sh)$/.test(f) ? 'shell' : /\.html?$/.test(f) ? 'html' : /\.ya?ml$/.test(f) ? 'yaml' : 'plaintext');

export default function DockerBlock({ block, onUpdate, readOnly = false, blockActions = null, height = null }) {
  const { theme } = useContext(ThemeContext) || {};
  const { confirmAsync, promptAsync } = useDialog();
  const menu = useContextMenu();
  const c = block.content || {};
  const dockerfile = c.dockerfile ?? DOCKER_TEMPLATES[0].dockerfile;
  const dockerignore = c.dockerignore ?? DOCKER_TEMPLATES[0].dockerignore;
  const context = c.files ?? DEFAULT_CONTEXT;
  const set = (patch) => onUpdate({ content: { ...c, ...patch } });

  const [file, setFile] = useState('Dockerfile');
  const [panel, setPanel] = useState('run');
  // the real build + run
  const [running, setRunning] = useState(false);
  const [buildOut, setBuildOut] = useState('');
  const [runOut, setRunOut] = useState('');
  const [result, setResult] = useState(null); // { phase: 'build'|'run', code } | { note }
  const [envText, setEnvText] = useState('');
  const [cmdText, setCmdText] = useState('');
  const abortRef = useRef(null);
  const [changed, setChanged] = useState({ code: false, deps: false });
  const [build, setBuild] = useState(null); // { steps, seconds, mb } being shown
  const [shownSteps, setShownSteps] = useState(0);
  const [hostPort, setHostPort] = useState(8080);
  const [editorReady, setEditorReady] = useState(false);
  const [cacheKeys, setCacheKeys] = useState(null); // the last build's cache keys
  const timerRef = useRef(null);
  const editorRef = useRef(null);
  const monacoRef = useRef(null);

  const { checks } = useMemo(() => checkDockerfile(dockerfile, { hasDockerignore: !!dockerignore.trim() }), [dockerfile, dockerignore]);
  const failing = checks.filter((k) => !k.ok);
  const counted = checks.filter((k) => k.level !== 'tip');
  const passed = counted.filter((k) => k.ok).length;
  const errors = failing.filter((k) => k.level === 'error');
  const blockers = failing.filter((k) => k.blocks); // only these stop a real docker build
  const run = useMemo(() => describeRun(dockerfile, { hostPort }), [dockerfile, hostPort]);

  useEffect(() => {
    const monaco = monacoRef.current;
    const model = editorRef.current?.getModel();
    if (!monaco || !model || file !== 'Dockerfile') return;
    monaco.editor.setModelMarkers(model, 'docker', failing.filter((k) => k.line).map((k) => ({
      startLineNumber: k.line, endLineNumber: k.line, startColumn: 1, endColumn: model.getLineMaxColumn(k.line),
      message: `${k.title}: ${k.detail}`, severity: k.level === 'error' ? monaco.MarkerSeverity.Error : k.level === 'warning' ? monaco.MarkerSeverity.Warning : monaco.MarkerSeverity.Info,
    })));
  }, [failing, editorReady, file]);
  useEffect(() => () => { clearInterval(timerRef.current); abortRef.current?.abort(); }, []);

  const goToLine = (line) => {
    if (!line) return;
    setFile('Dockerfile');
    requestAnimationFrame(() => { const ed = editorRef.current; if (!ed) return; ed.revealLineInCenter(line); ed.setPosition({ lineNumber: line, column: 1 }); ed.focus(); });
  };

  const startBuild = () => {
    clearInterval(timerRef.current);
    const b = simulateBuild(dockerfile, cacheKeys, cacheKeys ? changed : {});
    setCacheKeys(b.cacheKeys);
    setChanged({ code: false, deps: false });
    setBuild(b);
    setPanel('build');
    setShownSteps(0);
    let i = 0;
    let wait = 0;
    timerRef.current = setInterval(() => {
      if (wait > 0) { wait -= 1; return; }
      i += 1;
      setShownSteps(i);
      if (i >= b.steps.length) clearInterval(timerRef.current);
      else wait = Math.round((b.steps[i - 1].seconds * BUILD_SPEED) / 50);
    }, 50);
  };
  const building = build && shownSteps < build.steps.length;

  const envPairs = Object.fromEntries(envText.split(/[\s,]+/).filter((p) => /^[A-Za-z_]\w*=/.test(p)).map((p) => [p.slice(0, p.indexOf('=')), p.slice(p.indexOf('=') + 1)]));
  const runLine = `docker run --rm${Object.entries(envPairs).map(([k, v]) => ` -e ${k}=${v}`).join('')} my-app${cmdText.trim() ? ` ${cmdText.trim()}` : ''}`;
  const realRun = async () => {
    setPanel('run');
    const why = webContainerUnavailableReason();
    if (why) { setBuildOut(''); setRunOut(''); setResult({ note: why }); return; }
    const controller = new AbortController();
    abortRef.current = controller;
    setRunning(true);
    setBuildOut('');
    setRunOut('');
    setResult(null);
    let b = '';
    let o = '';
    let note = null;
    // starter files the Dockerfile needed (COPY package.json …) join the Files tab
    const onFiles = (added) => { if (!readOnly) set({ files: { ...context, ...added } }); };
    try {
      const built = await buildImage(dockerfile, { files: context, signal: controller.signal, onFiles, onLog: (t) => { b += t; setBuildOut(b); } });
      if (!built.ok) { setResult({ phase: 'build', code: 1 }); return; }
      const code = await runContainer(built.image, { env: envPairs, command: cmdText, signal: controller.signal, onNote: (t) => { note = t; }, onOutput: (t) => { o += t; setRunOut(o); } });
      setResult({ phase: 'run', code: controller.signal.aborted ? 137 : code, info: controller.signal.aborted ? null : note });
    } catch (e) {
      setResult({ note: `Couldn’t run it: ${e.message}` });
    } finally {
      setRunning(false);
      if (abortRef.current === controller) abortRef.current = null;
    }
  };
  const stopRun = () => abortRef.current?.abort();

  const isCtx = file.startsWith('ctx:');
  const ctxName = isCtx ? file.slice(4) : null;
  const addFile = async () => {
    const name = await promptAsync('New file', 'A file your Dockerfile can COPY — e.g. hello.txt, app.js, src/index.js', '');
    const clean = name?.trim().replace(/^\.?\/+/, '');
    if (!clean) return;
    set({ files: { ...context, [clean]: context[clean] ?? '' } });
    setFile(`ctx:${clean}`);
  };
  const removeFile = async (name) => {
    if ((context[name] || '').trim() && !(await confirmAsync(`Delete ${name}?`, 'It’s removed from the files your Dockerfile can COPY.'))) return;
    const next = { ...context };
    delete next[name];
    set({ files: next });
    if (file === `ctx:${name}`) setFile('Dockerfile');
  };
  const applyTemplate = async (t) => {
    if (dockerfile !== t.dockerfile && !(await confirmAsync('Replace this Dockerfile?', `“${t.label}” replaces the Dockerfile and .dockerignore.`))) return;
    set({ dockerfile: t.dockerfile, dockerignore: t.dockerignore });
    setCacheKeys(null);
    setBuild(null);
  };

  const onContextMenu = (e) => {
    if (inTextField(e) || e.target.closest?.('.monaco-editor')) return;
    menu.open(e, [
      { label: 'Run (build + start the container)', icon: Play, disabled: !!blockers.length || running, onSelect: realRun },
      { label: 'Simulate a build (layer cache)', icon: Hammer, disabled: !!blockers.length, onSelect: () => { setPanel('build'); startBuild(); } },
      { label: 'Copy docker run command', icon: Copy, onSelect: () => navigator.clipboard.writeText(run.runLine).catch(() => {}) },
      { label: 'Open in terminal', icon: SquareTerminal, onSelect: () => openBlockInTerminal(block) },
      !readOnly && { label: 'Start from a template', icon: LayoutTemplate, submenu: DOCKER_TEMPLATES.map((t) => ({ label: t.label, onSelect: () => applyTemplate(t) })) },
      ...(blockActions ? ['-', ...blockMenuItems(blockActions)] : []),
    ]);
  };

  const lastStage = build ? Math.max(...build.steps.map((s) => s.stage)) : 0;
  const layers = build ? build.steps.filter((s) => s.stage === lastStage && s.layer) : [];
  const maxMb = Math.max(1, ...layers.map((l) => l.mb));
  const shownText = file === 'Dockerfile' ? dockerfile : file === '.dockerignore' ? dockerignore : context[ctxName] ?? '';
  const editorHeight = height || Math.max(120, Math.min(460, shownText.split('\n').length * 19 + 24));

  return (
    <div onContextMenu={onContextMenu} className="flex flex-col overflow-hidden rounded-xl border border-app-border bg-surface transition-colors hover:border-app-border-strong">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-app-border bg-surface-bg px-3 py-2">
        <div className="flex min-w-0 items-center gap-2">
          <Container size={14} className="shrink-0 text-[#1d63ed]" aria-hidden="true" />
          <span className="text-xs font-semibold text-ink">Dockerfile</span>
          <span className={`flex items-center gap-1 rounded px-1.5 py-0.5 text-[10px] font-bold ${errors.length ? 'bg-danger-wash text-danger' : passed === counted.length ? 'bg-green-500/10 text-green-700 dark:text-green-400' : 'bg-amber-500/10 text-amber-700 dark:text-amber-400'}`}>
            {errors.length ? <XCircle size={11} /> : <CheckCircle2 size={11} />} {passed}/{counted.length} checks pass
          </span>
        </div>
        <div className="flex items-center gap-1">
          {!readOnly && (
            <button type="button" onClick={(e) => menu.open(e, DOCKER_TEMPLATES.map((t) => ({ label: t.label, onSelect: () => applyTemplate(t) })))}
              className="flex items-center gap-1 rounded px-2 py-1 text-[10px] font-bold uppercase tracking-wider text-ink-muted hover:bg-surface-hover hover:text-ink"><LayoutTemplate size={11} /> Templates</button>
          )}
          {running ? (
            <button type="button" onClick={stopRun} className="flex items-center gap-1.5 rounded-md bg-red-500/15 px-2.5 py-1 text-xs font-medium text-danger hover:bg-red-500/25"><Square size={12} /> Stop</button>
          ) : (
            <button type="button" onClick={realRun} disabled={!!blockers.length} title={blockers.length ? `Fix this first — docker build would stop on it: ${blockers[0].title.toLowerCase()}` : 'Build it and run the container — in your browser'}
              className="flex items-center gap-1.5 rounded-md bg-primary px-2.5 py-1 text-xs font-medium text-accent-ink hover:bg-primary/85 disabled:opacity-40">
              <Play size={12} /> Run
            </button>
          )}
        </div>
      </div>

      <div className="flex border-b border-app-border bg-surface">
        {['Dockerfile', '.dockerignore'].map((f) => (
          <button key={f} type="button" onClick={() => setFile(f)} className={`border-r border-app-border px-3 py-1 font-mono text-[11px] ${file === f ? 'bg-surface-bg text-ink' : 'text-ink-muted hover:text-ink'}`}>{f}</button>
        ))}
        <span className="self-center px-2 text-[10px] uppercase tracking-wider text-ink-muted" title="The build context: files COPY can use">files</span>
        {Object.keys(context).map((f) => (
          <span key={f} className={`group flex items-center border-r border-app-border ${file === `ctx:${f}` ? 'bg-surface-bg' : ''}`}>
            <button type="button" onClick={() => setFile(`ctx:${f}`)} className={`py-1 pl-3 pr-1 font-mono text-[11px] ${file === `ctx:${f}` ? 'text-ink' : 'text-ink-muted hover:text-ink'}`}>{f}</button>
            {!readOnly && <button type="button" onClick={() => removeFile(f)} aria-label={`Delete ${f}`} className="mr-1 rounded p-0.5 text-ink-muted opacity-0 hover:text-danger group-hover:opacity-100 focus:opacity-100"><X size={10} /></button>}
          </span>
        ))}
        {!readOnly && <button type="button" onClick={addFile} aria-label="Add a file" title="Add a file your Dockerfile can COPY" className="px-2 text-ink-muted hover:text-ink"><Plus size={12} /></button>}
      </div>
      <div className="border-b border-app-border" style={{ height: editorHeight }}>
        <Editor
          height="100%"
          path={`docker-${block.id}/${file}`}
          language={file === 'Dockerfile' ? 'dockerfile' : isCtx ? FILE_LANG(ctxName) : 'plaintext'}
          theme={theme === 'light' ? 'vs' : 'vs-dark'}
          value={shownText}
          onChange={(v) => set(file === 'Dockerfile' ? { dockerfile: v ?? '' } : file === '.dockerignore' ? { dockerignore: v ?? '' } : { files: { ...context, [ctxName]: v ?? '' } })}
          onMount={(ed, monaco) => { editorRef.current = ed; monacoRef.current = monaco; setEditorReady(true); }}
          options={{ minimap: { enabled: false }, fontSize: 13, scrollBeyondLastLine: false, automaticLayout: true, readOnly, lineNumbersMinChars: 3, padding: { top: 10, bottom: 10 } }}
        />
      </div>

      <div role="tablist" className="flex gap-1 border-b border-app-border bg-surface-bg px-2 py-1">
        {[['run', 'Run'], ['checks', `Checks · ${failing.filter((k) => k.level !== 'tip').length ? `${failing.filter((k) => k.level !== 'tip').length} to fix` : 'all good'}${failing.some((k) => k.level === 'tip') ? ` · ${failing.filter((k) => k.level === 'tip').length} tip${failing.filter((k) => k.level === 'tip').length > 1 ? 's' : ''}` : ''}`], ['build', 'Layers & cache'], ['how', 'docker run explained']].map(([id, label]) => (
          <button key={id} type="button" role="tab" aria-selected={panel === id} onClick={() => setPanel(id)}
            className={`rounded px-2 py-1 text-[11px] font-medium ${panel === id ? 'bg-primary/10 text-primary' : 'text-ink-muted hover:text-ink'}`}>{label}</button>
        ))}
      </div>

      {panel === 'run' && (
        <div className="flex flex-col">
          <div className="flex flex-wrap items-center gap-2 border-b border-app-border px-3 py-1.5 text-[11px] text-ink-muted">
            <label className="flex items-center gap-1">-e
              <input value={envText} onChange={(e) => setEnvText(e.target.value)} placeholder="NAME=Ada" aria-label="Environment variables for docker run (NAME=value)" className="w-36 rounded border border-app-border bg-surface px-1.5 py-0.5 font-mono text-[11px] text-ink" />
            </label>
            <label className="flex items-center gap-1">command
              <input value={cmdText} onChange={(e) => setCmdText(e.target.value)} placeholder="(leave empty: use CMD)" aria-label="Command to run instead of CMD" className="w-48 rounded border border-app-border bg-surface px-1.5 py-0.5 font-mono text-[11px] text-ink" />
            </label>
            <code className="ml-auto truncate font-mono text-[10px]">{runLine}</code>
          </div>
          {!buildOut && !result && (
            <p className="px-3 py-3 text-xs text-ink-muted">Press <b className="text-ink-soft">Run</b> — it builds the image (your <code className="font-mono">RUN</code> lines print here) and starts the container (its <code className="font-mono">CMD</code> output shows below). Even a two-line Dockerfile works; start small and add a line at a time.</p>
          )}
          {buildOut && (
            <details open={running || result?.phase === 'build'} className="border-b border-app-border">
              <summary className="cursor-pointer px-3 py-1 text-[10px] font-bold uppercase tracking-wider text-ink-muted">Build</summary>
              <pre className="max-h-56 overflow-auto whitespace-pre-wrap bg-[#0d0d0d] px-4 py-2 font-mono text-[11px] leading-relaxed text-[#b4b4b0]">
                {buildOut.split('\n').map((l, i) => <div key={i} className={/^#\d+/.test(l) ? 'text-[#7f9cf5]' : /^ERROR/.test(l) ? 'text-[#f08b7f]' : /^Successfully/.test(l) ? 'text-[#86efac]' : /^\(/.test(l) ? 'text-[#85858a] italic' : ''}>{l || '\u00a0'}</div>)}
              </pre>
            </details>
          )}
          {(runOut || result?.phase === 'run' || (running && buildOut.includes('Successfully'))) && (
            <div>
              <p className="px-3 py-1 text-[10px] font-bold uppercase tracking-wider text-ink-muted">Container output</p>
              <pre aria-live="polite" className="max-h-72 min-h-[2.5rem] overflow-auto whitespace-pre-wrap bg-[#0d0d0d] px-4 py-2 font-mono text-[12px] leading-relaxed text-[#f2f2ef]">{runOut || (running ? '…' : '(no output)')}</pre>
            </div>
          )}
          {result && (
            <p className={`px-3 py-1.5 text-[11px] ${result.note || result.info ? 'text-amber-700 dark:text-amber-400' : result.code === 0 ? 'text-green-700 dark:text-green-400' : 'text-danger'}`}>
              {result.note || result.info || (result.phase === 'build' ? 'The build stopped — see the error above.' : result.code === 137 ? 'Stopped.' : `The container exited with code ${result.code}${result.code === 0 ? ' (success)' : ''}.`)}
            </p>
          )}
        </div>
      )}

      {panel === 'checks' && (
        <div role="list" aria-label="Dockerfile checks" className="max-h-80 divide-y divide-divider overflow-auto">
          {[...[...failing].sort((a, b) => ['error', 'warning', 'tip'].indexOf(a.level) - ['error', 'warning', 'tip'].indexOf(b.level)), ...checks.filter((k) => k.ok)].map((k) => {
            const L = LEVEL[k.level];
            return (
              <div role="listitem" key={k.id}>
                <button type="button" onClick={() => goToLine(k.line)} disabled={!k.line || k.ok} className="flex w-full items-start gap-2 px-3 py-1.5 text-left text-xs enabled:hover:bg-surface-hover">
                  {k.ok ? <CheckCircle2 size={13} className="mt-0.5 shrink-0 text-green-600 dark:text-green-400" aria-label="Passed" /> : <L.Icon size={13} className={`mt-0.5 shrink-0 ${L.cls}`} aria-label={L.label} />}
                  <span className="min-w-0">
                    <span className={k.ok ? 'text-ink-muted' : 'font-medium text-ink'}>{k.title}</span>
                    {!k.ok && k.detail && <span className="block text-ink-soft">{k.detail}</span>}
                  </span>
                  {!k.ok && k.line && <span className="ml-auto shrink-0 font-mono text-[10px] text-ink-muted">line {k.line}</span>}
                </button>
              </div>
            );
          })}
        </div>
      )}

      {panel === 'build' && (
        <div className="flex flex-col md:flex-row">
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-3 border-b border-app-border px-3 py-1.5 text-[11px] text-ink-muted">
              <span>Since the last build:</span>
              <label className="flex items-center gap-1"><input type="checkbox" checked={changed.code} disabled={!cacheKeys} onChange={(e) => setChanged((x) => ({ ...x, code: e.target.checked }))} /> I changed my code</label>
              <label className="flex items-center gap-1"><input type="checkbox" checked={changed.deps} disabled={!cacheKeys} onChange={(e) => setChanged((x) => ({ ...x, deps: e.target.checked }))} /> I changed package files</label>
              <span className="text-ink-muted">· or edit the Dockerfile, then build again</span>
              <button type="button" onClick={startBuild} disabled={!!blockers.length || building} className="ml-auto flex items-center gap-1 rounded-md border border-app-border px-2 py-0.5 text-[11px] text-ink hover:bg-surface-hover disabled:opacity-40">
                {building ? <Loader2 size={11} className="animate-spin" /> : <Hammer size={11} />} Simulate a build
              </button>
            </div>
            {build ? (
              <pre className="max-h-72 overflow-auto bg-[#0d0d0d] px-4 py-2 font-mono text-[11px] leading-relaxed text-[#d4d4d4]">
                <div className="text-[#7f9cf5]">$ docker build -t my-app .</div>
                {build.steps.slice(0, shownSteps).map((s, i) => (
                  <div key={i}>
                    <span className="text-[#85858a]">#{i + 1} </span>
                    <span>[{i + 1}/{build.steps.length}] {s.label.slice(0, 70)}</span>
                    {s.cached ? <span className="text-[#86efac]"> CACHED</span> : <span className="text-[#85858a]"> {s.seconds ? `${s.seconds.toFixed(1)}s` : 'done'}{s.why ? <span className="text-[#fbbf24]"> ← rebuilt: {s.why}</span> : null}</span>}
                  </div>
                ))}
                {building && <div className="text-[#85858a]">…</div>}
                {!building && <div className="mt-1 text-[#86efac]">Successfully built my-app · {build.seconds.toFixed(1)}s · image ≈ {build.mb} MB</div>}
              </pre>
            ) : (
              <p className="px-3 py-4 text-xs text-ink-muted">Press <b className="text-ink-soft">Simulate a build</b>. Then build again — unchanged layers come from the cache in 0s. Tick “I changed my code” to see which layers have to rebuild, and why the order of your COPY lines matters.</p>
            )}
          </div>
          {build && !building && (
            <div className="border-t border-app-border px-3 py-2 md:w-60 md:shrink-0 md:border-l md:border-t-0">
              <p className="mb-1.5 flex items-center gap-1 text-[10px] font-bold uppercase tracking-wider text-ink-muted"><Layers size={11} /> Image layers</p>
              <div className="flex flex-col-reverse gap-1">
                {layers.map((l, i) => (
                  <div key={i} title={l.label} className="flex items-center gap-1.5 text-[10px]">
                    <span className={`h-3 rounded-sm ${l.cached ? 'bg-green-500/60' : 'bg-[var(--accent)]'}`} style={{ width: `${Math.max(6, (l.mb / maxMb) * 90)}px` }} />
                    <span className="truncate font-mono text-ink-soft">{l.instr}</span>
                    <span className="ml-auto shrink-0 text-ink-muted">{l.mb >= 1 ? `${Math.round(l.mb)} MB` : '<1 MB'}</span>
                  </div>
                ))}
              </div>
              <p className="mt-1.5 text-[10px] text-ink-muted">Bottom is the base image. Green = reused from cache.</p>
            </div>
          )}
        </div>
      )}

      {panel === 'how' && (
        <div className="flex flex-col gap-2 px-3 py-3 text-xs">
          <div className="flex flex-wrap items-center gap-2">
            <code className="rounded bg-[#0d0d0d] px-2 py-1 font-mono text-[11px] text-[#d4d4d4]">{run.runLine}</code>
            <button type="button" onClick={() => navigator.clipboard.writeText(run.runLine).catch(() => {})} className="flex items-center gap-1 rounded px-1.5 py-1 text-[11px] text-ink-muted hover:bg-surface-hover hover:text-ink"><Copy size={11} /> Copy</button>
            {run.ports[0] && (
              <label className="ml-auto flex items-center gap-1 text-[11px] text-ink-muted">your port
                <input type="number" min={1} max={65535} value={hostPort} onChange={(e) => setHostPort(Number(e.target.value) || 8080)} className="w-20 rounded border border-app-border bg-surface px-1.5 py-0.5 font-mono text-[11px] text-ink" />
              </label>
            )}
          </div>
          <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1">
            <dt className="text-ink-muted">Starts from</dt><dd className="font-mono text-ink">{run.base}</dd>
            <dt className="text-ink-muted">Runs as</dt><dd className={`font-mono ${run.user === 'root' ? 'text-danger' : 'text-ink'}`}>{run.user}{run.user === 'root' ? ' (root — see Checks)' : ''}</dd>
            <dt className="text-ink-muted">In folder</dt><dd className="font-mono text-ink">{run.workdir}</dd>
            <dt className="text-ink-muted">Command</dt><dd className="font-mono text-ink">{run.command}</dd>
            {run.env.length > 0 && <><dt className="text-ink-muted">Environment</dt><dd className="font-mono text-ink">{run.env.join('  ')}</dd></>}
            <dt className="text-ink-muted">Ports</dt>
            <dd className="text-ink">{run.ports.length ? <><span className="font-mono">{run.ports.join(', ')}</span> inside the container{run.url && <> → open <span className="font-mono text-[var(--accent)]">{run.url}</span> (the <span className="font-mono">-p {hostPort}:{run.ports[0]}</span> maps your port to the container’s)</>}</> : 'none exposed — nothing to connect to from outside'}</dd>
          </dl>
          <p className="flex items-start gap-1.5 text-[11px] text-ink-muted"><Play size={12} className="mt-0.5 shrink-0" /> Simulated: browsers can’t run Docker. With Docker installed, the line above runs this for real.</p>
        </div>
      )}
      {menu.element}
    </div>
  );
}
