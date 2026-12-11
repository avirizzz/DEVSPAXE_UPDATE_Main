import { useEffect, useMemo, useRef, useState, useContext } from 'react';
import Editor from '@monaco-editor/react';
import { Ship, CheckCircle2, XCircle, AlertTriangle, Info, Play, Square, LayoutTemplate, Minus, Plus, Send, RefreshCw, Globe, Network, FileKey, SquareTerminal } from 'lucide-react';
import { openBlockInTerminal } from '../lib/terminal/openBlock';
import { ThemeContext } from '../lib/themeContext';
import { analyzeManifests, applyCluster, tickCluster, scaleWorkload, deletePod, setImage, sendRequest, endpointsOf, kubectlGetPods, KUBE_TEMPLATES, wrapKubeSnippet, containerEnv, containerExited } from '../lib/kube';
import { makeSandboxShell } from '../lib/sandboxShell';
import { webContainerUnavailableReason } from '../lib/webcontainer';
import { useContextMenu, inTextField } from './contextMenuUtils';
import { blockMenuItems } from './editor/blockActions';
import { useDialog } from './dialogContext';

/**
 * Kubernetes manifests, checked the way the API server (and a careful
 * reviewer) would, then applied to a pretend cluster you can poke: scale a
 * Deployment, delete a pod and watch it come back, roll out a new image
 * (or a broken one), send requests through a Service.
 */

const TICK_MS = 700;
const PHASE = {
  Pending: 'bg-ink-muted/30 text-ink-soft',
  ContainerCreating: 'bg-amber-500/20 text-amber-800 dark:text-amber-300',
  Running: 'bg-green-500/20 text-green-800 dark:text-green-300',
  Completed: 'bg-sky-500/20 text-sky-800 dark:text-sky-300',
  Error: 'bg-danger-wash text-danger',
  Terminating: 'bg-ink-muted/20 text-ink-muted line-through',
  CrashLoopBackOff: 'bg-danger-wash text-danger',
  ImagePullBackOff: 'bg-danger-wash text-danger',
};

