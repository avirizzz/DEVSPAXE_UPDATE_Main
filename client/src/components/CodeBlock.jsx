import { useState, useRef, useCallback, useEffect, useContext } from 'react';
import { Play, Loader2, Copy, ChevronDown, Link, ExternalLink, Terminal, Eye, ListChecks, Plus, Trash2, FileDown, FileCode, Languages, WrapText, ALargeSmall, Eraser, TextCursorInput, FlaskConical, Square, Cpu, RotateCcw, Sparkles, SquareTerminal, GraduationCap, MoreHorizontal } from 'lucide-react';
import { openBlockInTerminal } from '../lib/terminal/openBlock';
import Editor from '@monaco-editor/react';
import { executeCode, executeBatch, traceCode } from '../lib/codeRunner';
import { starterFor, switchLanguage, resetCode, runnableCode, needsHarness } from '../lib/codeLanguage';
import { BROWSER_PY_IMPORTS, runPythonInBrowser, runPythonBatchInBrowser, restartBrowserPython } from '../lib/pythonBrowser';
import RichOutput from './RichOutput';
import { ThemeContext } from '../lib/themeContext';
import TraceViewer from './TraceViewer';
import { useContextMenu, inTextField } from './contextMenuUtils';
import { blockMenuItems } from './editor/blockActions';
import { makeEditorActions, editorMenuItems } from './editor/codeEditorMenu';
import CopyButton from './CopyButton';
import { useDialog } from './dialogContext';
import { useTutorState, openTutor, reportSignal, clearSignal, registerAnchor, setTutorSelection, clearTutorSelection } from '../lib/tutor/bus';

const STDIN_LANGUAGES = ['python', 'cpp', 'c++', 'java'];

const LANGUAGES = [
  { value: 'javascript', label: 'JavaScript', color: '#f7df1e' },
  { value: 'python', label: 'Python', color: '#3776ab' },
  { value: 'cpp', label: 'C++', color: '#00599c' },
  { value: 'java', label: 'Java', color: '#b07219' },
  { value: 'html', label: 'HTML', color: '#e34f26' },
  { value: 'css', label: 'CSS', color: '#1572b6' },
];

// Compare output like a judge: ignore CRLF, trailing whitespace and leading/trailing blank lines.
const FILE_EXT = { javascript: 'js', python: 'py', cpp: 'cpp', 'c++': 'cpp', java: 'java', html: 'html', css: 'css' };
// Monaco ships formatters for these only.
const FORMATTABLE = ['javascript', 'html', 'css'];
const CODE_SIZES = [12, 13, 14, 16, 18, 20];

// Per-viewer editor preferences (every code block shares them).
const readPref = (key, fallback) => {
  try { const v = localStorage.getItem(key); return v == null ? fallback : JSON.parse(v); } catch { return fallback; }
};
const writePref = (key, value) => { try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* private mode */ } };

// A worked ML example for an empty-ish Python block: uses the note's first
// dataset if there is one, otherwise data made up on the spot.
const mlStarter = (dataset) => (dataset ? `import pandas as pd
import matplotlib.pyplot as plt

df = pd.read_csv("${dataset}")
print(df.shape)
display(df.describe())

df.select_dtypes("number").hist(figsize=(8, 5))
plt.tight_layout()
df.head()
` : `import numpy as np
import matplotlib.pyplot as plt
from sklearn.linear_model import LinearRegression

# study hours vs exam score, with some noise
rng = np.random.default_rng(0)
hours = rng.uniform(0, 10, 50).reshape(-1, 1)
score = 35 + 6 * hours.ravel() + rng.normal(0, 6, 50)

model = LinearRegression().fit(hours, score)
print(f"score ≈ {model.intercept_:.1f} + {model.coef_[0]:.1f} × hours")

plt.scatter(hours, score, label="students")
xs = np.linspace(0, 10, 100).reshape(-1, 1)
plt.plot(xs, model.predict(xs), color="crimson", label="fit")
plt.xlabel("hours studied"); plt.ylabel("score"); plt.legend()
model.score(hours, score)  # R² — the last line's value is shown below
`);

const normalizeOutput = (s) => String(s ?? '').replace(/\r\n/g, '\n').split('\n').map((l) => l.trimEnd()).join('\n').trim();

