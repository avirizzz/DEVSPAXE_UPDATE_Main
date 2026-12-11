import { useEffect, useMemo, useRef, useState, useContext } from 'react';
import Editor from '@monaco-editor/react';
import {
  Workflow, Play, Square, FlaskConical, CheckCircle2, XCircle, Circle, Loader2, MinusCircle, AlertTriangle, Info,
  ChevronRight, FileCode, LayoutTemplate, FastForward, Bomb, FolderGit2,
  SquareTerminal,
} from 'lucide-react';
import { openBlockInTerminal } from '../lib/terminal/openBlock';
import { ThemeContext } from '../lib/themeContext';
import { analyzePipeline, comboLabel, wrapPipelineSnippet } from '../lib/pipeline';
import { simulatePipeline, runPipelineForReal, SAMPLE_PROJECT, PIPELINE_TEMPLATES } from '../lib/pipelineRun';
import { webContainerUnavailableReason } from '../lib/webcontainer';
import { useContextMenu, inTextField } from './contextMenuUtils';
import { blockMenuItems } from './editor/blockActions';
import { useDialog } from './dialogContext';

/**
 * A CI/CD pipeline in GitHub Actions YAML. As you type it's checked the way
 * GitHub would check it (problems underlined, explained in plain words) and
 * drawn as jobs in the order they run. Then either:
 *   Simulate     — instant, with realistic logs; make any step fail to see
 *                  what's skipped, what still runs (if: always()), and why
 *   Run for real — the run: commands execute in the browser's Node against a
 *                  real project (a sample one, or a Web App block in the note)
 */

const SIM_SPEED = 9; // simulated seconds per real second
const EVENTS = ['push', 'pull_request', 'workflow_dispatch'];

const STATUS = {
  queued: { Icon: Circle, cls: 'text-ink-muted', label: 'Queued' },
  running: { Icon: Loader2, cls: 'text-[var(--accent)] animate-spin', label: 'Running' },
  success: { Icon: CheckCircle2, cls: 'text-green-600 dark:text-green-400', label: 'Passed' },
  failure: { Icon: XCircle, cls: 'text-danger', label: 'Failed' },
  skipped: { Icon: MinusCircle, cls: 'text-ink-muted', label: 'Skipped' },
};
function StatusIcon({ status, size = 14 }) {
  const { Icon, cls, label } = STATUS[status] || STATUS.queued;
  return <Icon size={size} className={`shrink-0 ${cls}`} aria-label={label} />;
}

// What a simulated result looks like `t` seconds in.
function atTime(result, t) {
  if (!result || t == null) return result;
  const phase = (start, end, final) => (start == null ? final : t < start ? 'queued' : t < end ? 'running' : final);
  return {
    ...result,
    jobs: result.jobs.map((j) => ({
      ...j,
      status: phase(j.start, j.end, j.status),
      steps: j.steps.map((s) => ({ ...s, status: phase(s.start, s.end, s.status), lines: s.start == null || t >= s.end ? s.lines : t >= s.start ? s.lines.slice(0, Math.ceil(((t - s.start) / Math.max(0.01, s.end - s.start)) * s.lines.length)) : [] })),
    })),
  };
}

const fmtSecs = (s) => (s == null ? '' : s < 60 ? `${Math.max(0, Math.round(s))}s` : `${Math.floor(s / 60)}m ${Math.round(s % 60)}s`);

