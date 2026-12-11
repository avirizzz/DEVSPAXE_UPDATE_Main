import { executeCode } from '../codeRunner';
import { runPython, startRepl, replLine, pip, interruptPython } from './python';
import { runInteractive } from './remoteRun';

// Programming languages in the terminal.
//   python3 / pip  — CPython (Pyodide) in the browser: scripts, -c, -m, the >>> prompt, input(), pip install
//   gcc g++ javac java — compiled and run on the DEVSPAXE server (the browser has no C or Java compiler).
//     `g++ main.cpp` really compiles (errors come back as the compiler wrote them) and leaves an
//     ./a.out that, when run, is executed on the server with its arguments and input.

const SKIP_DIRS = new Set(['node_modules', '.git', '__pycache__', '.venv', '.npm', '.cache']);
const EXEC_MAGIC = '#!devspaxe-exec';

/** Files under `dir` for a program to see: [[absPath, bytes]] */
export async function snapshot(tfs, dir, { maxFiles = 400, maxTotal = 30_000_000 } = {}) {
  const out = [];
  let total = 0;
  const walk = async (abs, depth) => {
    if (depth > 8 || out.length >= maxFiles) return;
    let entries;
    try { entries = await tfs.fs.readdir(tfs.host(abs)); } catch { return; }
    for (const e of entries) {
      const p = `${abs === '/' ? '' : abs}/${e.name}`;
      if (e.dir) { if (!SKIP_DIRS.has(e.name)) await walk(p, depth + 1); continue; }
      if (out.length >= maxFiles || total > maxTotal) return;
      try { const b = await tfs.fs.readBytes(tfs.host(p)); if (b.length <= 5_000_000) { out.push([p, b]); total += b.length; } } catch { /* gone */ }
    }
  };
  await walk(dir, 0);
  return out;
}

const writeBack = async (tfs, files = []) => { for (const [p, bytes] of files) { try { await tfs.fs.writeFile(tfs.host(p), bytes); } catch { /* read-only */ } } };

// server tmp paths in compiler messages → the student's own file name
const tidyCompilerText = (text, name) => String(text || '').replace(/\S*devspaxe-[A-Za-z0-9]+\/[\w.-]+/g, name);

