import { makeLangCommands } from './langs';
import { makeDockerCommand } from './docker';
import { makeKubectlCommand } from './kubectl';
import { makeActCommand } from './act';
import { makeGitCommand } from './git';
import { unifiedHunks, ansiPaint } from './textDiff';
import { blockFiles, RUNNABLE_TYPES } from './blockFiles';
import { currentNote, linkFile } from './bus';
import { HOME } from './termFs';

// The terminal's own commands, on top of the shell's (minish): languages,
// docker, kubectl, act, an editor, coloured ls, curl… and `blocks`, which
// brings the open note's code into the terminal.

// what minish itself knows, for Tab completion and `help`
const SHELL_BUILTINS = 'echo printf pwd cd export unset true false set exit sleep seq date whoami hostname env printenv basename dirname cat ls mkdir touch rm cp mv head tail wc grep sort uniq tr read test sh bash which command type source eval shift sed awk cut tee find xargs ln id uname nproc arch realpath readlink expr exec chmod chown'.split(' ');

const MANUAL = {
  ls: 'ls [-l] [-a] [-h] [PATH…] — list files. Folders are blue, programs green.',
  cd: 'cd [DIR] — change folder. cd alone goes home (~), cd - goes back, cd .. goes up.',
  pwd: 'pwd — print the folder you’re in.',
  cat: 'cat FILE… — print files. With no file, prints what you type until Ctrl+D.',
  echo: 'echo [-n] [-e] TEXT — print text. $VARIABLES are filled in; quote to keep spaces.',
  mkdir: 'mkdir [-p] DIR… — make folders (-p: with parents, no error if it exists).',
  touch: 'touch FILE… — create empty files.',
  rm: 'rm [-r] [-f] PATH… — delete. -r for folders. There is no undo.',
  cp: 'cp [-r] SRC… DEST — copy.', mv: 'mv SRC… DEST — move or rename.',
  grep: 'grep [-i] [-v] [-n] [-c] [-w] PATTERN [FILE…] — lines that match a regular expression.',
  sed: 'sed [-n] [-i] [-E] SCRIPT [FILE…] — edit text as it streams: sed \'s/old/new/g\' file',
  awk: 'awk [-F SEP] \'PROGRAM\' [FILE…] — columns and sums: awk \'{ s += $2 } END { print s }\'',
  find: 'find [PATH] [-name GLOB] [-type f|d] [-maxdepth N] [-delete] [-exec CMD {} ;]',
  head: 'head [-n N] [FILE] — the first lines.', tail: 'tail [-n N] [FILE] — the last lines.',
  wc: 'wc [-l] [-w] [-c] [FILE] — count lines, words, characters.',
  sort: 'sort [-n] [-r] [-u] [FILE]', uniq: 'uniq [-c] [FILE] — drop repeated lines (sort first).',
  chmod: 'chmod MODE FILE — accepted; files here don’t have permissions, and scripts run with sh or ./script.sh.',
  python3: 'python3 [FILE | -c CODE | -m MODULE] [ARGS…] — CPython 3.13 in your browser (Pyodide). No file: the >>> prompt. numpy, pandas, matplotlib… load when imported; plots are saved as PNG files.',
  pip: 'pip install PACKAGE… | pip list | pip uninstall PACKAGE — pure-Python packages, plus the ones Pyodide ships.',
  node: 'node [FILE] — Node.js in the browser sandbox. No file: the > prompt (Ctrl+D or .exit to leave).',
  npm: 'npm install | npm run SCRIPT | npm init -y … — the real npm, in the browser sandbox.',
  gcc: 'gcc FILE.c [-o NAME] — compile C on the DEVSPAXE server, then run ./a.out (or ./NAME).',
  'g++': 'g++ FILE.cpp [-o NAME] — compile C++17 on the server, then ./a.out. #include "x.h" files are included.',
  javac: 'javac FILE.java… — compile Java on the server; then java CLASS. (java FILE.java runs a single file directly.)',
  java: 'java CLASS [ARGS…] | java FILE.java [ARGS…] — run Java on the server.',
  docker: 'docker build -t NAME . · docker run [--rm] [-it] [-e K=V] IMAGE [CMD…] · docker images · docker ps -a · docker exec · docker logs · docker compose up|down|ps|logs. See docker --help.',
  kubectl: 'kubectl apply -f FILE · get pods|deploy|svc|all [-w] · logs POD [-f] · describe · exec · scale · set image · rollout status · delete. See kubectl help.',
  act: 'act [EVENT] [-j JOB] [-W FILE] — run .github/workflows/*.yml here, every run: step for real.',
  git: 'git init · status · add . · commit -m MSG · log [--oneline] · diff [--staged] · show · branch · switch [-c] NAME · merge NAME · restore FILE · reset · rm · mv · tag · config --global user.name NAME. Real git, on these files; clone/push/pull need a server, so they’re not here.',
  nano: 'nano FILE (also vim, code, edit) — opens the file in the editor. Ctrl+S saves, Esc closes.',
  curl: 'curl [-s] [-o FILE] [-I] [-X METHOD] [-H HEADER] [-d DATA] URL — only sites that allow browser requests (CORS), e.g. https://api.github.com/zen',
  wget: 'wget URL [-O FILE] — download a file (CORS-enabled sites only).',
  blocks: 'blocks — the open note’s runnable blocks · blocks pull — copy them into ~/notes/… · blocks run N — copy block N and run it. Files you save in the editor go back into the note.',
  tree: 'tree [-a] [-L DEPTH] [DIR]', history: 'history [-c] — commands you ran (↑/↓ to reuse them).',
  clear: 'clear — empty the screen (Ctrl+L too).',
  alias: 'alias NAME=\'COMMAND\' — a short name for a command (alias ll=\'ls -l\'). alias alone lists them; unalias NAME removes one. Put them in ~/.bashrc to keep them.',
  function: 'NAME() { COMMANDS; } — your own command. $1 $2 … are its arguments, $# how many, "$@" all of them; local x=1 keeps x inside; return N ends it with status N. Put them in ~/.bashrc to keep them.',
  case: 'case WORD in PATTERN) COMMANDS;; *) COMMANDS;; esac — pick a branch by pattern (* ? and a|b work).',
  bashrc: '~/.bashrc runs whenever a terminal starts — your aliases, functions and exports.', exit: 'exit — close this terminal tab.',
};