export default function PipelineBlock({ block, allBlocks = [], onUpdate, readOnly = false, blockActions = null, height = null }) {
  const { theme } = useContext(ThemeContext) || {};
  const { confirmAsync } = useDialog();
  const menu = useContextMenu();
  const c = block.content || {};
  const yaml = c.yaml ?? PIPELINE_TEMPLATES[0].yaml;
  const files = c.files || SAMPLE_PROJECT;
  const event = c.event || 'push';
  const branch = c.branch || 'main';
  const failSteps = useMemo(() => new Set(c.failSteps || []), [c.failSteps]);
  const source = c.source || 'sample'; // 'sample' or a Web App block's id

  const [tab, setTab] = useState('run'); // run · project
  const [result, setResult] = useState(null);
  const [mode, setMode] = useState(null); // 'sim' | 'real'
  const [clock, setClock] = useState(null); // simulated time being shown
  const [openJob, setOpenJob] = useState(null);
  const [activeFile, setActiveFile] = useState('src/cart.js');
  const [runNumber, setRunNumber] = useState(1);
  const [realRunning, setRealRunning] = useState(false);
  const [editorReady, setEditorReady] = useState(false);
  const abortRef = useRef(null);
  const editorRef = useRef(null);
  const monacoRef = useRef(null);
  const rafRef = useRef(null);

  // a lone step / job works too: wrapped in the minimum workflow, line numbers mapped back to yours
  const snip = useMemo(() => wrapPipelineSnippet(yaml), [yaml]);
  const analysis = useMemo(() => {
    const a = analyzePipeline(snip.text, { snippet: !!snip.kind });
    const fix = (l) => (l == null ? null : l - snip.offset > 0 ? l - snip.offset : null);
    return { ...a, problems: a.problems.map((p) => ({ ...p, line: fix(p.line) })), jobs: a.jobs.map((j) => ({ ...j, line: fix(j.line), steps: j.steps.map((st) => ({ ...st, line: fix(st.line) })) })) };
  }, [snip]);
  const [view, setView] = useState(null); // 'all' (one console) | 'jobs'
  const errors = analysis.problems.filter((p) => p.level === 'error');
  const warnings = analysis.problems.filter((p) => p.level === 'warning');
  const webApps = allBlocks.filter((b) => b.type === 'webproject');
  const project = source === 'sample' ? files : (webApps.find((b) => b.id === source)?.content?.files || files);
  const set = (patch) => onUpdate({ content: { ...c, ...patch } });

  // underline problems in the editor
  useEffect(() => {
    const monaco = monacoRef.current;
    const model = editorRef.current?.getModel();
    if (!monaco || !model) return;
    monaco.editor.setModelMarkers(model, 'pipeline', analysis.problems.filter((p) => p.line).map((p) => ({
      startLineNumber: p.line, endLineNumber: p.line, startColumn: 1, endColumn: model.getLineMaxColumn(p.line),
      message: p.message, severity: p.level === 'error' ? monaco.MarkerSeverity.Error : p.level === 'warning' ? monaco.MarkerSeverity.Warning : monaco.MarkerSeverity.Info,
    })));
  }, [analysis, editorReady]);

  useEffect(() => () => { cancelAnimationFrame(rafRef.current); abortRef.current?.abort(); }, []);

  const goToLine = (line) => {
    const ed = editorRef.current;
    if (!ed || !line) return;
    ed.revealLineInCenter(line);
    ed.setPosition({ lineNumber: line, column: 1 });
    ed.focus();
  };

  const simulate = (failed = failSteps) => {
    cancelAnimationFrame(rafRef.current);
    const r = simulatePipeline(analysis, { event, branch, failSteps: failed, runNumber });
    setRunNumber((n) => n + 1);
    setMode('sim');
    setResult(r);
    if (!openJob && r.jobs[0]) setOpenJob(r.jobs[0].key);
    const total = Math.max(0, ...r.jobs.map((j) => j.end || 0));
    setClock(0);
    rafRef.current = requestAnimationFrame((t0) => {
      const tick = (now) => {
        const t = ((now - t0) / 1000) * SIM_SPEED;
        if (t < total) { setClock(t); rafRef.current = requestAnimationFrame(tick); } else setClock(null);
      };
      tick(t0);
    });
  };
  const skipToEnd = () => { cancelAnimationFrame(rafRef.current); setClock(null); };

  const runReal = async () => {
    const why = webContainerUnavailableReason();
    if (why) { setMode('real'); setResult({ runs: false, why, jobs: [] }); return; }
    cancelAnimationFrame(rafRef.current);
    setClock(null);
    const controller = new AbortController();
    abortRef.current = controller;
    setMode('real');
    setRealRunning(true);
    setResult({ runs: true, why: '', jobs: [] });
    try {
      await runPipelineForReal(analysis, {
        event, branch, files: project, signal: controller.signal,
        onUpdate: (r) => { setResult(r); setOpenJob((cur) => cur || r.jobs.find((j) => j.status === 'running')?.key || null); },
      });
    } catch (e) {
      setResult({ runs: false, why: `Couldn’t start the run: ${e.message}`, jobs: [] });
    } finally {
      if (abortRef.current === controller) abortRef.current = null;
      setRealRunning(false);
    }
  };
  const stop = () => abortRef.current?.abort();

  const toggleFail = (jobId, index) => {
    const key = `${jobId}:${index}`;
    const next = new Set(failSteps);
    if (next.has(key)) next.delete(key); else next.add(key);
    set({ failSteps: [...next] });
    if (mode === 'sim') simulate(next);
  };

  const applyTemplate = async (t) => {
    if (yaml.trim() && yaml !== t.yaml && !(await confirmAsync('Replace this pipeline?', `“${t.label}” replaces the YAML in this block.`))) return;
    set({ yaml: t.yaml, failSteps: [] });
    setResult(null);
  };

  const onContextMenu = (e) => {
    if (inTextField(e) || e.target.closest?.('.monaco-editor')) return;
    menu.open(e, [
      { label: 'Open in terminal (act)', icon: SquareTerminal, onSelect: () => openBlockInTerminal(block) },
      { label: 'Simulate a run', icon: FlaskConical, disabled: !!errors.length, onSelect: () => simulate() },
      { label: 'Run for real', icon: Play, disabled: !!errors.length || realRunning, onSelect: runReal },
      failSteps.size > 0 && { label: 'Clear failing steps', icon: Bomb, onSelect: () => { set({ failSteps: [] }); if (mode === 'sim') simulate(new Set()); } },
      !readOnly && { label: 'Start from a template', icon: LayoutTemplate, submenu: PIPELINE_TEMPLATES.map((t) => ({ label: t.label, onSelect: () => applyTemplate(t) })) },
      !readOnly && { label: 'Reset the sample project', icon: FolderGit2, onSelect: () => set({ files: SAMPLE_PROJECT }) },
      ...(blockActions ? ['-', ...blockMenuItems(blockActions)] : []),
    ]);
  };

  const shown = mode === 'sim' ? atTime(result, clock) : result;
  const currentView = view || (analysis.jobs.length === 1 && analysis.jobs[0].combos.length === 1 ? 'all' : 'jobs');
  const jobsById = (id) => analysis.jobs.find((j) => j.id === id);
  const openResult = shown?.jobs.find((j) => j.key === openJob) || null;
  const total = result?.jobs?.length ? Math.max(0, ...result.jobs.map((j) => j.end || 0)) : 0;
  const overall = !shown?.jobs?.length ? null : shown.jobs.some((j) => j.status === 'running' || j.status === 'queued') ? 'running' : shown.jobs.some((j) => j.status === 'failure') ? 'failure' : shown.jobs.every((j) => j.status === 'skipped') ? 'skipped' : 'success';
  const editorHeight = height || Math.max(110, Math.min(520, yaml.split('\n').length * 19 + 24));

  return (
    <div onContextMenu={onContextMenu} className="flex flex-col overflow-hidden rounded-xl border border-app-border bg-surface transition-colors hover:border-app-border-strong">
      {/* header */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-app-border bg-surface-bg px-3 py-2">
        <div className="flex min-w-0 items-center gap-2">
          <Workflow size={14} className="shrink-0 text-[var(--accent)]" aria-hidden="true" />
          <span className="truncate text-xs font-semibold text-ink">{analysis.workflow?.name || 'Pipeline'}</span>
          <span className="text-[10px] text-ink-muted">GitHub Actions</span>
          {errors.length ? (
            <span className="flex items-center gap-1 rounded bg-danger-wash px-1.5 py-0.5 text-[10px] font-bold text-danger"><XCircle size={11} /> {errors.length} problem{errors.length > 1 ? 's' : ''}</span>
          ) : (
            <span className="flex items-center gap-1 rounded bg-green-500/10 px-1.5 py-0.5 text-[10px] font-bold text-green-700 dark:text-green-400">
              <CheckCircle2 size={11} /> Valid · {analysis.jobs.length} job{analysis.jobs.length === 1 ? '' : 's'}{warnings.length ? ` · ${warnings.length} tip${warnings.length > 1 ? 's' : ''}` : ''}
            </span>
          )}
        </div>
        {!readOnly && (
          <button type="button" onClick={(e) => menu.open(e, PIPELINE_TEMPLATES.map((t) => ({ label: t.label, onSelect: () => applyTemplate(t) })))}
            className="flex items-center gap-1 rounded px-2 py-1 text-[10px] font-bold uppercase tracking-wider text-ink-muted hover:bg-surface-hover hover:text-ink">
            <LayoutTemplate size={11} /> Templates
          </button>
        )}
      </div>

      {/* YAML */}
      <div className="relative border-b border-app-border" style={{ height: editorHeight }}>
        <Editor
          height="100%"
          language="yaml"
          theme={theme === 'light' ? 'vs' : 'vs-dark'}
          value={yaml}
          onChange={(v) => set({ yaml: v ?? '' })}
          onMount={(ed, monaco) => { editorRef.current = ed; monacoRef.current = monaco; setEditorReady(true); }}
          options={{ minimap: { enabled: false }, fontSize: 13, scrollBeyondLastLine: false, automaticLayout: true, tabSize: 2, insertSpaces: true, readOnly, lineNumbersMinChars: 3, padding: { top: 10, bottom: 10 }, renderWhitespace: 'boundary' }}
        />
      </div>

      {snip.kind && (
        <details className="border-b border-app-border bg-surface-bg px-3 py-1.5 text-[11px] text-ink-muted">
          <summary className="cursor-pointer">Running your {snip.kind === 'step' ? 'step' : snip.kind === 'steps' ? 'steps' : snip.kind === 'job' ? 'job' : 'jobs'} as a small workflow{analysis.jobs.some((j) => j.steps.some((st) => st.assumed)) ? ' (with a checkout of the project first)' : ''} — what’s added</summary>
          <pre className="mt-1 whitespace-pre-wrap font-mono text-[11px] text-ink-muted">{`on: push   # assumed\n${snip.wrapper.replace(/job:\n/, 'job:\n    runs-on: ubuntu-latest   # assumed\n')}    … your lines …`}</pre>
        </details>
      )}

      {/* problems */}
      {analysis.problems.length > 0 && (
        <div role="list" className="max-h-40 divide-y divide-divider overflow-auto border-b border-app-border" aria-label="Problems in this pipeline">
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

      {/* graph: jobs in the order they run */}
      {analysis.levels.length > 0 && (
        <div className="overflow-x-auto border-b border-app-border px-3 py-3" aria-label="Jobs, in the order they run">
          <div className="flex w-max items-stretch gap-2">
            {analysis.levels.map((level, li) => (
              <div key={li} className="flex items-center gap-2">
                {li > 0 && <ChevronRight size={16} className="shrink-0 text-ink-muted" aria-hidden="true" />}
                <div className="flex flex-col gap-2">
                  {level.map((id) => {
                    const job = jobsById(id);
                    const insts = shown?.jobs.filter((j) => j.jobId === id) || [];
                    const st = !insts.length ? null : insts.some((j) => j.status === 'running') ? 'running' : insts.some((j) => j.status === 'failure') ? 'failure' : insts.every((j) => j.status === 'skipped') ? 'skipped' : insts.every((j) => j.status === 'queued') ? 'queued' : insts.every((j) => j.status === 'success' || j.status === 'skipped') ? 'success' : 'running';
                    return (
                      <button key={id} type="button" onClick={() => { setOpenJob(insts[0]?.key || id); goToLine(job.line); }}
                        className={`w-44 rounded-lg border px-2.5 py-2 text-left transition-colors ${openResult?.jobId === id ? 'border-[var(--accent)] bg-accent-wash' : 'border-app-border bg-surface-bg hover:border-app-border-strong'}`}>
                        <span className="flex items-center gap-1.5">
                          {st ? <StatusIcon status={st} /> : <Circle size={14} className="text-ink-muted" />}
                          <span className="truncate text-xs font-semibold text-ink">{job.name}</span>
                        </span>
                        <span className="mt-0.5 block truncate text-[10px] text-ink-muted">
                          {job.runsOn || '—'} · {job.steps.length} step{job.steps.length === 1 ? '' : 's'}{job.combos.length > 1 ? ` · ×${job.combos.length}` : ''}
                        </span>
                        {job.if && <span className="mt-0.5 block truncate font-mono text-[9px] text-amber-700 dark:text-amber-400" title={`if: ${job.if}`}>if: {job.if}</span>}
                      </button>
                    );
                  })}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* run controls / project */}
      <div className="flex flex-wrap items-center gap-2 border-b border-app-border bg-surface-bg px-3 py-2">
        <div role="tablist" className="flex rounded-md border border-app-border p-0.5">
          {[['run', 'Run'], ['project', 'Project files']].map(([id, label]) => (
            <button key={id} type="button" role="tab" aria-selected={tab === id} onClick={() => setTab(id)}
              className={`rounded px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider ${tab === id ? 'bg-primary/10 text-primary' : 'text-ink-muted hover:text-ink'}`}>{label}</button>
          ))}
        </div>
        <label className="flex items-center gap-1 text-[11px] text-ink-muted">
          on
          <select value={event} onChange={(e) => set({ event: e.target.value })} disabled={readOnly} className="rounded border border-app-border bg-surface px-1 py-0.5 text-[11px] text-ink">
            {EVENTS.map((ev) => <option key={ev} value={ev}>{ev}</option>)}
          </select>
        </label>
        <label className="flex items-center gap-1 text-[11px] text-ink-muted">
          branch
          <input value={branch} onChange={(e) => set({ branch: e.target.value.replace(/\s/g, '') })} readOnly={readOnly} aria-label="Branch" className="w-28 rounded border border-app-border bg-surface px-1.5 py-0.5 font-mono text-[11px] text-ink" />
        </label>
        <div className="ml-auto flex items-center gap-1.5">
          {mode === 'sim' && clock != null && (
            <button type="button" onClick={skipToEnd} className="flex items-center gap-1 rounded px-2 py-1 text-[11px] text-ink-muted hover:bg-surface-hover hover:text-ink"><FastForward size={12} /> Skip to end</button>
          )}
          <button type="button" onClick={() => simulate()} disabled={!!errors.length || realRunning} title={errors.length ? 'Fix the problems first' : 'Instant — realistic logs; you can make steps fail'}
            className="flex items-center gap-1.5 rounded-md border border-app-border px-2.5 py-1 text-xs text-ink hover:bg-surface-hover disabled:opacity-40">
            <FlaskConical size={12} /> Simulate
          </button>
          {realRunning ? (
            <button type="button" onClick={stop} className="flex items-center gap-1.5 rounded-md bg-red-500/15 px-2.5 py-1 text-xs font-medium text-danger hover:bg-red-500/25"><Square size={12} /> Stop</button>
          ) : (
            <button type="button" onClick={runReal} disabled={!!errors.length} title={errors.length ? 'Fix the problems first' : 'Runs the run: commands for real, in your browser, on the project files'}
              className="flex items-center gap-1.5 rounded-md bg-primary px-2.5 py-1 text-xs font-medium text-accent-ink hover:bg-primary/85 disabled:opacity-40">
              <Play size={12} /> Run for real
            </button>
          )}
        </div>
      </div>

      {tab === 'project' && (
        <div className="border-b border-app-border">
          <div className="flex flex-wrap items-center gap-2 px-3 py-1.5 text-[11px] text-ink-muted">
            <span>actions/checkout uses</span>
            <select value={source} onChange={(e) => set({ source: e.target.value })} disabled={readOnly} className="rounded border border-app-border bg-surface px-1 py-0.5 text-[11px] text-ink">
              <option value="sample">the sample project (below)</option>
              {webApps.map((b, i) => <option key={b.id} value={b.id}>Web App block {i + 1} ({b.content?.template || 'vanilla'})</option>)}
            </select>
            {source === 'sample' && <span className="text-ink-muted">· break a test, then run the pipeline for real</span>}
          </div>
          <div className="flex overflow-x-auto border-y border-app-border bg-surface">
            {Object.keys(project).map((f) => (
              <button key={f} type="button" onClick={() => setActiveFile(f)}
                className={`flex shrink-0 items-center gap-1 border-r border-app-border px-2.5 py-1 text-[11px] ${activeFile === f ? 'bg-surface-bg text-ink' : 'text-ink-muted hover:text-ink'}`}>
                <FileCode size={10} /> {f}
              </button>
            ))}
          </div>
          <div style={{ height: 220 }}>
            <Editor
              height="100%"
              path={`pipeline-${block.id}/${activeFile}`}
              language={/\.json$/.test(activeFile) ? 'json' : 'javascript'}
              theme={theme === 'light' ? 'vs' : 'vs-dark'}
              value={project[activeFile] ?? ''}
              onChange={(v) => { if (source === 'sample') set({ files: { ...files, [activeFile]: v ?? '' } }); }}
              options={{ minimap: { enabled: false }, fontSize: 12, scrollBeyondLastLine: false, automaticLayout: true, readOnly: readOnly || source !== 'sample', lineNumbersMinChars: 3 }}
            />
          </div>
        </div>
      )}

      {/* results */}
      {tab === 'run' && shown && (
        <div className="flex min-h-[160px] flex-col md:flex-row">
          <div className="border-b border-app-border md:w-56 md:shrink-0 md:border-b-0 md:border-r">
            <div className="flex items-center gap-1.5 px-3 py-2 text-[11px]">
              {overall && <StatusIcon status={overall} />}
              <span className="font-semibold text-ink">{mode === 'sim' ? 'Simulated run' : 'Real run'}</span>
              <span className="ml-auto font-mono text-[10px] text-ink-muted">{mode === 'sim' ? fmtSecs(clock ?? total) : ''}</span>
            </div>
            {!shown.runs && <p className="px-3 pb-2 text-xs text-amber-700 dark:text-amber-400">{shown.why}</p>}
            <div role="tablist" aria-label="How to show the run" className="mx-3 mb-1.5 flex rounded-md border border-app-border p-0.5">
              {[['all', 'All output'], ['jobs', 'By job']].map(([id, label]) => (
                <button key={id} type="button" role="tab" aria-selected={currentView === id} onClick={() => setView(id)}
                  className={`flex-1 rounded px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider ${currentView === id ? 'bg-primary/10 text-primary' : 'text-ink-muted hover:text-ink'}`}>{label}</button>
              ))}
            </div>
            <div role="list" aria-label="Jobs in this run">
              {shown.jobs.map((j) => (
                <div role="listitem" key={j.key}>
                  <button type="button" onClick={() => setOpenJob(j.key)} className={`flex w-full items-center gap-1.5 px-3 py-1.5 text-left text-xs ${openJob === j.key ? 'bg-accent-wash text-ink' : 'text-ink-soft hover:bg-surface-hover'}`}>
                    <StatusIcon status={j.status} />
                    <span className="truncate">{j.name}</span>
                    {j.end != null && j.status !== 'skipped' && j.status !== 'running' && <span className="ml-auto font-mono text-[10px] text-ink-muted">{fmtSecs(j.end - j.start)}</span>}
                  </button>
                </div>
              ))}
            </div>
          </div>
          <div className="min-w-0 flex-1">
            {currentView === 'all' ? (
              <pre aria-label="Everything the run printed" className="max-h-96 min-h-full overflow-auto whitespace-pre-wrap bg-[#0d0d0d] px-4 py-2 font-mono text-[12px] leading-relaxed text-[#e8e8e3]">
                {shown.jobs.filter((j) => j.status !== 'queued').flatMap((j) => [
                  <div key={`${j.key}-h`} className="mt-1 text-[#7f9cf5]">▶ {j.name}{j.status === 'skipped' ? ` — skipped${j.reason ? `: ${j.reason.replace(/^Skipped — /, '')}` : ''}` : ''}</div>,
                  ...j.steps.filter((st) => st.status !== 'queued' && !(j.status === 'skipped')).flatMap((st) => [
                    <div key={`${j.key}-${st.index}-n`} className="text-[#85858a]">  ── {st.name}{st.status === 'failure' ? '  ✖' : st.status === 'skipped' ? '  (skipped)' : ''}</div>,
                    ...st.lines.filter((l) => !/^\$ /.test(l)).map((l, k) => <div key={`${j.key}-${st.index}-${k}`} className={/error|fail|✕|✖/i.test(l) ? 'text-[#f08b7f]' : ''}>{`  ${l}`}</div>),
                  ]),
                ])}
                {shown.jobs.every((j) => j.status === 'queued') && <span className="text-[#85858a]">Starting…</span>}
              </pre>
            ) : openResult ? (
              <div>
                <p className="flex items-center gap-1.5 border-b border-app-border px-3 py-2 text-xs">
                  <StatusIcon status={openResult.status} />
                  <span className="font-semibold text-ink">{openResult.name}</span>
                  {openResult.combo && <span className="font-mono text-[10px] text-ink-muted">matrix: {comboLabel(openResult.combo)}</span>}
                </p>
                {openResult.reason && <p className="px-3 py-2 text-xs text-ink-muted">{openResult.reason}</p>}
                <div role="list" aria-label="Steps" className="divide-y divide-divider">
                  {openResult.steps.map((s) => {
                    const failKey = `${openResult.jobId}:${s.index}`;
                    return (
                      <div role="listitem" key={s.index}>
                        <details open={s.status === 'failure' || s.status === 'running'}>
                          <summary className="group flex cursor-pointer list-none items-center gap-2 px-3 py-1.5 text-xs hover:bg-surface-hover">
                            <StatusIcon status={s.status} size={13} />
                            <span className="truncate text-ink-soft">{s.name}</span>
                            {mode === 'sim' && !readOnly && (
                              <button type="button" onClick={(e) => { e.preventDefault(); toggleFail(openResult.jobId, s.index); }}
                                title={failSteps.has(failKey) ? 'This step is set to fail — click to let it pass' : 'Make this step fail, to see what happens'}
                                aria-pressed={failSteps.has(failKey)}
                                className={`ml-auto flex shrink-0 items-center gap-1 rounded px-1.5 py-0.5 text-[10px] ${failSteps.has(failKey) ? 'bg-danger-wash text-danger' : 'text-ink-muted opacity-0 hover:text-danger group-hover:opacity-100 focus:opacity-100'}`}>
                                <Bomb size={11} /> {failSteps.has(failKey) ? 'fails' : 'make it fail'}
                              </button>
                            )}
                            {s.end != null && s.status !== 'skipped' && s.status !== 'running' && <span className={`${mode === 'sim' && !readOnly ? '' : 'ml-auto'} shrink-0 font-mono text-[10px] text-ink-muted`}>{fmtSecs(s.end - s.start)}</span>}
                          </summary>
                          {s.lines.length > 0 && (
                            <pre className="max-h-56 overflow-auto bg-[#0d0d0d] px-4 py-2 font-mono text-[11px] leading-relaxed text-[#d4d4d4]">
                              {s.lines.map((l, i) => <div key={i} className={/^\$ /.test(l) ? 'text-[#7f9cf5]' : /error|fail|✕|✖/i.test(l) ? 'text-[#f08b7f]' : /✓|✔|pass|success/i.test(l) ? 'text-[#86efac]' : ''}>{l || ' '}</div>)}
                            </pre>
                          )}
                        </details>
                      </div>
                    );
                  })}
                </div>
              </div>
            ) : (
              <p className="px-3 py-4 text-xs text-ink-muted">Pick a job to see its steps.</p>
            )}
          </div>
        </div>
      )}
      {tab === 'run' && !shown && (
        <p className="px-3 py-3 text-xs text-ink-muted">
          <b className="text-ink-soft">Simulate</b> to watch the jobs run with realistic logs (and make steps fail), or <b className="text-ink-soft">Run for real</b> to execute the <code className="font-mono">run:</code> commands on the project in your browser.
        </p>
      )}
      {menu.element}
    </div>
  );
}
