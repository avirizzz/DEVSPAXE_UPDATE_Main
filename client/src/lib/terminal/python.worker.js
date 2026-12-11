/* global loadPyodide, importScripts */
// The terminal's Python (Pyodide — real CPython compiled to WebAssembly).
// Unlike the notes' Python (pyodide.worker.js) it talks like a terminal
// program: output streams as it's printed, input() waits for you to type
// (the worker sleeps on a SharedArrayBuffer until the page hands it a line),
// and Ctrl+C raises KeyboardInterrupt through Pyodide's interrupt buffer.
//
// in:  { type: 'init', stdin: SAB|null, interrupt: SAB|null }
//      { id, type: 'run', mode: 'file'|'code'|'module', target, argv, cwd, files: [[path, bytes]], stdinText }
//      { id, type: 'repl-start', cwd, files } · { id, type: 'repl', line } · { id, type: 'pip', args }
// out: { id, type: 'out'|'err', text } · { id, type: 'status', text } · { id, type: 'stdin' }
//      { id, type: 'done', code, files: [[path, bytes]], banner?, more? }

const INDEX_URL = 'https://cdn.jsdelivr.net/pyodide/v0.29.5/full/';

const SETUP = `
import sys, os, runpy, traceback, code as _code
os.environ["MPLBACKEND"] = "AGG"

def _term_tb(e):
    tb = e.__traceback__
    while tb is not None and (tb.tb_frame.f_code.co_filename.startswith("<frozen") or "runpy" in tb.tb_frame.f_code.co_filename or tb.tb_frame.f_code.co_filename == "<exec>"):
        tb = tb.tb_next
    traceback.print_exception(type(e), e, tb)

_term_figs = [0]
def _term_save_figures():
    if "matplotlib.pyplot" not in sys.modules:
        return
    import matplotlib.pyplot as plt
    for num in plt.get_fignums():
        _term_figs[0] += 1
        name = f"figure_{_term_figs[0]}.png"
        plt.figure(num).savefig(name, dpi=110, bbox_inches="tight")
        print(f"(plot saved as {name} — open it from the Files panel)")
    plt.close("all")

def _term_run(mode, target, argv):
    sys.argv = list(argv)
    here = None
    try:
        if mode == "file":
            here = os.path.dirname(os.path.abspath(target))
            sys.path.insert(0, here)
            runpy.run_path(target, run_name="__main__")
        elif mode == "module":
            runpy.run_module(target, run_name="__main__", alter_sys=True)
        else:
            exec(compile(target, "<string>", "exec"), {"__name__": "__main__"})
        return 0
    except SystemExit as e:
        c = e.code
        if c is None:
            return 0
        if isinstance(c, int):
            return c
        print(c, file=sys.stderr)
        return 1
    except KeyboardInterrupt:
        print("\\nKeyboardInterrupt", file=sys.stderr)
        return 130
    except BaseException as e:
        _term_tb(e)
        return 1
    finally:
        try:
            _term_save_figures()
        except Exception:
            pass
        sys.stdout.flush()
        sys.stderr.flush()
        if here and sys.path and sys.path[0] == here:
            sys.path.pop(0)

class _TermQuitter:
    def __init__(self, name):
        self.name = name
    def __repr__(self):
        return f"Use {self.name}() or Ctrl-D (i.e. EOF) to exit"
    def __call__(self, code=None):
        raise SystemExit(code)

import builtins as _builtins
for _n in ("exit", "quit"):
    if not hasattr(_builtins, _n):
        setattr(_builtins, _n, _TermQuitter(_n))

_term_console = None
def _term_repl_start():
    global _term_console
    _term_console = _code.InteractiveConsole({"__name__": "__main__", "exit": _TermQuitter("exit"), "quit": _TermQuitter("quit")})
    return f"Python {sys.version.split()[0]} (Pyodide, running in your browser) on linux\\nType \\"help\\", \\"copyright\\", \\"credits\\" or \\"license\\" for more information."

def _term_repl_push(line):
    try:
        more = _term_console.push(line)
    except SystemExit:
        return 2
    except KeyboardInterrupt:
        _term_console.resetbuffer()
        print("\\nKeyboardInterrupt", file=sys.stderr)
        return 0
    finally:
        sys.stdout.flush()
        sys.stderr.flush()
    try:
        _term_save_figures()
    except Exception:
        pass
    return 1 if more else 0
`;

