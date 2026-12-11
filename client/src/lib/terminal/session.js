import { createShell } from '../minish';
import { createSandboxSpawn, SANDBOX_COMMANDS } from '../sandboxShell';
import { createLineEditor, historyLine } from './lineEditor';
import { getTermFs, ROOT, HOME, USER, HOSTNAME } from './termFs';
import { makeCommands, commandNames } from './commands';
import { containerShell } from './docker';
import { interruptPython } from './python';

// One terminal tab: a prompt, the shell behind it, and whatever program is
// running. Keys go to the line editor while a prompt is open, straight to an
// interactive program (node's REPL, npm init…) while one has the terminal,
// and otherwise wait (or, for Ctrl+C, stop what's running).
//
// term: { write(s), flushed(), cursorX(), cols(), rows(), clear() }
// hooks: { openEditor(path) → Promise, openFile(path), onExit(), onBusy(name|null), onCwd(path), onFsChange() }

const HISTORY_KEY = 'devspaxe_term_history';
const histories = (() => {
  let shell = [];
  try { shell = JSON.parse(localStorage.getItem(HISTORY_KEY) || '[]'); } catch { /* fresh */ }
  return { shell: Array.isArray(shell) ? shell : [], python: [], container: [] };
})();
const saveHistory = () => { try { localStorage.setItem(HISTORY_KEY, JSON.stringify(histories.shell.slice(-1000))); } catch { /* storage full */ } };

const SUBCOMMANDS = {
  docker: ['build', 'run', 'images', 'ps', 'exec', 'logs', 'stop', 'rm', 'rmi', 'pull', 'info', 'version'],
  kubectl: ['apply', 'get', 'describe', 'logs', 'exec', 'delete', 'scale', 'set', 'rollout', 'run', 'create', 'expose', 'top', 'version', 'cluster-info'],
  k: ['apply', 'get', 'describe', 'logs', 'exec', 'delete', 'scale', 'set', 'rollout', 'run', 'create', 'expose'],
  pip: ['install', 'list', 'uninstall', 'freeze'], pip3: ['install', 'list', 'uninstall', 'freeze'],
  npm: ['install', 'init', 'run', 'start', 'test', 'ci', 'uninstall', 'list'],
  blocks: ['list', 'pull', 'run'],
  git: ['init', 'status', 'add', 'commit', 'log', 'diff', 'show', 'branch', 'switch', 'checkout', 'merge', 'restore', 'reset', 'rm', 'mv', 'tag', 'config'],
};
const GET_KINDS = ['pods', 'deployments', 'services', 'all', 'nodes', 'events', 'configmaps', 'secrets', 'namespaces'];

const pretty = (cwd) => (cwd === HOME ? '~' : cwd.startsWith(`${HOME}/`) ? `~${cwd.slice(HOME.length)}` : cwd);
const resolvePath = (cwd, p) => {
  const parts = [];
  for (const seg of (p.startsWith('/') ? p : `${cwd}/${p}`).split('/')) { if (!seg || seg === '.') continue; if (seg === '..') parts.pop(); else parts.push(seg); }
  return `/${parts.join('/')}`;
};

let nextId = 0;

/**
 * cwd: the folder it starts in (made if missing). startup: a command to run first.
 * banner: 'full' (the panel) or 'short' (a terminal block in a note).
 */