const CATEGORIES = [
  ['Files', 'ls cd pwd cat less tree mkdir touch cp mv rm ln find du stat diff'],
  ['Text', 'echo printf grep sed awk cut sort uniq wc head tail tr tee xargs base64 sha256sum'],
  ['Shell', 'export env alias history clear exit source which type sleep date seq expr — and functions: greet() { echo hi $1; }'],
  ['Code', 'python3 pip node npm npx gcc g++ javac java sh'],
  ['DevOps', 'git docker kubectl act curl wget'],
  ['Editor & notes', 'nano vim code open blocks'],
  ['System', 'whoami id uname hostname ps top uptime free df neofetch'],
];

const fmtSize = (n, human) => {
  if (!human) return String(n);
  const u = ['B', 'K', 'M', 'G'];
  let i = 0;
  let v = n;
  while (v >= 1024 && i < u.length - 1) { v /= 1024; i++; }
  return `${i ? v.toFixed(v < 10 ? 1 : 0) : v}${i ? u[i] : ''}`;
};

export function makeCommands(api) {
  const { tfs, hooks } = api;
  const color = (io, ctx, code, s) => (ctx.isTty(io) ? `\x1b[${code}m${s}\x1b[0m` : s);
  const exists = async (ctx, p) => !!(await ctx.fs.stat(ctx.host(p)).catch(() => null));

  const isProgram = async (ctx, p, name) => {
    if (/\.(sh|out)$/.test(name)) return true;
    if (/\.\w+$/.test(name)) return false;
    try { const t = await ctx.fs.readFile(ctx.host(p)); return t.startsWith('#!'); } catch { return false; }
  };

  async function ls(args, io, ctx) {
    const flags = new Set();
    const paths = [];
    for (const a of args) { if (/^-[a-zA-Z]+$/.test(a)) [...a.slice(1)].forEach((f) => flags.add(f)); else if (a === '--all') flags.add('a'); else paths.push(a); }
    const targets = paths.length ? paths : ['.'];
    const showAll = flags.has('a') || flags.has('A');
    let code = 0;
    const tty = ctx.isTty(io);
    for (const [ti, t] of targets.entries()) {
      const abs = ctx.abs(t.replace(/^~(?=\/|$)/, HOME));
      const st = await ctx.fs.stat(ctx.host(abs)).catch(() => null);
      if (!st) { ctx.err(io, `ls: cannot access '${t}': No such file or directory\n`); code = 2; continue; }
      let entries;
      if (!st.dir) entries = [{ name: t, dir: false, path: abs }];
      else entries = (await ctx.fs.readdir(ctx.host(abs))).filter((e) => showAll || !e.name.startsWith('.')).map((e) => ({ ...e, path: `${abs === '/' ? '' : abs}/${e.name}` }));
      entries.sort((a, b) => a.name.localeCompare(b.name));
      if (flags.has('a')) entries.unshift({ name: '.', dir: true, path: abs }, { name: '..', dir: true, path: abs });
      if (targets.length > 1 && st.dir) ctx.out(io, `${ti ? '\n' : ''}${t}:\n`);
      const paint = async (e) => (e.dir ? color(io, ctx, '1;34', e.name) : (await isProgram(ctx, e.path, e.name)) ? color(io, ctx, '1;32', e.name) : /\.(png|jpe?g|gif|svg)$/i.test(e.name) ? color(io, ctx, '35', e.name) : /\.(zip|tar|gz|tgz)$/i.test(e.name) ? color(io, ctx, '31', e.name) : e.name);
      if (flags.has('l')) {
        let total = 0;
        const rows = [];
        for (const e of entries) {
          const size = e.dir ? 4096 : ((await ctx.fs.stat(ctx.host(e.path)).catch(() => null))?.size ?? 0);
          total += Math.ceil(size / 1024);
          const prog = !e.dir && (await isProgram(ctx, e.path, e.name));
          rows.push([`${e.dir ? 'd' : '-'}rw${prog || e.dir ? 'x' : '-'}r-${prog || e.dir ? 'x' : '-'}r-${prog || e.dir ? 'x' : '-'}`, e.dir ? '2' : '1', ctx.vars.USER, ctx.vars.USER, fmtSize(size, flags.has('h')), new Date().toDateString().slice(4, 10), await paint(e)]);
        }
        const w = rows[0] ? rows[0].map((_, i) => Math.max(...rows.map((r) => String(r[i]).length))) : [];
        ctx.out(io, `total ${total}\n${rows.map((r) => `${r[0]} ${r[1]} ${r[2]} ${r[3]} ${String(r[4]).padStart(w[4])} ${r[5]} ${r[6]}`).join('\n')}${rows.length ? '\n' : ''}`);
      } else if (!tty || flags.has('1')) {
        ctx.out(io, entries.map((e) => `${e.name}\n`).join(''));
      } else if (entries.length) {
        const names = await Promise.all(entries.map(paint));
        const width = Math.max(...entries.map((e) => e.name.length)) + 2;
        const per = Math.max(1, Math.floor((api.size().cols || 80) / width));
        const rowsN = Math.ceil(entries.length / per);
        let s = '';
        for (let r = 0; r < rowsN; r++) {
          for (let c = 0; c < per; c++) { const i = c * rowsN + r; if (i < entries.length) s += names[i] + ' '.repeat(Math.max(0, width - entries[i].name.length)); }
          s = `${s.trimEnd()}\n`;
        }
        ctx.out(io, s);
      }
    }
    return code;
  }

  async function edit(args, io, ctx) {
    const file = args.find((a) => !a.startsWith('-') && !a.startsWith('+'));
    if (!file) { ctx.err(io, 'Usage: nano FILE\n'); return 1; }
    const abs = ctx.abs(file.replace(/^~(?=\/|$)/, HOME));
    const st = await ctx.fs.stat(ctx.host(abs)).catch(() => null);
    if (st?.dir) { ctx.err(io, `nano: ${file} is a directory\n`); return 1; }
    if (!hooks.openEditor) { ctx.err(io, 'nano: no editor here — use: cat > FILE (then Ctrl+D)\n'); return 1; }
    await hooks.openEditor(abs);
    return 0;
  }

  async function tree(args, io, ctx) {
    const all = args.includes('-a');
    const li = args.indexOf('-L');
    const depthMax = li >= 0 ? Number(args[li + 1]) || 1 : 6;
    const dir = args.filter((a, i) => !a.startsWith('-') && i !== li + 1)[0] || '.';
    const abs = ctx.abs(dir);
    let dirs = 0;
    let files = 0;
    let s = `${color(io, ctx, '1;34', dir)}\n`;
    const walk = async (p, prefix, depth) => {
      let entries;
      try { entries = (await ctx.fs.readdir(ctx.host(p))).filter((e) => all || !e.name.startsWith('.')).sort((a, b) => a.name.localeCompare(b.name)); } catch { return; }
      for (const [i, e] of entries.entries()) {
        const last = i === entries.length - 1;
        s += `${prefix}${last ? '└── ' : '├── '}${e.dir ? color(io, ctx, '1;34', e.name) : e.name}\n`;
        if (e.dir) { dirs++; if (depth < depthMax && e.name !== 'node_modules') await walk(`${p}/${e.name}`, `${prefix}${last ? '    ' : '│   '}`, depth + 1); } else files++;
        if (s.length > 200_000) return;
      }
    };
    if (!(await exists(ctx, abs))) { ctx.err(io, `${dir} [error opening dir]\n`); return 2; }
    await walk(abs, '', 1);
    ctx.out(io, `${s}\n${dirs} director${dirs === 1 ? 'y' : 'ies'}, ${files} file${files === 1 ? '' : 's'}\n`);
    return 0;
  }

  async function curl(args, io, ctx) {
    let url = null;
    let method = null;
    let body = null;
    let out = null;
    let silent = false;
    let headOnly = false;
    let include = false;
    let remoteName = false;
    const headers = {};
    for (let k = 0; k < args.length; k++) {
      const a = args[k];
      if (a === '-X' || a === '--request') method = args[++k];
      else if (a === '-d' || a === '--data' || a === '--data-raw' || a === '--json') { body = args[++k]; if (a === '--json') headers['Content-Type'] = 'application/json'; }
      else if (a === '-H' || a === '--header') { const h = args[++k] || ''; const i = h.indexOf(':'); if (i > 0) headers[h.slice(0, i).trim()] = h.slice(i + 1).trim(); }
      else if (a === '-o' || a === '--output') out = args[++k];
      else if (a === '-O' || a === '--remote-name') remoteName = true;
      else if (a === '-I' || a === '--head') headOnly = true;
      else if (a === '-i' || a === '--include') include = true;
      else if (/^-[sSLfk]+$/.test(a) || a === '--silent' || a === '--location' || a === '--fail') { if (a.includes('s')) silent = true; }
      else if (!a.startsWith('-')) url = a;
    }
    if (!url) { ctx.err(io, 'curl: try \'curl --help\' — curl URL\n'); return 2; }
    if (!/^https?:\/\//.test(url)) url = `https://${url}`;
    let res;
    try {
      res = await fetch(url, { method: method || (headOnly ? 'HEAD' : body != null ? 'POST' : 'GET'), headers, body: body ?? undefined, signal: api.signal });
    } catch (e) {
      if (api.aborted) return 130;
      ctx.err(io, `curl: (7) Failed to connect to ${new URL(url).host}: ${e.name === 'TypeError' ? 'the site doesn’t allow requests from a browser page (CORS), or it’s offline. Try one that does, e.g. https://api.github.com/zen or https://jsonplaceholder.typicode.com/todos/1' : e.message}\n`);
      return 7;
    }
    const head = `HTTP/2 ${res.status}\n${[...res.headers].map(([k, v]) => `${k}: ${v}`).join('\n')}\n\n`;
    if (headOnly) { ctx.out(io, head); return 0; }
    const bytes = new Uint8Array(await res.arrayBuffer());
    const target = out || (remoteName ? new URL(url).pathname.split('/').pop() || 'index.html' : null);
    if (target) {
      await tfs.fs.writeFile(ctx.host(ctx.abs(target)), bytes);
      if (!silent) ctx.err(io, `  % Total    % Received\n100  ${bytes.length}  100  ${bytes.length}   → ${target}\n`);
      tfs.save();
    } else {
      const text = new TextDecoder().decode(bytes);
      ctx.out(io, (include ? head : '') + text + (text.endsWith('\n') || !ctx.isTty(io) ? '' : '\n'));
    }
    return res.ok || !args.includes('-f') ? 0 : 22;
  }

  async function diff(args, io, ctx) {
    const [a, b] = args.filter((x) => !x.startsWith('-'));
    if (!a || !b) { ctx.err(io, 'diff: missing operand\n'); return 2; }
    let x;
    let y;
    try { x = await ctx.fs.readFile(ctx.host(ctx.abs(a))); y = await ctx.fs.readFile(ctx.host(ctx.abs(b))); } catch (e) { ctx.err(io, `diff: ${e.message}\n`); return 2; }
    if (x === y) return 0;
    const paint = ansiPaint(ctx.isTty(io));
    ctx.out(io, `${paint('h', `--- ${a}`)}\n${paint('h', `+++ ${b}`)}\n${unifiedHunks(x, y, { paint })}`);
    return 1;
  }

  async function blocks(args, io, ctx) {
    const note = currentNote();
    if (!note) { ctx.err(io, 'blocks: open a note first — then its code blocks show up here\n'); return 1; }
    const list = note.blocks().filter((b) => RUNNABLE_TYPES.has(b.type)).map((b, i) => ({ b, f: blockFiles(b, { noteTitle: note.title(), index: i + 1 }) })).filter((x) => x.f);
    const [sub, nArg] = args;
    if (!sub || sub === 'list' || sub === 'ls') {
      if (!list.length) { ctx.out(io, `“${note.title()}” has no code, Dockerfile, Kubernetes, pipeline or dataset blocks yet.\n`); return 0; }
      ctx.out(io, `${color(io, ctx, '1', note.title() || 'Untitled')}\n${list.map(({ b, f }, i) => `  ${String(i + 1).padStart(2)}  ${(b.type === 'code' ? b.language || 'code' : b.type).padEnd(11)} ${f.label.padEnd(28)} ${color(io, ctx, '2', f.command)}`).join('\n')}\n\n${color(io, ctx, '2', 'blocks pull — copy them into ~/notes · blocks run N — run one')}\n`);
      return 0;
    }
    const write = async ({ f }) => {
      for (const [p, text] of Object.entries(f.files)) await ctx.fs.writeFile(ctx.host(p), text);
      for (const [p, link] of Object.entries(f.links)) linkFile(p, { ...link, noteId: note.noteId });
    };
    if (sub === 'pull') {
      for (const x of list) await write(x);
      tfs.save();
      const dir = list[0] ? list[0].f.cwd.replace(/\/[^/]*$/, '') : '';
      ctx.out(io, `Copied ${list.length} block${list.length === 1 ? '' : 's'} into ${(list[0]?.f.cwd.startsWith(`${HOME}/notes/`) ? `~/notes/${list[0].f.cwd.slice(HOME.length + 7).split('/')[0]}` : dir)}\n${color(io, ctx, '2', 'Files you save in the editor (nano) go back into the note.')}\n`);
      return 0;
    }
    if (sub === 'run') {
      const x = list[Number(nArg) - 1];
      if (!x) { ctx.err(io, `blocks: there’s no block ${nArg ?? ''} — see the list with: blocks\n`); return 1; }
      await write(x);
      ctx.cwd = x.f.cwd;
      ctx.out(io, color(io, ctx, '2', `$ ${x.f.command}`) + '\n');
      return ctx.run(x.f.command, io);
    }
    ctx.err(io, 'usage: blocks [list | pull | run N]\n');
    return 1;
  }

  const neofetch = async (args, io, ctx) => {
    const logo = ['    ____  _______    __', '   / __ \\/ ____/ |  / /', '  / / / / __/  | | / / ', ' / /_/ / /___  | |/ /  ', '/_____/_____/  |___/   ', '   SPAXE              '];
    const info = [
      `${color(io, ctx, '1;32', ctx.vars.USER)}@${color(io, ctx, '1;32', ctx.vars.HOSTNAME)}`,
      '-----------------',
      `${color(io, ctx, '1;33', 'OS')}: DEVSPAXE Linux (in your browser)`,
      `${color(io, ctx, '1;33', 'Kernel')}: ${tfs.kind === 'sandbox' ? 'WebContainer (Node sandbox)' : 'in-memory (no Node sandbox here)'}`,
      `${color(io, ctx, '1;33', 'Shell')}: sh (minish)`,
      `${color(io, ctx, '1;33', 'Terminal')}: xterm.js`,
      `${color(io, ctx, '1;33', 'CPU')}: ${navigator.hardwareConcurrency || 2} cores`,
      `${color(io, ctx, '1;33', 'Memory')}: ${navigator.deviceMemory ? `${navigator.deviceMemory} GB` : 'yours'}`,
      `${color(io, ctx, '1;33', 'Languages')}: Python 3.13 · Node · C · C++ · Java`,
      `${color(io, ctx, '1;33', 'Tools')}: docker · kubectl · act · pip · npm`,
    ];
    ctx.out(io, `${Array.from({ length: Math.max(logo.length, info.length) }, (_, i) => `${color(io, ctx, '1;36', (logo[i] || '').padEnd(24))} ${info[i] || ''}`).join('\n')}\n`);
    return 0;
  };

  const notHere = (what, instead) => async (args, io, ctx) => { ctx.err(io, `${what}${instead ? `\n${instead}` : ''}\n`); return 1; };

  const base = {
    ls, dir: ls, ll: (a, io, ctx) => ls(['-l', ...a], io, ctx),
    nano: edit, vi: edit, vim: edit, nvim: edit, code: edit, edit, emacs: edit, micro: edit, pico: edit,
    open: async (args, io, ctx) => { const f = args[0]; if (!f) { ctx.err(io, 'open FILE\n'); return 1; } const abs = ctx.abs(f); if (!(await exists(ctx, abs))) { ctx.err(io, `open: ${f}: No such file or directory\n`); return 1; } hooks.openFile?.(abs); return 0; },
    less: (a, io, ctx) => ctx.exec(['cat', ...a.filter((x) => !x.startsWith('-'))], io), more: (a, io, ctx) => ctx.exec(['cat', ...a], io),
    tree, curl, diff, blocks, neofetch,
    wget: async (args, io, ctx) => {
      const url = args.find((a) => !a.startsWith('-'));
      const oi = args.indexOf('-O');
      const name = oi >= 0 ? args[oi + 1] : (url ? (new URL(/^https?:/.test(url) ? url : `https://${url}`).pathname.split('/').pop() || 'index.html') : null);
      if (!url) { ctx.err(io, 'wget: missing URL\n'); return 1; }
      if (!args.includes('-q')) ctx.err(io, `--  ${url}\nSaving to: ‘${name}’\n`);
      return curl(['-s', '-o', name, url], io, ctx);
    },
    clear: async () => { api.clear(); return 0; }, reset: async () => { api.clear(); return 0; }, cls: async () => { api.clear(); return 0; },
    history: async (args, io, ctx) => {
      if (args[0] === '-c') { api.histories.shell.length = 0; api.saveHistory(); return 0; }
      const n = Number(args[0]) || api.histories.shell.length;
      const h = api.histories.shell;
      ctx.out(io, h.slice(-n).map((l, i) => `${String(h.length - Math.min(n, h.length) + i + 1).padStart(5)}  ${l}\n`).join(''));
      return 0;
    },
    exit: async () => { hooks.onExit?.(); return 0; }, logout: async () => { hooks.onExit?.(); return 0; },
    help: async (args, io, ctx) => {
      if (args[0]) return base.man(args, io, ctx);
      ctx.out(io, `${color(io, ctx, '1', 'DEVSPAXE Linux')} — a terminal in your browser. ${color(io, ctx, '2', 'man COMMAND for details.')}\n\n${CATEGORIES.map(([cat, cmds]) => `  ${color(io, ctx, '1;36', cat.padEnd(15))}${cmds}`).join('\n')}\n\n  ${color(io, ctx, '2', 'Keys: Tab completes · ↑/↓ history · Ctrl+C stops · Ctrl+L clears · Ctrl+A/E start/end of line')}\n  ${color(io, ctx, '2', 'Pipes |, redirects > >> <, &&, ||, loops and if work like bash.')}\n`);
      return 0;
    },
    man: async (args, io, ctx) => {
      const name = args[0];
      if (!name) { ctx.err(io, 'What manual page do you want?\n'); return 1; }
      const m = MANUAL[name] || MANUAL[{ python: 'python3', pip3: 'pip', vim: 'nano', vi: 'nano', code: 'nano', 'c++': 'g++', cc: 'gcc', clang: 'gcc', k: 'kubectl' }[name]];
      if (!m) { ctx.err(io, `No manual entry for ${name}${ctx.has(name) ? ` — try: ${name} --help` : ''}\n`); return 16; }
      ctx.out(io, `${color(io, ctx, '1', name.toUpperCase())}\n    ${m}\n`);
      return 0;
    },
    sudo: async (args, io, ctx) => { if (!args.length) { ctx.err(io, 'usage: sudo COMMAND\n'); return 1; } return ctx.exec(args.filter((a) => a !== '-E'), io); },
    su: notHere('su: there’s one user here (student), and it can already do everything.'),
    apt: notHere('apt: this terminal can’t install system packages.', 'Instead: pip install PACKAGE (Python) · npm install PACKAGE (Node) · docker run alpine (a whole Linux to play in)'),
    'apt-get': notHere('apt-get: this terminal can’t install system packages.', 'Instead: pip install PACKAGE (Python) · npm install PACKAGE (Node)'),
    brew: notHere('brew: this terminal can’t install system packages.', 'Instead: pip install PACKAGE (Python) · npm install PACKAGE (Node)'),
    ssh: notHere('ssh: a browser tab can’t open connections to other machines.'),
    ping: notHere('ping: a browser tab can’t send ping packets. curl https://… tells you if a site answers.'),
    make: notHere('make: not available here.', 'Run the commands yourself, e.g.: g++ main.cpp -o app && ./app'),
    uptime: async (a, io, ctx) => { const m = Math.floor(performance.now() / 60000); ctx.out(io, ` ${new Date().toTimeString().slice(0, 8)} up ${m < 60 ? `${m} min` : `${Math.floor(m / 60)}:${String(m % 60).padStart(2, '0')}`},  1 user,  load average: 0.08, 0.03, 0.01\n`); return 0; },
    free: async (a, io, ctx) => {
      const total = (navigator.deviceMemory || 4) * 1024;
      const used = Math.round((performance.memory?.usedJSHeapSize || 120e6) / 1048576);
      const h = a.includes('-h');
      const f = (mb) => (h ? `${mb >= 1024 ? `${(mb / 1024).toFixed(1)}Gi` : `${mb}Mi`}` : String(mb * 1024));
      ctx.out(io, `               total        used        free\nMem:    ${f(total).padStart(12)}${f(used).padStart(12)}${f(total - used).padStart(12)}\n`);
      return 0;
    },
    df: async (a, io, ctx) => {
      const est = await navigator.storage?.estimate?.().catch(() => null);
      const total = est?.quota || 1e10;
      const used = est?.usage || 0;
      const h = (n) => (a.includes('-h') ? `${(n / 1e9).toFixed(1)}G` : String(Math.round(n / 1024)));
      ctx.out(io, `Filesystem      Size  Used Avail Use% Mounted on\nbrowser        ${h(total).padStart(5)} ${h(used).padStart(5)} ${h(total - used).padStart(5)} ${String(Math.round((used / total) * 100)).padStart(3)}% /\n`);
      return 0;
    },
    du: async (args, io, ctx) => {
      const dir = args.find((a) => !a.startsWith('-')) || '.';
      let total = 0;
      const walk = async (p) => { let es; try { es = await ctx.fs.readdir(ctx.host(p)); } catch { const s = await ctx.fs.stat(ctx.host(p)).catch(() => null); total += s?.size || 0; return; } for (const e of es) { if (e.dir) await walk(`${p}/${e.name}`); else total += (await ctx.fs.stat(ctx.host(`${p}/${e.name}`)).catch(() => null))?.size || 0; } };
      await walk(ctx.abs(dir));
      ctx.out(io, `${fmtSize(total, args.some((a) => a.includes('h')))}\t${dir}\n`);
      return 0;
    },
    stat: async (args, io, ctx) => {
      const f = args[0];
      const s = f && (await ctx.fs.stat(ctx.host(ctx.abs(f))).catch(() => null));
      if (!s) { ctx.err(io, `stat: cannot statx '${f ?? ''}': No such file or directory\n`); return 1; }
      ctx.out(io, `  File: ${f}\n  Size: ${s.size ?? 4096}\t${s.dir ? 'directory' : 'regular file'}\nAccess: (0${s.dir ? 755 : 644})  Uid: ( 1000/ ${ctx.vars.USER})\n`);
      return 0;
    },
    ps: async (a, io, ctx) => { ctx.out(io, `    PID TTY          TIME CMD\n      1 pts/${api.sessionId}    00:00:00 sh\n${api.running().map((c, i) => `    ${String(100 + i).padStart(3)} pts/${api.sessionId}    00:00:00 ${c}\n`).join('')}    ${String(200).padStart(3)} pts/${api.sessionId}    00:00:00 ps\n`); return 0; },
    top: async (a, io, ctx) => { ctx.out(io, `top - ${new Date().toTimeString().slice(0, 8)} up, 1 user\nTasks: ${1 + api.running().length} total\n\n    PID USER      %CPU %MEM COMMAND\n      1 ${ctx.vars.USER}    0.0  0.1 sh\n${ctx.isTty(io) ? '\x1b[2m(a snapshot — top doesn’t refresh here)\x1b[0m\n' : ''}`); return 0; },
    kill: notHere('kill: press Ctrl+C to stop what’s running in a tab.'),
    base64: async (args, io, ctx) => {
      const decode = args.includes('-d') || args.includes('--decode');
      const file = args.find((a) => !a.startsWith('-'));
      const text = file ? await ctx.fs.readFile(ctx.host(ctx.abs(file))) : await ctx.stdinOf(io);
      try { ctx.out(io, decode ? new TextDecoder().decode(Uint8Array.from(atob(text.replace(/\s+/g, '')), (c) => c.charCodeAt(0))) : `${btoa(String.fromCharCode(...new TextEncoder().encode(text))).replace(/(.{76})/g, '$1\n')}\n`); return 0; } catch { ctx.err(io, 'base64: invalid input\n'); return 1; }
    },
    sha256sum: async (args, io, ctx) => {
      const files = args.filter((a) => !a.startsWith('-'));
      for (const f of files.length ? files : ['-']) {
        const bytes = f === '-' ? new TextEncoder().encode(await ctx.stdinOf(io)) : await tfs.fs.readBytes(ctx.host(ctx.abs(f))).catch(() => null);
        if (!bytes) { ctx.err(io, `sha256sum: ${f}: No such file or directory\n`); return 1; }
        const h = [...new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))].map((b) => b.toString(16).padStart(2, '0')).join('');
        ctx.out(io, `${h}  ${f}\n`);
      }
      return 0;
    },
    rev: async (args, io, ctx) => { const t = args[0] ? await ctx.fs.readFile(ctx.host(ctx.abs(args[0]))) : await ctx.stdinOf(io); ctx.out(io, t.split('\n').map((l) => [...l].reverse().join('')).join('\n')); return 0; },
    nl: async (args, io, ctx) => { const t = args[0] ? await ctx.fs.readFile(ctx.host(ctx.abs(args[0]))) : await ctx.stdinOf(io); let n = 0; ctx.out(io, t.replace(/\n$/, '').split('\n').map((l) => (l.trim() ? `${String(++n).padStart(6)}\t${l}` : l)).join('\n') + '\n'); return 0; },
    file: async (args, io, ctx) => {
      for (const f of args) {
        const p = ctx.abs(f);
        const s = await ctx.fs.stat(ctx.host(p)).catch(() => null);
        if (!s) { ctx.out(io, `${f}: cannot open\n`); continue; }
        if (s.dir) { ctx.out(io, `${f}: directory\n`); continue; }
        const t = (await ctx.fs.readFile(ctx.host(p)).catch(() => '')).slice(0, 200);
        ctx.out(io, `${f}: ${t.startsWith('#!devspaxe-exec') ? 'ELF 64-bit executable (runs on the DEVSPAXE server)' : t.startsWith('#!') ? `script, ${t.split('\n')[0].slice(2)}` : /\.png$/.test(f) ? 'PNG image data' : /\.json$/.test(f) ? 'JSON text data' : 'ASCII text'}\n`);
      }
      return 0;
    },
    k: (args, io, ctx) => ctx.exec(['kubectl', ...args], io),
    minikube: async (args, io, ctx) => { ctx.out(io, args[0] === 'start' ? '😄  The cluster is already running, in this page.\n🏄  Done! kubectl is now configured to use "devspaxe"\n' : 'minikube: the cluster in this page is always on — use kubectl\n'); return 0; },
    kind: async (args, io, ctx) => { ctx.out(io, 'kind: the cluster in this page is always on — use kubectl\n'); return 0; },
  };

  return {
    ...base,
    ...makeLangCommands(api),
    docker: makeDockerCommand(api),
    kubectl: makeKubectlCommand(api),
    act: makeActCommand(api),
    git: makeGitCommand(api),
    'docker-compose': (args, io, ctx) => ctx.exec(['docker', 'compose', ...args], io),
  };
}

export const commandNames = (builtins) => [...new Set([...SHELL_BUILTINS, ...Object.keys(builtins), 'node', 'npm', 'npx'])].filter((n) => !n.startsWith('devspaxe')).sort();