let pyodide = null;
let booting = null;
let stdinCtl = null; // Int32Array [state, length]
let stdinData = null; // Uint8Array
let interrupt = null;
let job = null; // the id output belongs to
let pipedLines = null; // stdin from a pipe: lines, or null for the keyboard
const sent = new Map(); // path → bytes we wrote, to spot what the program changed

const post = (m) => self.postMessage(m);

// output: buffered briefly so a print loop doesn't send a message per line
const outBuf = { out: '', err: '' };
let lastFlush = 0;
const decoders = { out: new TextDecoder(), err: new TextDecoder() };
function flush() {
  for (const k of ['out', 'err']) if (outBuf[k]) { post({ id: job, type: k, text: outBuf[k] }); outBuf[k] = ''; }
  lastFlush = performance.now();
}
const writer = (k) => (bytes) => {
  outBuf[k] += decoders[k].decode(bytes, { stream: true });
  if (outBuf.out.length + outBuf.err.length > 8192 || performance.now() - lastFlush > 30) flush();
  return bytes.length;
};

function readStdin() {
  if (pipedLines) return pipedLines.length ? pipedLines.shift() : undefined;
  flush();
  if (!stdinCtl) {
    post({ id: job, type: 'err', text: '(this page can’t pass typing to Python — input() gets end-of-file)\n' });
    return undefined;
  }
  Atomics.store(stdinCtl, 0, 0);
  post({ id: job, type: 'stdin' });
  Atomics.wait(stdinCtl, 0, 0);
  const len = stdinCtl[1];
  Atomics.store(stdinCtl, 0, 0);
  if (len < 0) return undefined; // Ctrl+D
  return new TextDecoder().decode(stdinData.slice(0, len));
}

async function boot() {
  if (pyodide) return pyodide;
  if (!booting) {
    booting = (async () => {
      post({ id: job, type: 'status', text: 'Starting Python… (downloaded once, then cached)' });
      importScripts(`${INDEX_URL}pyodide.js`);
      const py = await loadPyodide({ indexURL: INDEX_URL });
      py.runPython(SETUP);
      py.setStdout({ write: writer('out'), isatty: true });
      py.setStderr({ write: writer('err'), isatty: true });
      py.setStdin({ stdin: readStdin, isatty: true });
      if (interrupt) py.setInterruptBuffer(interrupt);
      return py;
    })();
  }
  pyodide = await booting;
  return pyodide;
}

function writeFiles(py, files = []) {
  for (const [path, bytes] of files) {
    try {
      py.FS.mkdirTree(path.slice(0, path.lastIndexOf('/')) || '/');
      py.FS.writeFile(path, bytes);
      sent.set(path, bytes);
    } catch { /* odd name — skip */ }
  }
}

// files under `dir` that are new or different from what we wrote
function changedFiles(py, dir) {
  const out = [];
  const walk = (d, depth) => {
    if (depth > 6 || out.length > 200) return;
    let names;
    try { names = py.FS.readdir(d); } catch { return; }
    for (const name of names) {
      if (name === '.' || name === '..' || name === '__pycache__' || name === 'node_modules') continue;
      const p = `${d === '/' ? '' : d}/${name}`;
      let st;
      try { st = py.FS.stat(p); } catch { continue; }
      if (py.FS.isDir(st.mode)) { walk(p, depth + 1); continue; }
      if (st.size > 5_000_000) continue;
      const bytes = py.FS.readFile(p);
      const before = sent.get(p);
      if (before && before.length === bytes.length && before.every((b, i) => b === bytes[i])) continue;
      sent.set(p, bytes);
      out.push([p, bytes]);
    }
  };
  walk(dir, 0);
  return out;
}

async function loadImports(py, code) {
  await py.loadPackagesFromImports(code, {
    messageCallback: (m) => { if (/^Loading /.test(m)) post({ id: job, type: 'status', text: m.replace(/^Loading /, 'Installing ') }); },
    errorCallback: () => {},
  });
}