export default function CodeBlock({ block, allBlocks = [], onUpdate, readOnly = false, blockActions = null, height = null }) {
  const { theme } = useContext(ThemeContext) || {};
  const { confirmAsync } = useDialog();
  const menu = useContextMenu();
  const editorRef = useRef(null);
  const titleRef = useRef(null);
  const [showMore, setShowMore] = useState(false);
  const runRef = useRef(null);
  const [wrap, setWrap] = useState(() => readPref('code_wrap', true));
  const [fontSize, setFontSize] = useState(() => readPref('code_font_size', 14));
  const code = block.content?.text || '';
  const blockTitle = block.content?.title || '';
  const stdin = block.content?.stdin || '';
  const testCases = block.content?.testCases || [];
  const language = block.language || 'javascript';
  const [output, setOutput] = useState('');
  const [error, setError] = useState('');
  const [running, setRunning] = useState(false);
  const [showLangDropdown, setShowLangDropdown] = useState(false);
  const [showLinkDropdown, setShowLinkDropdown] = useState(false);
  const [showPreview, setShowPreview] = useState(false);
  const [showInput, setShowInput] = useState(false);
  const [showTests, setShowTests] = useState(false);
  const [testResults, setTestResults] = useState({}); // { [testId]: { status: 'pass'|'fail'|'error', actual, error } }
  const [runningTests, setRunningTests] = useState(false);
  const [tracing, setTracing] = useState(false);
  const [traceResult, setTraceResult] = useState(null); // { trace, output, error, truncated }
  const [rich, setRich] = useState(null); // plots / tables / last value from in-browser Python
  const [pyStatus, setPyStatus] = useState('');
  const previewRef = useRef(null);
  const rootRef = useRef(null);
  const [exitCode, setExitCode] = useState(null);
  const codeAtRunRef = useRef('');
  const tutorAvailable = useTutorState().available;

  const isWebLang = language === 'html' || language === 'css';
  const supportsStdin = STDIN_LANGUAGES.includes(language);
  const supportsTests = !isWebLang;
  // Python runs on the server, unless it needs the ML libraries (or a
  // dataset from this note) — then in the browser. Overridable per block.
  const runtime = block.content?.runtime || 'auto';
  const datasets = allBlocks.filter((b) => b.type === 'dataset' && b.content?.csv && b.content?.name);
  const datasetFiles = Object.fromEntries(datasets.map((d) => [d.content.name, d.content.csv]));
  const browserPy = language === 'python' && (runtime === 'browser' || (runtime === 'auto' && (BROWSER_PY_IMPORTS.test(code) || datasets.some((d) => code.includes(d.content.name)))));
  const supportsTrace = language === 'python' && !browserPy;

  const compatibleBlocks = allBlocks.filter(b => 
    b.type === 'code' && b.id !== block.id && 
    ((language === 'html' && b.language === 'css') || (language === 'css' && b.language === 'html'))
  );

  const linkedBlock = allBlocks.find(b => b.id === block.content?.linkedBlockId);

  // Monaco can't read CSS variables, so its two themes mirror the app's
  // --surface / --ink-muted values for light and dark.
  const handleEditorWillMount = (monaco) => {
    monaco.editor.defineTheme('note-dark', {
      base: 'vs-dark',
      inherit: true,
      rules: [],
      colors: {
        'editor.background': '#161617',
        'editor.lineHighlightBackground': '#ffffff0a',
        'editorLineNumber.foreground': '#6e6e72',
      }
    });
    monaco.editor.defineTheme('note-light', {
      base: 'vs',
      inherit: true,
      rules: [],
      colors: {
        'editor.background': '#f0f0ee',
        'editor.lineHighlightBackground': '#0000000a',
        'editorLineNumber.foreground': '#8a8a86',
      }
    });
  };

  const handleCodeChange = useCallback((newCode) => {
    onUpdate({ content: { ...block.content, text: newCode } });
  }, [block.content, onUpdate]);

  const handleLanguageChange = useCallback((lang) => {
    // Each language keeps its own draft; a challenge block also has a starter per language.
    onUpdate({ language: lang, content: switchLanguage(block.content, language, lang) });
    setShowLangDropdown(false);
    setOutput('');
    setError('');
    setShowPreview(false);
    setTraceResult(null);
    setTestResults({});
  }, [onUpdate, block.content, language]);

  const handleLinkBlock = (targetBlockId) => {
    onUpdate({ content: { ...block.content, linkedBlockId: targetBlockId } });
    setShowLinkDropdown(false);
  };

  const handleRun = async () => {
    if (isWebLang) {
      setShowPreview(true);
      updatePreview(code, language);
      return;
    }

    if (running && browserPy) { restartBrowserPython(); return; } // Stop

    setRunning(true);
    setOutput('');
    setError('');
    setRich(null);
    setExitCode(null);
    codeAtRunRef.current = code;
    // A challenge block runs inside its hidden harness (includes, parser, main).
    const program = runnableCode(block.content, language, code);

    if (browserPy) {
      try {
        const result = await runPythonInBrowser(program, { files: datasetFiles, stdin, onStatus: setPyStatus });
        setOutput(result.output || '');
        setError(result.error || '');
        setRich(result);
      } finally {
        setPyStatus('');
        setRunning(false);
      }
      return;
    }

    try {
      const result = await executeCode(language, program, stdin);
      setExitCode(result.exitCode ?? null);
      setOutput(result.output || '');
      setError(result.error || '');
    } catch (err) {
      setError(err.message);
    } finally {
      setRunning(false);
    }
  };

  const handleStdinChange = (value) => {
    onUpdate({ content: { ...block.content, stdin: value } });
  };

  const handleVisualize = async () => {
    setTracing(true);
    setTraceResult(null);
    setOutput('');
    setError('');
    try {
      const result = await traceCode(language, runnableCode(block.content, language, code), stdin);
      setTraceResult(result);
    } catch (err) {
      setTraceResult({ trace: [], output: '', error: err.message });
    } finally {
      setTracing(false);
    }
  };

  const genId = () => (crypto.randomUUID ? crypto.randomUUID() : `tc-${Date.now()}-${Math.random().toString(36).slice(2)}`);

  const handleAddTestCase = () => {
    const next = [...testCases, { id: genId(), stdin: '', expected: '' }];
    onUpdate({ content: { ...block.content, testCases: next } });
    setShowTests(true);
  };

  const handleUpdateTestCase = (id, field, value) => {
    const next = testCases.map((tc) => (tc.id === id ? { ...tc, [field]: value } : tc));
    onUpdate({ content: { ...block.content, testCases: next } });
  };

  const handleDeleteTestCase = (id) => {
    onUpdate({ content: { ...block.content, testCases: testCases.filter((tc) => tc.id !== id) } });
    setTestResults((prev) => {
      const next = { ...prev };
      delete next[id];
      return next;
    });
  };

  // All cases go to the server in one request (one rate-limit token, one C++ compile).
  const handleRunTests = async () => {
    if (testCases.length === 0) return;
    setRunningTests(true);
    codeAtRunRef.current = code;
    // A challenge block runs inside its hidden harness (includes, parser, main).
    const program = runnableCode(block.content, language, code);
    setTestResults({});
    try {
      const stdins = testCases.map((tc) => tc.stdin || '');
      const results = browserPy
        ? await runPythonBatchInBrowser(program, stdins, { files: datasetFiles, onStatus: setPyStatus })
        : await executeBatch(language, program, stdins);
      setPyStatus('');
      const next = {};
      testCases.forEach((tc, i) => {
        const r = results[i] || { output: '', error: 'No result returned' };
        const actual = normalizeOutput(r.output);
        if (r.error && !r.output) {
          next[tc.id] = { status: 'error', actual, error: r.error };
        } else if (!normalizeOutput(tc.expected)) {
          next[tc.id] = { status: 'ran', actual };
        } else {
          next[tc.id] = { status: actual === normalizeOutput(tc.expected) ? 'pass' : 'fail', actual, error: r.error || '' };
        }
      });
      setTestResults(next);
    } catch (err) {
      const next = {};
      testCases.forEach((tc) => { next[tc.id] = { status: 'error', actual: '', error: err.message }; });
      setTestResults(next);
    } finally {
      setRunningTests(false);
    }
  };

  const passCount = testCases.filter((tc) => testResults[tc.id]?.status === 'pass').length;

  const buildPreviewHtml = (previewCode, lang) => {
    let htmlCode = '';
    let cssCode = '';

    if (lang === 'html') {
      htmlCode = previewCode;
      if (linkedBlock && linkedBlock.language === 'css') {
        cssCode = linkedBlock.content?.text || '';
      }
    } else if (lang === 'css') {
      cssCode = previewCode;
      if (linkedBlock && linkedBlock.language === 'html') {
        htmlCode = linkedBlock.content?.text || '';
      }
    }

    if (htmlCode) {
      return `<!DOCTYPE html><html><head><style>${cssCode}</style></head><body>${htmlCode}</body></html>`;
    }
    return `<!DOCTYPE html><html><head><style>${cssCode}</style></head><body><div class="preview">Preview content</div></body></html>`;
  };

  const updatePreview = (previewCode, lang) => {
    if (!previewRef.current) return;
    previewRef.current.srcdoc = buildPreviewHtml(previewCode, lang);
  };

  // Pop Out hands the HTML to the /preview route via the URL hash (never sent to a server) instead of a blob: URL,
  // which would inherit this app's origin and bypass the sandboxed iframe.
  const handlePopOut = () => {
    const html = buildPreviewHtml(code, language);
    const url = `${window.location.origin}/preview#${encodeURIComponent(html)}`;
    window.open(url, '_blank', 'noopener,noreferrer');
  };

  // Recomputed every render, so the preview also refreshes when the linked
  // CSS/HTML block changes, not only this block's own code.
  const previewHtml = showPreview && isWebLang ? buildPreviewHtml(code, language) : null;
  useEffect(() => {
    if (previewHtml != null && previewRef.current) previewRef.current.srcdoc = previewHtml;
  }, [previewHtml]);

  const handleCopy = () => navigator.clipboard.writeText(code).catch(() => {});

  const handleInsertBoilerplate = () => {
    const bp = starterFor(block.content, language);
    if (bp) {
      handleCodeChange(bp);
    }
  };

  const langObj = LANGUAGES.find(l => l.value === language) || LANGUAGES[0];

  // Cmd/Ctrl+Enter in the editor runs the code (always the latest handleRun).
  // Cmd/Ctrl+Shift+Enter opens it in the terminal.
  const blockRef = useRef(block);
  useEffect(() => { runRef.current = handleRun; blockRef.current = block; });

  // Upgrade older Daily Challenge blocks (Python-only or long starters) when opened.
  const healedRef = useRef(false);
  const healable = !readOnly && typeof block.content?.text === 'string' && (needsHarness(block.content) || block.content.text.includes('# --- runner: reads the test input from stdin'));
  useEffect(() => {
    if (!healable || healedRef.current) return;
    healedRef.current = true;
    let cancelled = false;
    import('../lib/challenges').then(async ({ needsHeal, healChallengeContent, loadDsa }) => {
      const items = await loadDsa();
      const latest = blockRef.current;
      if (cancelled || !needsHeal(latest.content)) return;
      const next = await healChallengeContent(latest.content, latest.language || 'javascript', items);
      if (!cancelled && next) onUpdate({ content: next });
    }).catch(() => { healedRef.current = false; });
    return () => { cancelled = true; };
  }, [healable, onUpdate]);
  // the tutor: what this block last did, and where things are on screen
  const latestRef = useRef({});
  latestRef.current = { code, language, stdin, testCases, exitCode, error, output, testResults };
  useEffect(() => {
    // Output cleared (or nothing run yet): the tutor shouldn't explain a stale error.
    if (!error && !output && !Object.keys(testResults).length) { clearSignal(block.id); return; }
    const cur = latestRef.current;
    reportSignal(block.id, {
      blockId: block.id,
      language: cur.language,
      error: cur.error,
      output: cur.output,
      exitCode: cur.exitCode,
      stdin: cur.stdin,
      testCases: cur.testCases.map((tc) => ({ id: tc.id, stdin: tc.stdin, expected: tc.expected })),
      testResults: cur.testResults,
      getCode: () => editorRef.current?.getValue() ?? latestRef.current.code,
      codeAtRun: codeAtRunRef.current,
      at: Date.now(),
    });
  }, [error, output, testResults, block.id]);

  useEffect(() => {
    const id = block.id;
    const reduced = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    const rectOf = (el) => {
      if (!el) return null;
      const r = el.getBoundingClientRect();
      return { left: r.left, top: r.top, width: r.width, height: r.height };
    };
    const testRow = (target) => {
      const tid = target.testId ?? target.id;
      if (tid == null) return null;
      return rootRef.current?.querySelector(`[data-tutor-test="${CSS.escape(String(tid))}"]`) || null;
    };
    const unregister = registerAnchor(id, {
      resolve(target = {}) {
        const root = rootRef.current;
        if (!root) return null;
        let rect = null;
        let visible = true;
        const editor = editorRef.current;
        if (target.kind === 'code-line' && editor) {
          const lines = editor.getModel()?.getLineCount() ?? 1;
          const line = Math.min(Math.max(1, Math.trunc(Number(target.line) || 1)), lines);
          const pos = editor.getScrolledVisiblePosition({ lineNumber: line, column: 1 });
          const dom = editor.getDomNode()?.getBoundingClientRect();
          const layout = editor.getLayoutInfo();
          if (pos && dom) {
            rect = { left: dom.left + layout.contentLeft, top: dom.top + pos.top, width: layout.contentWidth, height: pos.height };
            visible = pos.top >= 0 && pos.top + pos.height <= layout.height;
          }
        } else if (target.kind === 'test-row') {
          rect = rectOf(testRow(target));
          if (!rect) return null;
        }
        if (!rect) rect = rectOf(root);
        if (!rect.width || !rect.height) visible = false;
        return { rect, visible };
      },
      reveal(target = {}) {
        const behavior = reduced() ? 'auto' : 'smooth';
        const editor = editorRef.current;
        if (target.kind === 'code-line' && editor) {
          const lines = editor.getModel()?.getLineCount() ?? 1;
          editor.revealLineInCenterIfOutsideViewport(Math.min(Math.max(1, Math.trunc(Number(target.line) || 1)), lines));
        }
        rootRef.current?.scrollIntoView({ block: 'nearest', behavior });
        if (target.kind === 'test-row') {
          setShowTests(true);
          requestAnimationFrame(() => testRow(target)?.scrollIntoView({ block: 'nearest', behavior }));
        }
      },
    });
    return () => { unregister(); clearSignal(id); };
  }, [block.id]);

  // what the student selects in the editor rides along to the tutor panel
  const selCleanupRef = useRef(null);
  const tutorAvailableRef = useRef(tutorAvailable);
  tutorAvailableRef.current = tutorAvailable;
  useEffect(() => {
    const id = block.id;
    return () => { selCleanupRef.current?.(); selCleanupRef.current = null; clearTutorSelection(id); };
  }, [block.id]);

  const handleEditorMount = (editor, monaco) => {
    editorRef.current = editor;
    selCleanupRef.current?.();
    const attach = () => {
      const sel = editor.getSelection();
      const model = editor.getModel();
      if (!sel || !model || sel.isEmpty()) return false;
      const lang = blockRef.current.language || 'javascript';
      const name = LANGUAGES.find((l) => l.value === lang)?.label || lang;
      const startLine = sel.startLineNumber;
      const endLine = sel.endColumn === 1 && sel.endLineNumber > startLine ? sel.endLineNumber - 1 : sel.endLineNumber;
      setTutorSelection({
        kind: 'code', blockId: block.id, language: lang, startLine, endLine,
        text: model.getValueInRange(sel),
        label: endLine > startLine ? `${name} · lines ${startLine}–${endLine}` : `${name} · line ${startLine}`,
      });
      return true;
    };
    let timer = null;
    const selDisposable = editor.onDidChangeCursorSelection(() => {
      clearTimeout(timer);
      timer = setTimeout(() => {
        if (!attach() && editor.hasTextFocus()) clearTutorSelection(block.id);
      }, 150);
    });
    let actionDisposable = null;
    if (tutorAvailableRef.current) {
      actionDisposable = editor.addAction({
        id: 'tutor.explainSelection',
        label: 'Explain selection with Spaxe AI',
        contextMenuGroupId: 'navigation',
        contextMenuOrder: 0,
        precondition: 'editorHasSelection',
        run: () => { if (attach()) openTutor({ prompt: 'Explain this' }); },
      });
    }
    selCleanupRef.current = () => { clearTimeout(timer); selDisposable.dispose(); actionDisposable?.dispose(); };
    editor.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.Enter, () => runRef.current?.());
    editor.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyMod.Shift | monaco.KeyCode.Enter, () => { if (!['html', 'css'].includes(blockRef.current.language)) openBlockInTerminal(blockRef.current); });
  };

  // right-click

  const copyAsMarkdown = () => navigator.clipboard.writeText(`\`\`\`${language === 'c++' ? 'cpp' : language}\n${code}${code.endsWith('\n') ? '' : '\n'}\`\`\`\n`).catch(() => {});
  const downloadFile = () => {
    const base = (blockTitle || (language === 'java' ? 'Main' : 'main')).trim().replace(/[^\w.-]+/g, '_') || 'main';
    const name = /\.[a-z0-9]+$/i.test(base) ? base : `${base}.${FILE_EXT[language] || 'txt'}`;
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([code], { type: 'text/plain' }));
    a.download = name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  };
  // Daily Challenge blocks carry a starter per language: reset one language, or all of them.
  const isChallenge = !!block.content?.starters;
  const resetToStarter = async (all = false) => {
    const ok = await confirmAsync(
      all ? 'Reset every language to its starter?' : `Reset ${langObj.label} to the starter?`,
      all ? 'Your code in every language is replaced by the original starters. Test cases stay.' : `Your ${langObj.label} code is replaced by the original starter. Other languages and test cases stay.`,
    );
    if (!ok) return;
    onUpdate({ content: resetCode(blockRef.current.content, language, { all }) });
    setOutput('');
    setError('');
    setTestResults({});
  };
  const replaceWithBoilerplate = async () => {
    if (code.trim() && !(await confirmAsync('Replace with the starter code?', `The ${langObj.label} starter replaces what's in this block (Cmd/Ctrl+Z in the editor undoes it).`))) return;
    handleInsertBoilerplate();
  };
  const toggleWrap = () => setWrap((w) => { writePref('code_wrap', !w); return !w; });
  const chooseSize = (n) => { setFontSize(n); writePref('code_font_size', n); };

  const onContextMenu = (e) => {
    if (inTextField(e)) return; // stdin, test cases, the title: the browser's own menu
    // Same entries wherever you right-click on the block; the editing ones
    // act on the code editor (the selection, or the cursor's line).
    menu.open(e, [
      ...editorMenuItems(makeEditorActions(() => editorRef.current), { readOnly, formattable: FORMATTABLE.includes(language) }),
      '-',
      { label: isWebLang ? 'Show preview' : running ? 'Running…' : 'Run', icon: Play, shortcut: 'Mod+Enter', disabled: running, onSelect: handleRun },
      !readOnly && { label: 'Run tests', icon: FlaskConical, disabled: !supportsTests || !testCases.length || runningTests, onSelect: () => { setShowTests(true); handleRunTests(); } },
      !readOnly && { label: 'Visualize step by step (Python)', icon: Eye, disabled: !supportsTrace || tracing, onSelect: handleVisualize },
      { label: 'Clear output', icon: Eraser, disabled: !(output || error || rich), onSelect: () => { setOutput(''); setError(''); setRich(null); } },
      !isWebLang && { label: 'Open in terminal', icon: SquareTerminal, shortcut: 'Mod+Shift+Enter', onSelect: () => openBlockInTerminal(block) },
      language === 'python' && !readOnly && { label: 'Python runs', icon: Cpu, submenu: [
        { label: 'Automatically (browser for ML libraries)', checked: runtime === 'auto' ? true : undefined, onSelect: () => onUpdate({ content: { ...block.content, runtime: 'auto' } }) },
        { label: 'On the server', checked: runtime === 'server' ? true : undefined, onSelect: () => onUpdate({ content: { ...block.content, runtime: 'server' } }) },
        { label: 'In the browser (NumPy, pandas, scikit-learn, matplotlib)', checked: runtime === 'browser' ? true : undefined, onSelect: () => onUpdate({ content: { ...block.content, runtime: 'browser' } }) },
      ] },
      language === 'python' && !readOnly && { label: 'Insert an ML example', icon: Sparkles, onSelect: async () => {
        if (code.trim() && !(await confirmAsync('Replace with an ML example?', 'The example replaces what’s in this block (Cmd/Ctrl+Z in the editor undoes it).'))) return;
        handleCodeChange(mlStarter(datasets[0]?.content.name));
      } },
      language === 'python' && browserPy && { label: 'Restart Python (clear variables)', icon: RotateCcw, onSelect: () => { restartBrowserPython(); setPyStatus(''); } },
      '-',
      { label: 'Copy all code', icon: Copy, onSelect: handleCopy },
      { label: 'Copy as Markdown', icon: FileCode, onSelect: copyAsMarkdown },
      { label: `Download as .${FILE_EXT[language] || 'txt'}`, icon: FileDown, onSelect: downloadFile },
      '-',
      !readOnly && { label: 'Language', icon: Languages, submenu: LANGUAGES.map((l) => ({ label: l.label, swatch: l.color, onSelect: () => { if (l.value !== language) handleLanguageChange(l.value); }, checked: l.value === language ? true : undefined })) },
      { label: 'Program input (stdin)', checked: showInput && supportsStdin, disabled: !supportsStdin, onSelect: () => setShowInput((v) => !v) },
      { label: 'Test cases', checked: showTests && supportsTests, disabled: !supportsTests, onSelect: () => setShowTests((v) => !v) },
      !readOnly && { label: 'Add test case', icon: Plus, disabled: !supportsTests, onSelect: handleAddTestCase },
      '-',
      { label: 'Word wrap', checked: wrap, icon: WrapText, onSelect: toggleWrap },
      { label: 'Text size', icon: ALargeSmall, submenu: CODE_SIZES.map((n) => ({ label: `${n}px`, checked: fontSize === n ? true : undefined, onSelect: () => chooseSize(n) })) },
      !readOnly && isChallenge && { label: `Reset ${langObj.label} to starter`, icon: RotateCcw, onSelect: () => resetToStarter(false) },
      !readOnly && isChallenge && { label: 'Reset all languages', icon: RotateCcw, onSelect: () => resetToStarter(true) },
      !readOnly && !isChallenge && { label: 'Replace with starter code', disabled: !starterFor(block.content, language), icon: FileCode, onSelect: replaceWithBoilerplate },
      !readOnly && { label: 'Rename block', icon: TextCursorInput, onSelect: () => titleRef.current?.focus() },
      ...blockMenuItems(blockActions),
    ]);
  };

  return (
    <div ref={rootRef} onContextMenu={onContextMenu} className="cq rounded-xl border border-app-border bg-surface group transition-colors duration-200 ease-axis hover:border-app-border-strong focus-within:border-accent/45 flex flex-col">
      {/* Header */}
      <div className="flex items-center justify-between gap-2 px-3 py-2 bg-surface-bg border-b border-app-border rounded-t-xl">
        <div className="flex min-w-0 flex-1 items-center gap-2">
          {/* Language Selector */}
          <div className="relative shrink-0">
            <button
              onClick={() => !readOnly && setShowLangDropdown(!showLangDropdown)}
              className={`flex items-center gap-1.5 text-xs font-medium px-2 py-1 rounded-md transition-colors ${readOnly ? 'cursor-default' : 'hover:bg-surface-hover'}`}
              style={{ color: langObj.color }}
            >
              <div className="w-2 h-2 rounded-full" style={{ background: langObj.color }} />
              {langObj.label}
              {!readOnly && <ChevronDown size={10} />}
            </button>
            {showLangDropdown && (
              <>
                <div className="fixed inset-0 z-40" onClick={() => setShowLangDropdown(false)} />
                <div className="absolute top-full left-0 mt-1 bg-surface-hover border border-app-border-strong rounded-lg shadow-2xl py-1 z-50 min-w-[120px] max-h-60 overflow-y-auto custom-scrollbar">
                  {LANGUAGES.map(l => (
                    <button
                      key={l.value}
                      onClick={() => handleLanguageChange(l.value)}
                      className="w-full px-3 py-1.5 text-xs text-left hover:bg-surface-hover flex items-center gap-2 transition-colors"
                      style={{ color: language === l.value ? l.color : '#9ca3af' }}
                    >
                      <div className="w-2 h-2 rounded-full" style={{ background: l.color }} />
                      {l.label}
                    </button>
                  ))}
                </div>
              </>
            )}
          </div>

          {readOnly ? (
            blockTitle ? <span className="min-w-0 truncate text-xs text-ink-soft ml-2">{blockTitle}</span> : null
          ) : (
            <input
              ref={titleRef}
              type="text"
              placeholder="Name this block..."
              value={blockTitle}
              onChange={(e) => onUpdate({ content: { ...block.content, title: e.target.value } })}
              className="bg-transparent border-none outline-none text-xs text-ink-soft placeholder:text-ink-muted ml-2 w-32 min-w-0 flex-1 max-w-[16rem] truncate focus:text-ink transition-colors"
            />
          )}
        </div>

        <div className="flex shrink-0 items-center gap-1">
          {isWebLang && compatibleBlocks.length > 0 && (
            <div className="blk-extra relative">
              <button
                onClick={() => !readOnly && setShowLinkDropdown(!showLinkDropdown)}
                title="Link to block"
                className={`flex items-center gap-1 px-2 py-1 text-[10px] uppercase tracking-wider font-bold rounded transition-colors ${linkedBlock ? 'text-primary bg-primary/10' : 'text-ink-muted hover:text-ink hover:bg-surface-hover'} ${readOnly ? 'cursor-default' : ''}`}
              >
                <Link size={12} />
                <span className="blk-label">{linkedBlock ? 'Linked' : 'Link'}</span>
              </button>
              {showLinkDropdown && (
                <>
                  <div className="fixed inset-0 z-40" onClick={() => setShowLinkDropdown(false)} />
                  <div className="absolute top-full right-0 mt-1 bg-surface-hover border border-app-border-strong rounded-lg shadow-2xl py-1 z-50 min-w-[200px] max-h-60 overflow-y-auto custom-scrollbar">
                    <button
                      onClick={() => handleLinkBlock(null)}
                      className="w-full px-3 py-1.5 text-xs text-left hover:bg-surface-sunk flex items-center gap-2 transition-colors text-ink-soft"
                    >
                      None
                    </button>
                    {compatibleBlocks.map(b => (
                      <button
                        key={b.id}
                        onClick={() => handleLinkBlock(b.id)}
                        className="w-full px-3 py-1.5 text-xs text-left hover:bg-surface-sunk flex flex-col gap-0.5 transition-colors"
                      >
                        <span style={{ color: LANGUAGES.find(l => l.value === b.language)?.color }}>{b.language.toUpperCase()}</span>
                        <span className="text-ink-soft truncate w-full">
                          {b.content?.title || b.content?.text?.slice(0, 30) || 'Empty block'}
                        </span>
                      </button>
                    ))}
                  </div>
                </>
              )}
            </div>
          )}
          {browserPy && (
            <span title={`Runs in your browser with NumPy, pandas, scikit-learn and matplotlib${datasets.length ? ` · datasets here: ${datasets.map((d) => d.content.name).join(', ')}` : ''}. Variables carry over between Python blocks on this page.`}
              className="blk-extra flex items-center gap-1 rounded px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wider text-primary bg-primary/10">
              <Cpu size={11} /> <span className="blk-label">In browser · ML</span>
            </span>
          )}
          {!readOnly && isChallenge && (
            <button
              onClick={() => resetToStarter(false)}
              title={`Reset ${langObj.label} to the starter (right-click the block to reset every language)`}
              className="blk-extra flex items-center gap-1 px-2 py-1 text-[10px] uppercase tracking-wider font-bold text-ink-muted hover:text-ink hover:bg-surface-hover rounded transition-colors"
            >
              <RotateCcw size={11} /> <span className="blk-label">Reset</span>
            </button>
          )}
          {!readOnly && !isChallenge && (
            <button
              onClick={handleInsertBoilerplate}
              title="Insert Boilerplate"
              aria-label="Insert Boilerplate"
              className="blk-extra flex items-center gap-1 px-2 py-1 text-[10px] uppercase tracking-wider font-bold text-ink-muted hover:text-ink hover:bg-surface-hover rounded transition-colors"
            >
              <FileCode size={12} className="shrink-0" />
              <span className="blk-label">Boilerplate</span>
            </button>
          )}
          {supportsStdin && (
            <button
              onClick={() => setShowInput(!showInput)}
              title="Program input (stdin)"
              className={`blk-extra flex items-center gap-1 px-2 py-1 text-[10px] uppercase tracking-wider font-bold rounded transition-colors ${showInput || stdin ? 'text-primary bg-primary/10' : 'text-ink-muted hover:text-ink hover:bg-surface-hover'}`}
            >
              <Terminal size={12} />
              <span className="blk-label">Input</span>
            </button>
          )}
          {supportsTests && (
            <button
              onClick={() => setShowTests(!showTests)}
              title="Test cases"
              className={`blk-extra flex items-center gap-1 px-2 py-1 text-[10px] uppercase tracking-wider font-bold rounded transition-colors ${showTests || testCases.length > 0 ? 'text-primary bg-primary/10' : 'text-ink-muted hover:text-ink hover:bg-surface-hover'}`}
            >
              <ListChecks size={12} />
              <span className="blk-label">Tests{testCases.length > 0 ? ` (${testCases.length})` : ''}</span>
            </button>
          )}
          {supportsTrace && !readOnly && (
            <button
              onClick={handleVisualize}
              disabled={tracing}
              title="Trace this code's variables, line by line"
              className="blk-extra flex items-center gap-1 px-2 py-1 text-[10px] uppercase tracking-wider font-bold rounded transition-colors text-ink-muted hover:text-ink hover:bg-surface-hover disabled:opacity-50"
            >
              {tracing ? <Loader2 size={12} className="animate-spin" /> : <Eye size={12} />}
              <span className="blk-label">Visualize</span>
            </button>
          )}
          <CopyButton text={code} label={<span className="blk-label">Copy</span>} title="Copy all the code in this block" />
          {!isWebLang && (
            <button
              type="button"
              onClick={() => openBlockInTerminal(block)}
              aria-label="Open in terminal"
              title="Open in terminal — the code becomes a file in ~/notes, and runs there (⌘⇧Enter)"
              className="flex shrink-0 items-center justify-center rounded p-1.5 text-ink-muted transition-colors hover:bg-surface-hover hover:text-ink"
            >
              <SquareTerminal size={13} aria-hidden="true" />
            </button>
          )}
          {/* Narrow blocks (< 380px): the less-used controls move here. */}
          <div className="blk-more relative">
            <button type="button" onClick={() => setShowMore((v) => !v)} aria-label="More block actions" aria-haspopup="menu" aria-expanded={showMore} title="More"
              className="flex shrink-0 items-center justify-center rounded p-1.5 text-ink-muted transition-colors hover:bg-surface-hover hover:text-ink">
              <MoreHorizontal size={14} aria-hidden="true" />
            </button>
            {showMore && (
              <>
                <div className="fixed inset-0 z-40" onClick={() => setShowMore(false)} />
                <div role="menu" className="absolute top-full right-0 mt-1 bg-surface-hover border border-app-border-strong rounded-lg shadow-2xl py-1 z-50 min-w-[170px] max-w-[min(260px,80vw)] max-h-60 overflow-y-auto custom-scrollbar">
                  {[
                    !readOnly && isChallenge && { label: 'Reset to starter', icon: RotateCcw, run: () => resetToStarter(false) },
                    !readOnly && !isChallenge && { label: 'Insert boilerplate', icon: FileCode, run: handleInsertBoilerplate },
                    supportsStdin && { label: 'Program input', icon: Terminal, run: () => setShowInput(!showInput) },
                    supportsTests && { label: `Tests${testCases.length > 0 ? ` (${testCases.length})` : ''}`, icon: ListChecks, run: () => setShowTests(!showTests) },
                    supportsTrace && !readOnly && { label: 'Visualize', icon: Eye, disabled: tracing, run: handleVisualize },
                    ...(isWebLang && !readOnly ? [{ label: 'Link: none', icon: Link, run: () => handleLinkBlock(null) },
                      ...compatibleBlocks.map((b) => ({ label: `Link: ${b.content?.title || b.language}`, icon: Link, run: () => handleLinkBlock(b.id) }))] : []),
                  ].filter(Boolean).map((it) => (
                    <button key={it.label} role="menuitem" disabled={it.disabled} onClick={() => { setShowMore(false); it.run(); }}
                      className="flex w-full items-center gap-2 px-3 py-1.5 text-left text-xs text-ink-soft transition-colors hover:bg-surface-sunk disabled:opacity-50">
                      <it.icon size={12} className="shrink-0" /> <span className="truncate">{it.label}</span>
                    </button>
                  ))}
                </div>
              </>
            )}
          </div>
          <button
            onClick={handleRun}
            disabled={running && !browserPy}
            title={running && browserPy ? 'Stop (restarts Python)' : undefined}
            aria-label={isWebLang ? 'Preview' : running && browserPy ? 'Stop' : 'Run'}
            className={`flex shrink-0 items-center gap-1.5 px-3 py-1 text-xs font-medium rounded-md transition-colors disabled:opacity-50 ${running && browserPy ? 'bg-red-500/15 text-danger hover:bg-red-500/25' : 'bg-primary text-accent-ink hover:bg-primary/85'}`}
          >
            {running && browserPy ? <Square size={12} /> : running ? <Loader2 size={12} className="animate-spin" /> : <Play size={12} />}
            {isWebLang ? 'Preview' : running && browserPy ? 'Stop' : 'Run'}
          </button>
        </div>
      </div>

      {/* Code Editor */}
      <div data-resize-area className={`relative w-full border-t border-app-border ${(!output && !error && !(showPreview && isWebLang) && !(showInput && supportsStdin)) ? 'rounded-b-xl overflow-hidden' : ''}`} style={{ height: (height || Math.max(120, Math.min(600, (code.split('\n').length * Math.round(fontSize * 1.5)) + 24))) + 'px' }}>
        <Editor
          height="100%"
          language={language === 'c++' ? 'cpp' : language}
          theme={theme === 'light' ? 'note-light' : 'note-dark'}
          beforeMount={handleEditorWillMount}
          onMount={handleEditorMount}
          value={code}
          onChange={(value) => handleCodeChange(value || '')}
          options={{
            minimap: { enabled: false },
            fontSize,
            fontFamily: 'monospace',
            scrollBeyondLastLine: false,
            padding: { top: 12, bottom: 12 },
            automaticLayout: true,
            lineNumbersMinChars: 3,
            folding: false,
            contextmenu: false,
            wordWrap: wrap ? 'on' : 'off',
            readOnly: readOnly
          }}
        />
      </div>

      {/* Program Input (stdin) */}
      {showInput && supportsStdin && (
        <div className={`border-t border-app-border ${(!output && !error) ? 'rounded-b-xl overflow-hidden' : ''}`}>
          <div className="flex items-center px-3 py-1.5 bg-sidebar-bg">
            <span className="text-[10px] font-bold text-ink-muted uppercase tracking-wider">Input (stdin)</span>
          </div>
          <textarea
            value={stdin}
            onChange={(e) => !readOnly && handleStdinChange(e.target.value)}
            readOnly={readOnly}
            placeholder="Typed on stdin when the program runs, one value per line..."
            className="w-full bg-transparent px-3 py-2 text-xs font-mono text-ink-soft placeholder:text-ink-muted outline-none resize-y min-h-[60px] max-h-40"
          />
        </div>
      )}

      {/* Test Cases */}
      {showTests && supportsTests && (
        <div className="border-t border-app-border">
          <div className="flex items-center justify-between px-3 py-1.5 bg-sidebar-bg">
            <span className="text-[10px] font-bold text-ink-muted uppercase tracking-wider">
              Test cases{testCases.length > 0 ? ` · ${passCount}/${testCases.length} passed` : ''}
            </span>
            {!readOnly && testCases.length > 0 && (
              <button
                onClick={handleRunTests}
                disabled={runningTests}
                className="flex items-center gap-1 text-[10px] font-bold text-primary hover:text-ink transition-colors disabled:opacity-50"
              >
                {runningTests ? <Loader2 size={11} className="animate-spin" /> : <Play size={11} />}
                Run all
              </button>
            )}
          </div>

          {testCases.length === 0 ? (
            <p className="px-3 py-3 text-xs text-ink-muted">No test cases yet.</p>
          ) : (
            <div className="divide-y divide-divider">
              {testCases.map((tc, i) => {
                const result = testResults[tc.id];
                return (
                  <div key={tc.id} data-tutor-test={tc.id} className="px-3 py-2 flex gap-2">
                    <div className="flex-1 grid grid-cols-2 gap-2 min-w-0">
                      <div>
                        <label className="text-[9px] text-ink-muted uppercase tracking-wider">Case {i + 1} · stdin</label>
                        <textarea
                          value={tc.stdin}
                          onChange={(e) => handleUpdateTestCase(tc.id, 'stdin', e.target.value)}
                          readOnly={readOnly}
                          placeholder="Program input..."
                          className="w-full bg-surface-sunk border border-app-border rounded px-2 py-1 text-[11px] font-mono text-ink-soft placeholder:text-ink-muted outline-none resize-y min-h-[44px]"
                        />
                      </div>
                      <div>
                        <label className="text-[9px] text-ink-muted uppercase tracking-wider">Expected output</label>
                        <textarea
                          value={tc.expected}
                          onChange={(e) => handleUpdateTestCase(tc.id, 'expected', e.target.value)}
                          readOnly={readOnly}
                          placeholder="Expected stdout..."
                          className="w-full bg-surface-sunk border border-app-border rounded px-2 py-1 text-[11px] font-mono text-ink-soft placeholder:text-ink-muted outline-none resize-y min-h-[44px]"
                        />
                      </div>
                    </div>
                    <div className="flex flex-col items-center justify-center gap-1 w-16 shrink-0">
                      {result && (
                        <span className={`text-[9px] font-bold uppercase tracking-wider ${result.status === 'pass' ? 'text-green-600 dark:text-green-400' : result.status === 'ran' ? 'text-ink-muted' : 'text-danger'}`}>
                          {result.status}
                        </span>
                      )}
                      {tutorAvailable && (result?.status === 'fail' || result?.status === 'error') && (
                        <button
                          type="button"
                          onClick={() => openTutor({ skill: 'test', blockId: block.id, testId: tc.id })}
                          aria-label={`Ask Spaxe AI why case ${i + 1} failed`}
                          className="flex items-center gap-1 text-[10px] font-bold text-primary hover:text-ink transition-colors"
                        >
                          <GraduationCap size={11} aria-hidden="true" /> Why?
                        </button>
                      )}
                      {!readOnly && (
                        <button onClick={() => handleDeleteTestCase(tc.id)} className="p-1 text-ink-muted hover:text-danger transition-colors" title="Delete test case">
                          <Trash2 size={12} />
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          {Object.entries(testResults).some(([, r]) => r.status !== 'pass') && (
            <div className="px-3 py-2 border-t border-app-border space-y-1">
              {testCases.map((tc, i) => {
                const result = testResults[tc.id];
                if (!result || result.status === 'pass') return null;
                return (
                  <div key={tc.id} className="text-[10px] font-mono">
                    <span className={result.status === 'ran' ? 'text-ink-muted' : 'text-danger'}>Case {i + 1} {result.status === 'error' ? 'errored' : result.status === 'ran' ? 'output (no expected value set)' : 'failed'}:</span>{' '}
                    <span className="text-ink-soft break-all">{result.error || `got "${result.actual}"`}</span>
                  </div>
                );
              })}
            </div>
          )}

          {!readOnly && (
            <button
              onClick={handleAddTestCase}
              className="w-full flex items-center justify-center gap-1.5 px-3 py-2 text-[10px] font-bold text-ink-muted hover:text-primary hover:bg-surface-hover transition-colors border-t border-app-border"
            >
              <Plus size={12} /> Add test case
            </button>
          )}
        </div>
      )}

      {/* Execution trace */}
      {(tracing || traceResult) && supportsTrace && (
        tracing ? (
          <div className="border-t border-app-border px-3 py-4 flex items-center gap-2 text-xs text-ink-muted">
            <Loader2 size={14} className="animate-spin" /> Tracing execution…
          </div>
        ) : (
          <TraceViewer
            code={code}
            trace={traceResult.trace}
            output={traceResult.output}
            error={traceResult.error}
            truncated={traceResult.truncated}
            onClose={() => setTraceResult(null)}
          />
        )
      )}

      {/* Output Panel */}
      {pyStatus && (
        <div className="flex items-center gap-2 border-t border-app-border px-3 py-2 text-xs text-ink-muted" role="status">
          <Loader2 size={13} className="animate-spin" /> {pyStatus}
        </div>
      )}
      {(output || error || rich) && !isWebLang && (
        <div className="border-t border-app-border rounded-b-xl overflow-hidden">
          <div className="flex items-center justify-between px-3 py-1.5 bg-sidebar-bg">
            <span className="text-[10px] font-bold text-ink-muted uppercase tracking-wider">Output</span>
            {tutorAvailable && error && !running && (
              <button
                type="button"
                onClick={() => openTutor({ skill: 'error', blockId: block.id })}
                aria-label="Ask Spaxe AI to explain this error"
                className="flex items-center gap-1 text-[10px] font-bold text-primary hover:text-ink transition-colors"
              >
                <GraduationCap size={11} aria-hidden="true" /> Explain
              </button>
            )}
          </div>
          {rich ? (
            <>
              {output && <pre className="px-3 pt-3 text-xs font-mono max-h-48 overflow-auto text-green-600 dark:text-green-400 whitespace-pre-wrap">{output}</pre>}
              {error && <pre className="px-3 pt-3 text-xs font-mono max-h-48 overflow-auto text-danger whitespace-pre-wrap">{error}</pre>}
              <RichOutput result={rich} />
              {!output && !error && !rich.images?.length && !rich.tables?.length && !rich.texts?.length && !rich.repr && <p className="px-3 py-3 text-xs text-ink-muted">No output</p>}
            </>
          ) : (
            <pre className={`px-3 py-3 text-xs font-mono max-h-48 overflow-auto ${error ? 'text-danger' : 'text-green-600 dark:text-green-400'}`}>
              {error || output || 'No output'}
            </pre>
          )}
        </div>
      )}

      {/* HTML/CSS Preview */}
      {showPreview && isWebLang && (
        <div className="border-t border-app-border rounded-b-xl overflow-hidden">
          <div className="flex items-center justify-between px-3 py-1.5 bg-sidebar-bg">
            <span className="text-[10px] font-bold text-ink-muted uppercase tracking-wider">Preview</span>
            <div className="flex items-center gap-2">
              <button
                onClick={handlePopOut}
                className="flex items-center gap-1 text-ink-muted hover:text-primary text-[10px] transition-colors"
                title="Open in new window"
              >
                <ExternalLink size={11} /> Pop Out
              </button>
              <button onClick={() => setShowPreview(false)} className="text-ink-muted hover:text-ink text-xs transition-colors">Hide</button>
            </div>
          </div>
          <div className="bg-white rounded-b-lg mx-2 mb-2 overflow-hidden">
            <iframe
              ref={previewRef}
              className="w-full border-0"
              style={{ height: '250px' }}
              sandbox="allow-scripts"
              title="HTML/CSS Preview"
            />
          </div>
        </div>
      )}
      {menu.element}
    </div>
  );
}
