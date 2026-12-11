import { createShell } from './minish';
import { getWebContainer } from './webcontainer';
import { starterFor } from './starterFiles';

// A shell (minish) whose files and programs live in the browser's Node
// sandbox (WebContainer). `root` is a folder that plays "/" — a container's
// own filesystem, a CI job's machine — so `cat /app/hello.txt` finds the
// right file. Commands the shell doesn't know (node, npm, npx, python3) run
// for real in the sandbox. Everything that needs a real Linux machine —
// package managers, compilers, servers, system tools — is explained in one
// line and skipped, so the lines around it still run.

const ANSI = /\x1b\[[0-9;?]*[A-Za-z]|\x1b\][^\x07]*\x07/g; // eslint-disable-line no-control-regex

const NEEDS_LINUX = {};
const needs = (names, why) => names.split(' ').forEach((n) => { NEEDS_LINUX[n] = why; });
needs('apt-get apt aptitude dpkg', 'installs Debian/Ubuntu packages');
needs('apk', 'installs Alpine packages');
needs('yum dnf microdnf zypper pacman rpm', 'installs Linux packages');
needs('pip pip3 pipx poetry pipenv conda uv', 'installs Python packages');
needs('gem bundle bundler', 'installs Ruby gems');
needs('composer', 'installs PHP packages');
needs('curl wget', 'downloads from the internet');
needs('git', 'fetches code with git');
needs('ssh scp rsync', 'connects to other machines');
needs('docker podman', 'talks to Docker');
needs('kubectl helm', 'talks to a Kubernetes cluster');
needs('sudo su doas', 'runs as admin');
needs('adduser useradd addgroup groupadd usermod deluser passwd chpasswd', 'manages Linux users');
needs('systemctl service rc-service rc-update supervisorctl crontab', 'manages system services');
needs('update-ca-certificates locale-gen ldconfig setcap update-alternatives dpkg-reconfigure', 'configures the system');
needs('tar gzip gunzip unzip zip bzip2 xz zstd', 'packs/unpacks archives');
needs('gcc g++ cc c++ clang clang++ make cmake ninja', 'compiles C/C++');
needs('go', 'is the Go toolchain');
needs('rustc cargo rustup', 'is the Rust toolchain');
needs('javac java jar mvn gradle', 'needs Java');
needs('dotnet', 'needs .NET');
needs('ruby rails rake', 'needs Ruby');
needs('php', 'needs PHP');
needs('perl', 'needs Perl');
needs('deno bun', 'is another JavaScript runtime');
needs('ps top htop kill pkill killall free df du mount lsof netstat ss ip ifconfig ping nslookup dig nc telnet', 'looks at the machine itself');
const BUILDS = new Set('gcc g++ cc c++ clang clang++ make cmake ninja go rustc cargo javac mvn gradle dotnet'.split(' '));
const SERVERS = new Set('nginx httpd apache2 apachectl gunicorn uvicorn hypercorn waitress-serve flask django-admin redis-server postgres pg_ctl mysqld mongod caddy traefik php-fpm supervisord rabbitmq-server memcached'.split(' '));
const RUNNABLE = ['node', 'npm', 'npx', 'python3', 'python', 'yarn', 'pnpm'];

const rel = (p) => String(p).replace(/^\/+/, '') || '.';

// yarn / pnpm → the npm command that does the same
function npmFor(args) {
  const [sub, ...rest] = args;
  const keep = rest.filter((a) => !/^--(frozen-lockfile|immutable|prefer-offline|pure-lockfile|production|silent)$/.test(a));
  if (!sub || sub === 'install' || sub === 'i' || sub === 'add') return ['install', ...keep];
  if (sub === 'run' || sub === 'test' || sub === 'start') return [sub, ...rest];
  return ['run', sub, ...rest]; // yarn build → npm run build
}

/**
 * The part that starts programs in the sandbox, for a shell's `spawn`.
 * root: sandbox folder used as "/". onSkip(command, kind): something that needs a real machine was skipped.
 * pty: for a terminal — { size() → { cols, rows }, attach({ write, resize }) → detach }. A program that
 *   writes straight to the terminal and reads the keyboard gets a pseudo-terminal (node's REPL, prompts, colours).
 * → { spawn, stop() }
 */