self.onmessage = async ({ data }) => {
  if (data.type === 'init') {
    if (data.stdin) { stdinCtl = new Int32Array(data.stdin, 0, 2); stdinData = new Uint8Array(data.stdin, 8); }
    if (data.interrupt) interrupt = new Int32Array(data.interrupt);
    return;
  }
  job = data.id;
  try {
    const py = await boot();
    if (interrupt) interrupt[0] = 0;
    if (data.type === 'run') {
      writeFiles(py, data.files);
      py.FS.mkdirTree(data.cwd);
      py.FS.chdir(data.cwd);
      pipedLines = data.stdinText != null ? data.stdinText.split('\n') : null;
      if (pipedLines && pipedLines[pipedLines.length - 1] === '') pipedLines.pop();
      const source = data.mode === 'file' ? new TextDecoder().decode(py.FS.readFile(data.target)) : data.mode === 'code' ? data.target : `import ${data.target}`;
      await loadImports(py, source);
      const run = py.globals.get('_term_run');
      const code = run(data.mode, data.target, py.toPy(data.argv));
      run.destroy();
      flush();
      post({ id: job, type: 'done', code, files: changedFiles(py, data.cwd) });
    } else if (data.type === 'repl-start') {
      writeFiles(py, data.files);
      py.FS.mkdirTree(data.cwd);
      py.FS.chdir(data.cwd);
      pipedLines = null;
      const start = py.globals.get('_term_repl_start');
      const banner = start();
      start.destroy();
      post({ id: job, type: 'done', code: 0, banner, files: [] });
    } else if (data.type === 'repl' && data.reset) {
      py.runPython('_term_console.resetbuffer() if _term_console else None');
      post({ id: job, type: 'done', code: 0, files: [] });
    } else if (data.type === 'repl') {
      await loadImports(py, data.line);
      const push = py.globals.get('_term_repl_push');
      const r = push(data.line);
      push.destroy();
      flush();
      post({ id: job, type: 'done', code: r === 2 ? 1 : 0, more: r === 1, exit: r === 2, files: data.cwd ? changedFiles(py, data.cwd) : [] });
    } else if (data.type === 'pip') {
      const [cmd, ...rest] = data.args;
      const pkgs = rest.filter((a) => !a.startsWith('-'));
      await py.loadPackage('micropip', { messageCallback: () => {} });
      const micropip = py.pyimport('micropip');
      let code = 0;
      if (cmd === 'install' && pkgs.length) {
        for (const p of pkgs) {
          post({ id: job, type: 'out', text: `Collecting ${p}\n` });
          try { await micropip.install(p); post({ id: job, type: 'out', text: `Successfully installed ${p}\n` }); }
          catch (e) { code = 1; post({ id: job, type: 'err', text: `ERROR: Could not install ${p}: ${String(e.message || e).split('\n').filter(Boolean).pop()}\n(only pure-Python packages and the ones Pyodide ships — numpy, pandas, scikit-learn… — can install in the browser)\n` }); }
        }
      } else if (cmd === 'list' || cmd === 'freeze') {
        const list = micropip.list().toJs();
        const rows = [...list.values()].map((p) => [p.name, p.version]).sort((a, b) => a[0].localeCompare(b[0]));
        post({ id: job, type: 'out', text: cmd === 'freeze' ? rows.map(([n, v]) => `${n}==${v}\n`).join('') : `Package${' '.repeat(18)}Version\n${'-'.repeat(25)} -------\n${rows.map(([n, v]) => `${n.padEnd(25)} ${v}\n`).join('')}` });
      } else if (cmd === 'uninstall' && pkgs.length) {
        micropip.uninstall(pkgs);
        post({ id: job, type: 'out', text: pkgs.map((p) => `Successfully uninstalled ${p}\n`).join('') });
      } else {
        post({ id: job, type: 'out', text: 'usage: pip install <package> · pip list · pip freeze · pip uninstall <package>\n' });
      }
      micropip.destroy();
      post({ id: job, type: 'done', code, files: [] });
    }
  } catch (e) {
    flush();
    post({ id: job, type: 'err', text: `${String(e.message || e).split('\n').slice(-3).join('\n')}\n` });
    post({ id: job, type: 'done', code: 1, files: [] });
  }
};