export default function KubeBlock({ block, onUpdate, readOnly = false, blockActions = null, height = null }) {
  const { theme } = useContext(ThemeContext) || {};
  const { confirmAsync, promptAsync } = useDialog();
  const menu = useContextMenu();
  const c = block.content || {};
  const yaml = c.yaml ?? KUBE_TEMPLATES[0].yaml;
  const set = (patch) => onUpdate({ content: { ...c, ...patch } });

  const [cluster, setCluster] = useState(null);
  const [appliedYaml, setAppliedYaml] = useState(null);
  const [term, setTerm] = useState('pods');
  const [editorReady, setEditorReady] = useState(false);
  const editorRef = useRef(null);
  const monacoRef = useRef(null);

  // a lone container works too — wrapped in a Pod; short files skip production-only advice
  const snip = useMemo(() => wrapKubeSnippet(yaml), [yaml]);
  const analysis = useMemo(() => {
    const a = analyzeManifests(snip.text, { snippet: !!snip.kind || yaml.split('\n').length <= 25 });
    const fix = (l) => (l == null ? null : l - snip.offset > 0 ? l - snip.offset : null);
    return { ...a, problems: a.problems.map((p) => ({ ...p, line: fix(p.line) })) };
  }, [snip, yaml]);
  const [applied, setApplied] = useState(null); // the analysis the cluster was started from
  const [logs, setLogs] = useState({}); // podId → what its container printed
  const [logPod, setLogPod] = useState(null);
  const execs = useRef(new Map()); // "podId#run" → AbortController
  const errors = analysis.problems.filter((p) => p.level === 'error');
  const warnings = analysis.problems.filter((p) => p.level === 'warning');

  useEffect(() => {
    const monaco = monacoRef.current;
    const model = editorRef.current?.getModel();
    if (!monaco || !model) return;
    monaco.editor.setModelMarkers(model, 'kube', analysis.problems.filter((p) => p.line).map((p) => ({
      startLineNumber: p.line, endLineNumber: p.line, startColumn: 1, endColumn: model.getLineMaxColumn(p.line), message: p.message,
      severity: p.level === 'error' ? monaco.MarkerSeverity.Error : p.level === 'warning' ? monaco.MarkerSeverity.Warning : monaco.MarkerSeverity.Info,
    })));
  }, [analysis, editorReady]);

  // the control loop
  const running = cluster != null;
  useEffect(() => {
    if (!running) return undefined;
    const id = setInterval(() => setCluster((cl) => (cl ? tickCluster(cl) : cl)), TICK_MS);
    return () => clearInterval(id);
  }, [running]);

  const goToLine = (line) => { const ed = editorRef.current; if (!ed || !line) return; ed.revealLineInCenter(line); ed.setPosition({ lineNumber: line, column: 1 }); ed.focus(); };
  const stopExecs = (podId) => { for (const [k, ctrl] of execs.current) if (!podId || k.startsWith(`${podId}#`)) { ctrl.abort(); execs.current.delete(k); } };
  const apply = () => {
    stopExecs();
    setLogs({});
    setLogPod(null);
    setApplied(analysis);
    setCluster(applyCluster(analysis));
    setAppliedYaml(yaml);
    setTerm(analysis.objects.some((o) => o.containers?.some((ct) => ct.command || ct.args || /busybox|alpine|ubuntu|debian/.test(ct.image || ''))) ? 'logs' : 'pods');
  };
  const stop = () => { stopExecs(); setCluster(null); setAppliedYaml(null); };
  useEffect(() => () => stopExecs(), []);

  // Start each container's command when its pod starts (and again after a restart); stop it when the pod goes.
  useEffect(() => {
    if (!cluster || !applied) return;
    for (const w of Object.values(cluster.workloads)) {
      for (const p of w.pods) {
        if (p.phase === 'Terminating') { stopExecs(p.id); continue; }
        const key = `${p.id}#${p.runs}`;
        if (!p.needsExec || execs.current.has(key)) continue;
        const ctrl = new AbortController();
        execs.current.set(key, ctrl);
        const append = (t) => setLogs((m) => ({ ...m, [p.id]: `${m[p.id] || ''}${t}`.slice(-20000) }));
        if (p.runs > 1) append(`── restarted (${p.restarts}) ──\n`);
        setLogPod((cur) => cur || p.id);
        const { env, argv } = containerEnv(applied, w.name, p.id);
        (async () => {
          const why = webContainerUnavailableReason();
          if (why) { append(`(${why})\n`); return; }
          let code = 0;
          try {
            const { shell, stop: kill } = await makeSandboxShell({ root: `k8s/${p.id}`, cwd: '/', env, hostname: p.id, signal: ctrl.signal });
            ctrl.signal.addEventListener('abort', kill);
            code = await shell.exec(argv, { onOutput: append });
          } catch (e) { append(`${e.message}\n`); code = 1; }
          execs.current.delete(key);
          if (!ctrl.signal.aborted) setCluster((cl) => (cl ? containerExited(cl, w.name, p.id, code) : cl));
        })();
      }
    }
  }, [cluster, applied]);

  const applyTemplate = async (t) => {
    if (yaml !== t.yaml && !(await confirmAsync('Replace these manifests?', `“${t.label}” replaces the YAML in this block.`))) return;
    set({ yaml: t.yaml });
    stop();
  };
  const changeImage = async (name) => {
    const w = cluster?.workloads[name];
    if (!w) return;
    const next = await promptAsync('Roll out a new image', 'Kubernetes replaces the pods one at a time. Try a tag with “broken” in it to see a failed rollout.', w.images[w.rev]);
    if (next && next.trim()) setCluster((cl) => setImage(cl, name, next.trim()));
  };

  const onContextMenu = (e) => {
    if (inTextField(e) || e.target.closest?.('.monaco-editor')) return;
    menu.open(e, [
      { label: 'Open in terminal', icon: SquareTerminal, onSelect: () => openBlockInTerminal(block) },
      { label: cluster ? 'Apply again (fresh cluster)' : 'Apply to a pretend cluster', icon: Play, disabled: !!errors.length, onSelect: apply },
      cluster && { label: 'Stop the cluster', icon: Square, onSelect: stop },
      !readOnly && { label: 'Start from a template', icon: LayoutTemplate, submenu: KUBE_TEMPLATES.map((t) => ({ label: t.label, onSelect: () => applyTemplate(t) })) },
      ...(blockActions ? ['-', ...blockMenuItems(blockActions)] : []),
    ]);
  };

  const counts = analysis.objects.reduce((m, o) => ({ ...m, [o.kind]: (m[o.kind] || 0) + 1 }), {});
  const ingresses = analysis.objects.filter((o) => o.kind === 'Ingress');
  const configs = analysis.objects.filter((o) => o.kind === 'ConfigMap' || o.kind === 'Secret');
  const stale = cluster && appliedYaml !== yaml;
  const editorHeight = height || Math.max(110, Math.min(480, yaml.split('\n').length * 19 + 24));

  return (
    <div onContextMenu={onContextMenu} className="flex flex-col overflow-hidden rounded-xl border border-app-border bg-surface transition-colors hover:border-app-border-strong">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-app-border bg-surface-bg px-3 py-2">
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <Ship size={14} className="shrink-0 text-[#326ce5]" aria-hidden="true" />
          <span className="text-xs font-semibold text-ink">Kubernetes</span>
          <span className="text-[10px] text-ink-muted">{Object.entries(counts).map(([k, n]) => `${n} ${k}${n > 1 ? 's' : ''}`).join(' · ') || 'no objects'}</span>
          {errors.length ? (
            <span className="flex items-center gap-1 rounded bg-danger-wash px-1.5 py-0.5 text-[10px] font-bold text-danger"><XCircle size={11} /> {errors.length} problem{errors.length > 1 ? 's' : ''}</span>
          ) : (
            <span className="flex items-center gap-1 rounded bg-green-500/10 px-1.5 py-0.5 text-[10px] font-bold text-green-700 dark:text-green-400"><CheckCircle2 size={11} /> Valid{warnings.length ? ` · ${warnings.length} warning${warnings.length > 1 ? 's' : ''}` : ''}</span>
          )}
        </div>
        <div className="flex items-center gap-1">
          {!readOnly && (
            <button type="button" onClick={(e) => menu.open(e, KUBE_TEMPLATES.map((t) => ({ label: t.label, onSelect: () => applyTemplate(t) })))}
              className="flex items-center gap-1 rounded px-2 py-1 text-[10px] font-bold uppercase tracking-wider text-ink-muted hover:bg-surface-hover hover:text-ink"><LayoutTemplate size={11} /> Templates</button>
          )}
          {cluster && <button type="button" onClick={stop} className="flex items-center gap-1 rounded px-2 py-1 text-[11px] text-ink-muted hover:bg-surface-hover hover:text-ink"><Square size={11} /> Stop</button>}
          <button type="button" onClick={apply} disabled={!!errors.length} title={errors.length ? 'kubectl apply would reject these — fix the problems first' : 'kubectl apply -f — on a pretend cluster'}
            className="flex items-center gap-1.5 rounded-md bg-primary px-2.5 py-1 text-xs font-medium text-accent-ink hover:bg-primary/85 disabled:opacity-40">
            {cluster ? <RefreshCw size={12} /> : <Play size={12} />} {cluster ? 'Apply again' : 'Apply'}
          </button>
        </div>
      </div>

      <div className="border-b border-app-border" style={{ height: editorHeight }}>
        <Editor
          height="100%"
          language="yaml"
          theme={theme === 'light' ? 'vs' : 'vs-dark'}
          value={yaml}
          onChange={(v) => set({ yaml: v ?? '' })}
          onMount={(ed, monaco) => { editorRef.current = ed; monacoRef.current = monaco; setEditorReady(true); }}
          options={{ minimap: { enabled: false }, fontSize: 13, scrollBeyondLastLine: false, automaticLayout: true, tabSize: 2, readOnly, lineNumbersMinChars: 3, padding: { top: 10, bottom: 10 } }}
        />
      </div>

      {snip.kind && (
        <details className="border-b border-app-border bg-surface-bg px-3 py-1.5 text-[11px] text-ink-muted">
          <summary className="cursor-pointer">Running your {snip.kind === 'podspec' ? 'pod spec' : snip.kind === 'containers' ? 'containers' : 'container'} inside a Pod called “demo” — what’s added</summary>
          <pre className="mt-1 whitespace-pre-wrap font-mono text-[11px] text-ink-muted">{`${snip.wrapper}${snip.kind === 'podspec' ? '' : '    '}… your lines …`}</pre>
        </details>
      )}

      {analysis.problems.length > 0 && (
        <div role="list" aria-label="Problems in these manifests" className="max-h-40 divide-y divide-divider overflow-auto border-b border-app-border">
          {analysis.problems.map((p, i) => {
            const Icon = p.level === 'error' ? XCircle : p.level === 'warning' ? AlertTriangle : Info;
            return (
              <div role="listitem" key={i}>
                <button type="button" onClick={() => goToLine(p.line)} className="flex w-full items-start gap-2 px-3 py-1.5 text-left text-xs hover:bg-surface-hover">
                  <Icon size={13} className={`mt-0.5 shrink-0 ${p.level === 'error' ? 'text-danger' : p.level === 'warning' ? 'text-amber-600 dark:text-amber-400' : 'text-[var(--accent)]'}`} />
                  <span className="text-ink-soft">{p.message}</span>
                  {p.line && <span className="ml-auto shrink-0 font-mono text-[10px] text-ink-muted">line {p.line}</span>}
                </button>
              </div>
            );
          })}
        </div>
      )}

      {!cluster && (
        <p className="px-3 py-3 text-xs text-ink-muted">
          <b className="text-ink-soft">Apply</b> to run these on a pretend cluster: scale up and down, delete a pod and watch it come back, roll out a new image, send requests through a Service.
        </p>
      )}

      {cluster && (
        <div className="flex flex-col gap-3 px-3 py-3" aria-label="Cluster">
          {stale && <p className="rounded bg-amber-500/10 px-2 py-1 text-[11px] text-amber-800 dark:text-amber-300">You’ve edited the manifests — <button type="button" onClick={apply} disabled={!!errors.length} className="underline">Apply again</button> to update the cluster.</p>}

          {ingresses.map((ing) => (
            <div key={ing.name} className="flex flex-wrap items-center gap-2 text-[11px]">
              <Globe size={13} className="text-ink-muted" aria-hidden="true" />
              <span className="font-semibold text-ink">Ingress {ing.name}</span>
              {ing.backends.map((b, i) => <span key={i} className="font-mono text-ink-soft">{b.host}{b.path} → service/{b.service}:{b.port}</span>)}
            </div>
          ))}

          {Object.values(cluster.services).map((s) => {
            const eps = endpointsOf(cluster, s.name);
            return (
              <div key={s.name} className="flex flex-wrap items-center gap-2 rounded-lg border border-app-border bg-surface-bg px-2.5 py-1.5 text-[11px]">
                <Network size={13} className="text-ink-muted" aria-hidden="true" />
                <span className="font-semibold text-ink">Service {s.name}</span>
                <span className="font-mono text-ink-muted">{s.type} :{s.ports?.map((p) => p.port).join(',')} → {Object.entries(s.selector || {}).map(([k, v]) => `${k}=${v}`).join(',')}</span>
                <span className={eps.length ? 'text-green-700 dark:text-green-400' : 'text-danger'}>{eps.length} ready endpoint{eps.length === 1 ? '' : 's'}</span>
                <button type="button" onClick={() => { setCluster((cl) => sendRequest(cl, s.name)); setTerm('requests'); }}
                  className="ml-auto flex items-center gap-1 rounded-md border border-app-border px-2 py-0.5 text-[11px] text-ink hover:bg-surface-hover"><Send size={11} /> Send request</button>
              </div>
            );
          })}

          {Object.values(cluster.workloads).map((w) => (
            <div key={w.name} className="rounded-lg border border-app-border bg-surface-bg px-2.5 py-2">
              <div className="flex flex-wrap items-center gap-2 text-[11px]">
                <span className="font-semibold text-ink">{w.kind} {w.name}</span>
                <span className="font-mono text-ink-muted" title={w.images[w.rev]}>{w.images[w.rev]}</span>
                {w.kind !== 'Pod' && !w.job && (
                  <span className="ml-auto flex items-center gap-1">
                    <button type="button" onClick={() => changeImage(w.name)} className="rounded px-1.5 py-0.5 text-[11px] text-ink-muted hover:bg-surface-hover hover:text-ink">Change image…</button>
                    <button type="button" aria-label={`Fewer replicas of ${w.name}`} onClick={() => setCluster((cl) => scaleWorkload(cl, w.name, w.desired - 1))} className="rounded border border-app-border p-0.5 text-ink-muted hover:text-ink"><Minus size={11} /></button>
                    <span className="w-14 text-center font-mono text-ink" aria-live="polite">{w.pods.filter((p) => p.ready).length}/{w.desired} ready</span>
                    <button type="button" aria-label={`More replicas of ${w.name}`} onClick={() => setCluster((cl) => scaleWorkload(cl, w.name, w.desired + 1))} className="rounded border border-app-border p-0.5 text-ink-muted hover:text-ink"><Plus size={11} /></button>
                  </span>
                )}
              </div>
              <div className="mt-1.5 flex flex-wrap gap-1.5">
                {w.pods.map((p) => (
                  <button key={p.id} type="button" disabled={p.phase === 'Terminating'} onClick={() => setCluster((cl) => deletePod(cl, w.name, p.id))}
                    title={`${p.id}\n${p.phase}${p.restarts ? ` · ${p.restarts} restarts` : ''}\n${p.image}\nClick to delete this pod`}
                    className={`rounded px-1.5 py-0.5 font-mono text-[10px] transition-colors ${PHASE[p.phase] || ''} ${p.ready ? 'ring-1 ring-green-600/50' : ''} hover:opacity-80`}>
                    {p.id.split('-').slice(-1)[0]} · {p.phase}{p.restarts ? ` ×${p.restarts}` : ''}
                  </button>
                ))}
                {!w.pods.length && <span className="text-[11px] text-ink-muted">no pods</span>}
              </div>
            </div>
          ))}

          {configs.length > 0 && (
            <div className="flex flex-wrap items-center gap-2 text-[11px] text-ink-muted">
              <FileKey size={13} aria-hidden="true" />
              {configs.map((cfg) => <span key={`${cfg.kind}/${cfg.name}`} className="font-mono">{cfg.kind.toLowerCase()}/{cfg.name} ({cfg.keys.length} key{cfg.keys.length === 1 ? '' : 's'})</span>)}
            </div>
          )}

          <div className="overflow-hidden rounded-lg border border-app-border">
            <div role="tablist" className="flex gap-1 bg-[#161617] px-2 py-1">
              {[['logs', 'kubectl logs'], ['pods', 'kubectl get pods'], ['events', 'events'], ['requests', 'requests']].map(([id, label]) => (
                <button key={id} type="button" role="tab" aria-selected={term === id} onClick={() => setTerm(id)} className={`rounded px-2 py-0.5 font-mono text-[10px] ${term === id ? 'bg-white/10 text-white' : 'text-[#85858a] hover:text-white'}`}>{label}</button>
              ))}
            </div>
            <pre className="max-h-56 overflow-auto bg-[#0d0d0d] px-3 py-2 font-mono text-[11px] leading-relaxed text-[#d4d4d4]">
              {term === 'logs' && (() => {
                const pods = Object.values(cluster.workloads).flatMap((w) => w.pods.map((p) => p.id));
                const ids = [...new Set([...pods, ...Object.keys(logs)])];
                const current = logPod && ids.includes(logPod) ? logPod : ids.find((id) => logs[id]) || ids[0];
                return (
                  <>
                    <span className="mb-1 flex flex-wrap items-center gap-1 text-[#85858a]">
                      $ kubectl logs
                      <select value={current || ''} onChange={(e) => setLogPod(e.target.value)} aria-label="Which pod’s logs" className="rounded border border-white/10 bg-[#161617] px-1 font-mono text-[11px] text-white">
                        {ids.map((id) => <option key={id} value={id}>{id}{pods.includes(id) ? '' : ' (gone)'}</option>)}
                      </select>
                    </span>
                    {current && logs[current] ? <span className="whitespace-pre-wrap text-[#f2f2ef]">{logs[current]}</span> : <span className="text-[#85858a]">{current ? '(nothing printed yet — containers with a command show their output here)' : 'No pods.'}</span>}
                  </>
                );
              })()}
              {term === 'pods' && kubectlGetPods(cluster)}
              {term === 'events' && cluster.events.slice().reverse().map((e, i) => <div key={i} className={/Back-off|Failed|stuck|refused/.test(e.text) ? 'text-[#f08b7f]' : ''}>{`${Math.round(e.t * 0.7)}s`.padEnd(6)}{e.text}</div>)}
              {term === 'requests' && (cluster.requests.length ? cluster.requests.map((r, i) => <div key={i} className={r.ok ? 'text-[#86efac]' : 'text-[#f08b7f]'}>{r.text}</div>) : 'Press “Send request” on a Service.')}
            </pre>
          </div>
          <p className="text-[10px] text-ink-muted">A simulation with Kubernetes’ rules — click a pod to delete it. Tags containing “broken” crash, “doesnotexist” can’t be pulled.</p>
        </div>
      )}
      {menu.element}
    </div>
  );
}