export function createSession({ term, hooks = {}, cwd: startCwd = HOME, startup = '', banner = 'full' }) {
  const id = nextId++;
  const editor = createLineEditor(term);
  let raw = null; // an interactive program's { write, resize }
  let job = null; // { ctrl, trap, cleanups, name }
  let disposed = false;
  let shell = null;
  let spawner = null;
  let names = [];
  const signal = { get aborted() { return !!job?.ctrl.signal.aborted; } };

  function interrupt() {
    if (!job) return;
    if (job.trap) { job.trap(); return; }
    job.ctrl.abort();
    for (const fn of job.cleanups) { try { fn(); } catch { /* already stopped */ } }
    interruptPython();
    spawner?.killRunning();
  }

  const readLine = (prompt, opts) => editor.readLine(prompt, opts);
  const api = {
    sessionId: id,
    tfs: null,
    hooks,
    histories,
    saveHistory,
    write: (s) => term.write(s),
    readLine,
    refreshRead: () => editor.refresh(),
    cancelRead: () => editor.cancel(),
    async readAll() {
      let text = '';
      for (;;) {
        const l = await editor.readLine('');
        if (l === null) break;
        if (l === false) { interrupt(); break; }
        text += `${l}\n`;
      }
      return text;
    },
    size: () => ({ cols: term.cols(), rows: term.rows() }),
    clear: () => term.clear(),
    get signal() { return job?.ctrl.signal; },
    get aborted() { return !!job?.ctrl.signal.aborted; },
    interrupt,
    onInterrupt(fn) { const j = job; j?.cleanups.add(fn); return () => j?.cleanups.delete(fn); },
    trapInterrupt(fn) { const j = job; if (!j) return () => {}; const prev = j.trap; j.trap = fn; return () => { j.trap = prev; }; },
    containerShell: (root, opts) => containerShell(api, root, opts),
    running: () => (job ? [job.name] : []),
  };

  const prompt = () => `\x1b[1;32m${USER}@${HOSTNAME}\x1b[0m:\x1b[1;34m${pretty(shell.cwd)}\x1b[0m$ `;

  async function complete(buf, pos) {
    const before = buf.slice(0, pos);
    const word = (before.match(/(?:^|[\s;|&(<>])([^\s;|&(<>]*)$/) || ['', ''])[1];
    const start = pos - word.length;
    const head = before.slice(0, start);
    const sub = head.match(/^\s*(docker|kubectl|k|pip3?|npm|blocks|git)\s+$/);
    if (sub) return { start, items: SUBCOMMANDS[sub[1]].filter((s) => s.startsWith(word)).map((text) => ({ text })) };
    if (/^\s*(kubectl|k)\s+(get|describe|delete)\s+$/.test(head)) return { start, items: GET_KINDS.filter((s) => s.startsWith(word)).map((text) => ({ text })) };
    if ((/^\s*$|[;|&(]\s*$|\b(sudo|time|nohup|xargs|which|man|type)\s+$/.test(head)) && !word.includes('/') && !word.startsWith('~')) {
      return { start, items: names.filter((n) => n.startsWith(word)).map((text) => ({ text })) };
    }
    const expanded = word.replace(/^~(?=\/|$)/, HOME);
    const slash = expanded.lastIndexOf('/');
    const base = expanded.slice(slash + 1);
    const dirAbs = resolvePath(shell.cwd, slash >= 0 ? expanded.slice(0, slash + 1) || '/' : '.');
    let entries;
    try { entries = await api.tfs.fs.readdir(api.tfs.host(dirAbs)); } catch { return { start, items: [] }; }
    const keep = word.slice(0, word.length - base.length);
    return {
      start,
      items: entries.filter((e) => e.name.startsWith(base) && (base.startsWith('.') || !e.name.startsWith('.'))).sort((a, b) => a.name.localeCompare(b.name))
        .map((e) => ({ text: `${keep}${e.name}${e.dir ? '/' : ''}`, display: e.dir ? `\x1b[1;34m${e.name}/\x1b[0m` : e.name })),
    };
  }

  async function runLine(line) {
    const ctrl = new AbortController();
    job = { ctrl, trap: null, cleanups: new Set(), name: line.trim().split(/\s+/)[0] };
    hooks.onBusy?.(job.name);
    try {
      await shell.run(line, { onOutput: (s) => term.write(s), tty: true });
    } catch (e) {
      term.write(`sh: ${e.message}\r\n`);
    } finally {
      job = null;
      raw = null;
      hooks.onBusy?.(null);
    }
    await term.flushed();
    if (term.cursorX() > 0) term.write('\x1b[7m%\x1b[0m\r\n'); // output that didn't end its line (like zsh shows it)
    api.tfs.save();
    hooks.onCwd?.(shell.cwd);
    hooks.onFsChange?.();
  }

  async function loop() {
    while (!disposed) {
      const line = await editor.readLine(prompt(), { history: histories.shell, complete, continuation: true });
      if (disposed) return;
      if (line === null) { term.write('exit\r\n'); hooks.onExit?.(); return; }
      if (line === false || !line.trim()) continue;
      const h = historyLine(line);
      if (histories.shell[histories.shell.length - 1] !== h) { histories.shell.push(h); if (histories.shell.length > 1000) histories.shell.shift(); saveHistory(); }
      await runLine(line);
    }
  }

  const ready = (async () => {
    term.write('\x1b[2mStarting the Linux sandbox… (the very first time it downloads, then it’s quick)\x1b[0m');
    const tfs = await getTermFs();
    api.tfs = tfs;
    if (tfs.kind === 'sandbox') {
      spawner = createSandboxSpawn(tfs.fs.wc, {
        root: ROOT,
        signal,
        pty: {
          size: () => ({ cols: term.cols(), rows: term.rows() }),
          attach: (handler) => { raw = handler; return () => { if (raw === handler) raw = null; }; },
        },
      });
    }
    const noSandbox = async (cmd, args, { onOutput }) => {
      onOutput(/^(node|npm|npx|yarn|pnpm)$/.test(cmd) ? `${cmd}: needs the browser’s Node sandbox, which can’t start here — ${tfs.reason}\n` : `sh: ${cmd}: not found\n`);
      return 127;
    };
    if (startCwd !== HOME) await tfs.fs.mkdir(tfs.host(startCwd)).catch(() => {});
    const builtins = makeCommands(api);
    names = commandNames(builtins);
    shell = createShell({
      fs: tfs.fs,
      spawn: spawner ? spawner.spawn : noSandbox,
      env: { HOME, USER, LOGNAME: USER, SHELL: '/bin/sh', TERM: 'xterm-256color', LANG: 'C.UTF-8', PATH: `${HOME}/.local/bin:/usr/local/bin:/usr/bin:/bin`, EDITOR: 'nano' },
      cwd: startCwd,
      root: ROOT,
      user: USER,
      hostname: HOSTNAME,
      signal,
      commands: [...SANDBOX_COMMANDS, ...Object.keys(builtins)],
      builtins,
      input: {
        line: async (p) => { const l = await editor.readLine(p); if (l === false) { interrupt(); return null; } return l; },
        all: () => api.readAll(),
      },
      maxSteps: Infinity,
      maxOutput: Infinity,
      maxSleepMs: 3_600_000,
    });
    if (disposed) return;
    // your ~/.bashrc: aliases, functions, exports
    if (await tfs.fs.stat(tfs.host(`${HOME}/.bashrc`)).catch(() => null)) {
      await shell.run(`. ${HOME}/.bashrc`, { onOutput: (t) => term.write(t) }).catch(() => {});
    }
    const c = (code, s) => `\x1b[${code}m${s}\x1b[0m`;
    if (banner === 'short') {
      term.write(`\r\x1b[K${c('2', `DEVSPAXE Linux · ${pretty(startCwd)} · help lists every command · Ctrl+\` opens the big terminal`)}\r\n`
        + (tfs.reason ? `${c('33', `Node sandbox unavailable (${tfs.reason}) — node, npm and docker need it.`)}\r\n` : ''));
      if (startup.trim()) editor.queue(`${startup.trim()}\r`);
      loop();
      return;
    }
    term.write(`\r\x1b[K${c('1', 'DEVSPAXE Linux')} — a real shell, running in your browser.\r\n\r\n`
      + `  ${['python3', 'node', 'gcc', 'g++', 'javac', 'java', 'docker', 'kubectl', 'act', 'pip', 'npm'].map((n) => c('36', n)).join('  ')}\r\n`
      + `  ${c('2', 'Try')} ls examples ${c('2', '·')} python3 examples/hello.py ${c('2', '·')} docker build -t hi examples/docker\r\n`
      + `  ${c('2', 'help lists every command · blocks shows the open note’s code · your home folder is saved in this browser')}\r\n`
      + (tfs.reason ? `  ${c('33', `Node sandbox unavailable (${tfs.reason}) — node, npm and docker need it; the shell, Python, C/C++ and Java work.`)}\r\n` : '')
      + '\r\n');
    if (startup.trim()) editor.queue(`${startup.trim()}\r`);
    loop();
  })();

  return {
    id,
    ready,
    get cwd() { return shell?.cwd || HOME; },
    get busy() { return !!job; },
    get fs() { return api.tfs; },
    /** keys from the terminal */
    input(data) {
      if (disposed) return;
      if (raw) { raw.write(data); return; }
      if (editor.isReading()) { editor.feed(data); return; }
      const i = data.indexOf('\x03');
      if (i >= 0 && job) { term.write('^C'); interrupt(); editor.queue(data.slice(i + 1)); return; }
      editor.queue(data);
    },
    resize(cols, rows) { raw?.resize?.({ cols, rows }); editor.redraw(); },
    /** type a command at the prompt and run it (the current line is cleared first) */
    async run(command) {
      await ready;
      const keys = `\x15${command}\r`;
      if (editor.isReading() && !job) editor.feed(keys); else editor.queue(`${command}\r`);
    },
    interrupt,
    dispose() { disposed = true; interrupt(); editor.cancel(); },
  };
}