const READS_INPUT = {
  c: /\b(scanf|getchar|fgets|getline|gets|fscanf|fgetc|getc)\s*\(/,
  cpp: /\b(cin|getline|scanf|getchar|fgets)\b/,
  java: /\b(Scanner|BufferedReader|System\.in|Console)\b/,
};

// #include "util.h" pulls the header in (once) — the server compiles a single file
async function inlineIncludes(tfs, text, dir, seen = new Set()) {
  const lines = text.split('\n');
  const out = [];
  for (const line of lines) {
    const m = line.match(/^\s*#\s*include\s*"([^"]+)"/);
    if (!m) { if (!/^\s*#\s*pragma\s+once/.test(line)) out.push(line); continue; }
    const p = (m[1].startsWith('/') ? m[1] : `${dir}/${m[1]}`).replace(/\/\.\//g, '/');
    if (seen.has(p)) continue;
    seen.add(p);
    try {
      const inc = await tfs.fs.readFile(tfs.host(p));
      out.push(await inlineIncludes(tfs, inc, p.slice(0, p.lastIndexOf('/')), seen));
    } catch { out.push(line); }
  }
  return out.join('\n');
}

const dirOf = (p) => p.slice(0, p.lastIndexOf('/')) || '/';
const baseOf = (p) => p.slice(p.lastIndexOf('/') + 1);

// Java: several files → one (imports first; only the class with main stays public)
function combineJava(sources) {
  const imports = new Set();
  const bodies = [];
  for (const src of sources) {
    const lines = src.split('\n').filter((l) => !/^\s*package\s+[\w.]+\s*;/.test(l));
    bodies.push(lines.filter((l) => { if (/^\s*import\s+[\w.*\s]+;/.test(l)) { imports.add(l.trim()); return false; } return true; }).join('\n'));
  }
  let code = [...imports, '', ...bodies].join('\n');
  const main = (code.match(/(?:class|record|enum|interface)\s+(\w+)[^{]*\{[\s\S]*?public\s+static\s+void\s+main\s*\(/) || [])[1] || null;
  code = code.replace(/^(\s*)public\s+((?:final\s+|abstract\s+|sealed\s+)*(?:class|interface|enum|record)\s+(\w+))/gm, (m, sp, rest, name) => (name === main ? m : `${sp}${rest}`));
  const types = [...code.matchAll(/^\s*(?:public\s+|final\s+|abstract\s+|sealed\s+)*(?:class|interface|enum|record)\s+(\w+)/gm)].map((x) => x[1]);
  return { code, main, types };
}

// the source launcher runs the first class in the file: put `name` first
function classFirst(code, name) {
  const re = new RegExp(`^\\s*(?:public\\s+|final\\s+|abstract\\s+)*(?:class|record|enum)\\s+${name}\\b`, 'm');
  const m = re.exec(code);
  if (!m) return code;
  let depth = 0;
  let i = code.indexOf('{', m.index);
  for (; i < code.length; i++) { if (code[i] === '{') depth++; else if (code[i] === '}' && --depth === 0) break; }
  const block = code.slice(m.index, i + 1);
  const rest = code.slice(0, m.index) + code.slice(i + 1);
  const firstType = rest.search(/^\s*(?:public\s+|final\s+|abstract\s+|sealed\s+)*(?:class|interface|enum|record)\s/m);
  return firstType < 0 ? `${rest}\n${block}` : `${rest.slice(0, firstType)}${block}\n${rest.slice(firstType)}`;
}

export function makeLangCommands(api) {
  const { tfs } = api;
  const dim = (io, ctx, s) => (ctx.isTty(io) ? `\x1b[2m${s}\x1b[0m` : s);

  const pyHandlers = (io, ctx) => ({
    onOut: (t) => ctx.out(io, t),
    onErr: (t) => ctx.err(io, t),
    onStatus: (t) => { if (ctx.isTty(io)) api.write(`\x1b[2m${t}\x1b[0m\r\n`); },
    readLine: async () => {
      const line = await api.readLine('');
      if (line === false) { api.interrupt(); return null; }
      return line;
    },
  });

  async function python(args, io, ctx) {
    let mode = null;
    let target = null;
    let argv = [];
    for (let k = 0; k < args.length; k++) {
      const a = args[k];
      if (a === '-c') { mode = 'code'; target = args[k + 1] ?? ''; argv = ['-c', ...args.slice(k + 2)]; break; }
      if (a === '-m') { mode = 'module'; target = args[k + 1] ?? ''; argv = [target, ...args.slice(k + 2)]; break; }
      if (a === '-V' || a === '--version') {
        const r = await runPython({ mode: 'code', target: 'import sys; print("Python", sys.version.split()[0])', argv: ['-c'], cwd: ctx.cwd, files: [] }, pyHandlers(io, ctx));
        return r.code;
      }
      if (a === '-') { mode = 'code'; target = await ctx.stdinOf(io); argv = ['-', ...args.slice(k + 1)]; break; }
      if (a.startsWith('-')) continue; // -u -B -q … change nothing here
      mode = 'file'; target = ctx.abs(a); argv = [a, ...args.slice(k + 1)]; break;
    }
    if (mode === 'module' && /^pip3?$/.test(target)) return pipCmd(argv.slice(1), io, ctx);
    if (mode === 'module' && /^(venv|virtualenv|http\.server)$/.test(target)) {
      ctx.err(io, target === 'http.server' ? 'python3 -m http.server: a browser tab can’t open a server port for Python. (A Node server can: node server.js)\n' : 'venv: there’s one Python here and packages install straight into it — just use pip install\n');
      return target === 'http.server' ? 1 : 0;
    }
    if (!mode) {
      if (io.stdin !== undefined) { mode = 'code'; target = io.stdin; argv = ['-']; }
      else return repl(io, ctx);
    }
    if (mode === 'file') {
      const st = await ctx.fs.stat(ctx.host(target)).catch(() => null);
      if (!st || st.dir) { ctx.err(io, `python3: can't open file '${target}': [Errno 2] No such file or directory\n`); return 2; }
    }
    const files = await snapshot(tfs, ctx.cwd);
    if (mode === 'file' && !target.startsWith(`${ctx.cwd}/`)) files.push(...(await snapshot(tfs, dirOf(target))));
    const r = await runPython({ mode, target, argv, cwd: ctx.cwd, files, stdinText: mode === 'code' && argv[0] === '-' ? '' : io.stdin }, pyHandlers(io, ctx));
    await writeBack(tfs, r.files);
    return r.code ?? 1;
  }

  async function repl(io, ctx) {
    const handlers = pyHandlers(io, ctx);
    const files = await snapshot(tfs, ctx.cwd);
    const started = await startRepl({ cwd: ctx.cwd, files }, handlers);
    if (started.banner) ctx.out(io, `${started.banner}\n`);
    const off = api.trapInterrupt(() => interruptPython());
    let more = false;
    try {
      for (;;) {
        const line = await api.readLine(more ? '... ' : '>>> ', { history: api.histories.python });
        if (line === null) { ctx.out(io, '\n'); break; }
        if (line === false) { ctx.out(io, 'KeyboardInterrupt\n'); await replLine('', ctx.cwd, handlers, { reset: true }); more = false; continue; }
        if (line.trim() && api.histories.python[api.histories.python.length - 1] !== line) api.histories.python.push(line);
        const r = await replLine(line, ctx.cwd, handlers);
        await writeBack(tfs, r.files);
        if (r.exit) break;
        more = !!r.more;
      }
    } finally { off(); }
    return 0;
  }

  async function pipCmd(args, io, ctx) {
    if (!args.length || args[0] === '--version' || args[0] === '-V') { ctx.out(io, 'pip (micropip, in your browser) — installs pure-Python packages and the ones Pyodide ships\n'); return 0; }
    if (args[0] === 'install' && args.includes('-r')) {
      const file = args[args.indexOf('-r') + 1];
      let text;
      try { text = await ctx.fs.readFile(ctx.host(ctx.abs(file))); } catch { ctx.err(io, `ERROR: Could not open requirements file: [Errno 2] No such file or directory: '${file}'\n`); return 1; }
      const pkgs = text.split('\n').map((l) => l.replace(/#.*/, '').trim()).filter(Boolean).map((l) => l.split(/[<>=!~;\s]/)[0]);
      args = ['install', ...pkgs];
    }
    const r = await pip(args.filter((a) => a !== '--user' && a !== '--no-cache-dir' && a !== '-q' && a !== '--upgrade' && a !== '-U'), pyHandlers(io, ctx));
    return r.code;
  }

  // ── C / C++ ──
  const compiler = (name, cxxByDefault) => async (args, io, ctx) => {
    let output = 'a.out';
    const sources = [];
    for (let k = 0; k < args.length; k++) {
      const a = args[k];
      if (a === '-o') output = args[++k] || output;
      else if (/^-o./.test(a)) output = a.slice(2);
      else if (a === '--version' || a === '-v') { ctx.out(io, `${name} — runs on the DEVSPAXE server (the browser has no C/C++ compiler)\n`); return 0; }
      else if (/^-(I|L|D|include|x)$/.test(a)) k++;
      else if (!a.startsWith('-')) sources.push(a);
    }
    if (!sources.length) { ctx.err(io, `${name}: fatal error: no input files\ncompilation terminated.\n`); return 1; }
    const cxx = cxxByDefault || sources.some((s) => /\.(cc|cpp|cxx|c\+\+|C)$/.test(s));
    const parts = [];
    for (const s of sources) {
      const p = ctx.abs(s);
      let text;
      try { text = await ctx.fs.readFile(ctx.host(p)); } catch { ctx.err(io, `${name}: error: ${s}: No such file or directory\n`); return 1; }
      parts.push(await inlineIncludes(tfs, text, dirOf(p)));
    }
    const source = parts.join('\n');
    const lang = cxx ? 'cpp' : 'c';
    const r = await executeCode(lang, source, '', { compileOnly: true, filename: baseOf(sources[0]).replace(/\.(cc|cxx|c\+\+|C)$/, '.cpp') });
    const text = tidyCompilerText(`${r.output || ''}${r.error || ''}`, sources[0]);
    const failed = r.exitCode == null ? !!r.error : r.exitCode !== 0;
    if (text.trim()) ctx.err(io, text.endsWith('\n') ? text : `${text}\n`);
    if (failed) return r.exitCode || 1;
    await ctx.fs.writeFile(ctx.host(ctx.abs(output)), `${EXEC_MAGIC}\n${JSON.stringify({ lang, source, filename: baseOf(sources[0]) })}\n`);
    return 0;
  };

  // ── Java ──
  async function javac(args, io, ctx) {
    let outDir = null;
    const sources = [];
    for (let k = 0; k < args.length; k++) {
      if (args[k] === '-d') outDir = args[++k];
      else if (args[k] === '-version' || args[k] === '--version') { ctx.out(io, 'javac — runs on the DEVSPAXE server\n'); return 0; }
      else if (/^-(cp|classpath|sourcepath|encoding|source|target|release)$/.test(args[k])) k++;
      else if (!args[k].startsWith('-')) sources.push(args[k]);
    }
    if (!sources.length) { ctx.err(io, 'error: no source files\n'); return 2; }
    const texts = [];
    for (const s of sources) {
      try { texts.push(await ctx.fs.readFile(ctx.host(ctx.abs(s)))); } catch { ctx.err(io, `error: file not found: ${s}\n`); return 2; }
    }
    const { code, main, types } = combineJava(texts);
    const filename = `${main || baseOf(sources[0]).replace(/\.java$/, '')}.java`;
    const r = await executeCode('java', code, '', { compileOnly: true, filename });
    const text = tidyCompilerText(`${r.output || ''}${r.error || ''}`, sources.length === 1 ? sources[0] : filename);
    const failed = r.exitCode == null ? !!r.error : r.exitCode !== 0;
    if (text.trim()) ctx.err(io, text.endsWith('\n') ? text : `${text}\n`);
    if (failed) return r.exitCode || 1;
    const dir = outDir ? ctx.abs(outDir) : dirOf(ctx.abs(sources[0]));
    for (const t of types) await ctx.fs.writeFile(ctx.host(`${dir}/${t}.class`), `${EXEC_MAGIC}\n${JSON.stringify({ lang: 'java', source: code, main, filename })}\n`);
    return 0;
  }

  // typed at the keyboard: run it live, sending each line as you type it
  async function runLive(meta, progArgs, io, ctx) {
    const run = await runInteractive({
      language: meta.lang, code: meta.source, filename: meta.filename, args: progArgs,
      onOut: (t) => { ctx.out(io, t); api.refreshRead(); },
      onErr: (t) => { ctx.err(io, tidyCompilerText(t, meta.filename)); api.refreshRead(); },
    });
    if (run.unsupported) return null; // an older server: fall back to sending the input up front
    if (run.error) { ctx.err(io, `${run.error}\n`); return 1; }
    let finished = false;
    let interrupted = false;
    const off = api.trapInterrupt(() => { interrupted = true; run.kill(); });
    (async () => {
      await run.started;
      while (!finished) {
        const line = await api.readLine('');
        if (finished) break;
        if (line === false) { interrupted = true; run.kill(); break; } // Ctrl+C
        if (line === null) { run.eof(); break; } // Ctrl+D
        run.send(`${line}\n`);
      }
    })();
    const code = await run.done;
    finished = true;
    api.cancelRead();
    off();
    return interrupted ? 130 : code;
  }

  async function runOnServer(meta, progArgs, io, ctx) {
    if (io.stdin === undefined) {
      const live = await runLive(meta, progArgs, io, ctx);
      if (live !== null) return live;
    }
    let stdin = io.stdin;
    if (stdin === undefined) {
      if (READS_INPUT[meta.lang]?.test(meta.source)) {
        ctx.out(io, dim(io, ctx, '(this program reads input. It runs on the server, so type all of it first — then Ctrl+D on an empty line)\n'));
        stdin = await api.readAll();
        if (api.aborted) return 130;
      } else stdin = '';
    }
    const r = await executeCode(meta.lang, meta.source, stdin, { filename: meta.filename, args: progArgs });
    if (api.aborted) return 130;
    if (r.output) ctx.out(io, r.output.endsWith('\n') ? r.output : `${r.output}\n`);
    if (r.error) ctx.err(io, `${tidyCompilerText(r.error, meta.filename)}${r.error.endsWith('\n') ? '' : '\n'}`);
    return r.exitCode ?? (r.error ? 1 : 0);
  }

  async function java(args, io, ctx) {
    let cp = null;
    let k = 0;
    for (; k < args.length; k++) {
      const a = args[k];
      if (a === '-cp' || a === '-classpath' || a === '--class-path') cp = args[++k];
      else if (a === '-version' || a === '--version') { ctx.out(io, 'java — the JDK on the DEVSPAXE server runs your programs\n'); return 0; }
      else if (!a.startsWith('-')) break;
    }
    const what = args[k];
    if (!what) { ctx.err(io, 'Usage: java [options] <mainclass> [args...]\n   or  java [options] <sourcefile.java> [args...]\n'); return 1; }
    const progArgs = args.slice(k + 1);
    if (what.endsWith('.java')) {
      let source;
      try { source = await ctx.fs.readFile(ctx.host(ctx.abs(what))); } catch { ctx.err(io, `error: file not found: ${what}\n`); return 1; }
      return runOnServer({ lang: 'java', source, filename: baseOf(what) }, progArgs, io, ctx);
    }
    const cls = what.replace(/\.class$/, '');
    const dir = cp ? ctx.abs(cp.split(':')[0]) : ctx.cwd;
    let meta;
    try {
      const text = await ctx.fs.readFile(ctx.host(`${dir}/${cls}.class`));
      meta = JSON.parse(text.slice(text.indexOf('\n') + 1));
    } catch {
      ctx.err(io, `Error: Could not find or load main class ${cls}\nCaused by: java.lang.ClassNotFoundException: ${cls}\n${dim(io, ctx, `(compile it first: javac ${cls}.java)`)}\n`);
      return 1;
    }
    return runOnServer({ ...meta, source: classFirst(meta.source, cls), filename: `${cls}.java` }, progArgs, io, ctx);
  }

  // what ./a.out and Main.class really are
  async function runExecutable(args, io, ctx) {
    const [path, ...progArgs] = args;
    let meta;
    try { const text = await ctx.fs.readFile(ctx.host(path)); meta = JSON.parse(text.slice(text.indexOf('\n') + 1)); } catch { ctx.err(io, `sh: ${path}: cannot execute binary file\n`); return 126; }
    return runOnServer(meta, progArgs, io, ctx);
  }

  return {
    python3: python, python, 'python3.13': python,
    pip: pipCmd, pip3: pipCmd,
    gcc: compiler('gcc', false), cc: compiler('cc', false), clang: compiler('clang', false),
    'g++': compiler('g++', true), 'c++': compiler('c++', true), 'clang++': compiler('clang++', true),
    javac, java,
    'devspaxe-exec': runExecutable,
  };
}