export function createSandboxSpawn(wc, { root, signal, onSkip, pty } = {}) {
  const top = `${wc.workdir}/${rel(root)}`.replace(/\/\.$/, '');
  const running = new Set();
  const explained = new Set();
  let stopped = false;
  const exists = (p) => wc.fs.readFile(rel(p)).then(() => true, () => false);
  const note = (onOutput, key, long, short) => {
    onOutput(explained.has(key) ? `(${short})\n` : `(${long})\n`);
    explained.add(key);
  };

  const spawn = async (name, argv, { cwd: dir, env: vars, stdin, onOutput, tty = false, interactive = false }) => {
    if (stopped || signal?.aborted) return 137;
    let cmd = name;
    let args = argv;
    if (/^python(\d(\.\d+)?)?$/.test(cmd)) cmd = 'python3';
    if (cmd === 'python3' && args[0] === '-m' && /^(pip|pip3|venv|virtualenv|ensurepip|poetry)$/.test(args[1] || '')) {
      note(onOutput, args[1], `python -m ${args[1]} installs Python packages — that needs a real machine, so it's skipped here. The rest still runs.`, `python -m ${args[1]} skipped`);
      onSkip?.(args[1], 'other');
      return 0;
    }
    if (SERVERS.has(cmd)) {
      note(onOutput, cmd, `${cmd} starts a server that keeps running. The browser sandbox can't run ${cmd} itself — on a real machine, this is where your app comes up.`, `${cmd} skipped`);
      onSkip?.(cmd, 'server');
      return 0;
    }
    if (NEEDS_LINUX[cmd]) {
      note(onOutput, cmd, `${cmd} ${NEEDS_LINUX[cmd]} — that needs a real machine, so it's skipped here. The rest still runs.`, `${cmd} skipped`);
      onSkip?.(cmd, BUILDS.has(cmd) ? 'build' : 'other');
      return 0;
    }
    if (cmd === 'yarn' || cmd === 'pnpm') {
      const npmArgs = npmFor(args);
      onOutput(`(${cmd} isn't in the sandbox — running the npm equivalent: npm ${npmArgs.join(' ')})\n`);
      cmd = 'npm';
      args = npmArgs;
    }
    if (cmd === 'npm' && /^(i|install|ci|run|run-script|start|test|t)$/.test(args[0] || '') && !(args[0] === 'install' && args.slice(1).some((a) => !a.startsWith('-'))) && !(await exists(`${rel(dir)}/package.json`))) {
      const r = rel(root) === '.' ? '' : rel(root);
      const inside = `/${(r && rel(dir).startsWith(r) ? rel(dir).slice(r.length) : rel(dir)).replace(/^[/.]+/, '')}`;
      onOutput(`(there's no package.json in ${inside} — wrote a starter one so npm has something to read. Your own package.json replaces it.)\n`);
      await wc.fs.writeFile(`${rel(dir)}/package.json`, starterFor('package.json'));
    }
    if (cmd === 'npm' && args[0] === 'ci' && !(await exists(`${rel(dir)}/package-lock.json`)) && !(await exists(`${rel(dir)}/npm-shrinkwrap.json`))) {
      onOutput('(npm ci needs a package-lock.json, and there isn\'t one — running npm install instead, which also writes one.)\n');
      args = ['install', ...args.slice(1)];
    }
    // "/app/server.js" means the container's /app, not the sandbox's
    let mapped = args.map((a) => (a.startsWith('/') && !a.startsWith(wc.workdir) ? `${top}${a}` : a));
    // the sandbox's python3 ignores cwd: give it the script's full path
    if (cmd === 'python3') { const k = mapped.findIndex((a) => !a.startsWith('-')); if (k >= 0 && (k === 0 || !/^-[cm]$/.test(mapped[k - 1])) && !mapped[k].startsWith('/')) mapped = mapped.map((a, j) => (j === k ? `${wc.workdir}/${rel(dir)}/${a}`.replace('/./', '/') : a)); }
    const usePty = !!pty && tty && interactive;
    let proc;
    try {
      proc = await wc.spawn(cmd, mapped, {
        cwd: rel(dir),
        env: { npm_config_update_notifier: 'false', npm_config_fund: 'false', npm_config_audit: 'false', ...(usePty ? { FORCE_COLOR: '1' } : { npm_config_progress: 'false' }), ...vars, HOME: `${top}${vars.HOME || '/root'}` },
        ...(usePty ? { terminal: pty.size() } : {}),
      });
    } catch {
      return 127;
    }
    running.add(proc);
    let detach = null;
    if (usePty) {
      const w = proc.input.getWriter();
      detach = pty.attach({ write: (d) => { w.write(d).catch(() => {}); }, resize: (size) => { try { proc.resize(size); } catch { /* exited */ } } });
    } else if (stdin) { const w = proc.input.getWriter(); w.write(stdin).then(() => w.close()).catch(() => {}); }
    let first = true;
    let missing = false;
    const piped = proc.output.pipeTo(new WritableStream({
      write(d) {
        const text = tty ? String(d) : String(d).replace(ANSI, '').replace(/\r\n/g, '\n').replace(/\r/g, '');
        // the sandbox's own "not found" → one clear line instead
        if (first && /^\s*jsh: command not found/.test(text.replace(ANSI, ''))) { missing = true; return; }
        first = false;
        if (!missing) onOutput(text);
      },
    })).catch(() => {});
    const code = await proc.exit;
    await Promise.race([piped, new Promise((r) => setTimeout(r, 200))]);
    detach?.();
    running.delete(proc);
    if (missing || (code === 127 && first)) {
      onOutput(`sh: ${name}: not found — check the spelling. (The sandbox has node, npm, python3 and the usual shell commands.)\n`);
      return 127;
    }
    return code > 255 || code < 0 ? 1 : code; // some failures come back as 4294967294
  };

  return {
    spawn,
    stop() { stopped = true; running.forEach((p) => { try { p.kill(); } catch { /* gone */ } }); running.clear(); },
    /** stop what's running now, but keep accepting new programs (Ctrl+C) */
    killRunning() { running.forEach((p) => { try { p.kill(); } catch { /* gone */ } }); running.clear(); },
  };
}

/** The sandbox's files, for a shell (paths relative to the sandbox's folder). */
export function sandboxFs(wc) {
  return {
    readFile: (p) => wc.fs.readFile(rel(p), 'utf-8'),
    writeFile: async (p, text) => { const dir = rel(p).split('/').slice(0, -1).join('/'); if (dir) await wc.fs.mkdir(dir, { recursive: true }); await wc.fs.writeFile(rel(p), text); },
    mkdir: (p) => wc.fs.mkdir(rel(p), { recursive: true }),
    readdir: async (p) => (await wc.fs.readdir(rel(p), { withFileTypes: true })).map((e) => ({ name: e.name, dir: e.isDirectory() })),
    rm: (p) => wc.fs.rm(rel(p), { recursive: true, force: true }),
    stat: async (p) => {
      try { await wc.fs.readdir(rel(p)); return { dir: true }; } catch { /* not a folder */ }
      try { await wc.fs.readFile(rel(p)); return { dir: false }; } catch { return null; }
    },
  };
}

export const SANDBOX_COMMANDS = RUNNABLE;

/**
 * → { shell, stop(), killRunning() }  (shell: run(script, { onOutput }) / exec(argv, { onOutput }))
 * root: sandbox folder used as "/", cwd: starting folder inside it.
 * onSkip(command, kind): called when something that needs a real machine is skipped (kind: 'build' | 'server' | 'other').
 * input: { line(prompt), all() } when a person is typing (a terminal's `docker run -it … sh`).
 */
export async function makeSandboxShell({ root, cwd = '/', env = {}, user = 'root', hostname = 'sandbox', signal, onSkip, input = null } = {}) {
  const wc = await getWebContainer();
  await wc.fs.mkdir(rel(root), { recursive: true });
  const { spawn, stop, killRunning } = createSandboxSpawn(wc, { root, signal, onSkip });
  const shell = createShell({ fs: sandboxFs(wc), spawn, env, cwd, root: rel(root) === '.' ? '' : rel(root), user, hostname, signal, commands: RUNNABLE, input });
  return { shell, stop, killRunning };
}
