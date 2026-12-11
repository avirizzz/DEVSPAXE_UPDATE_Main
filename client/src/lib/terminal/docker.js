import { buildImage, runContainer } from '../dockerRun';
import { parse as parseYaml } from 'yaml';
import { makeSandboxShell } from '../sandboxShell';

// `docker` in the terminal. Builds and runs are real in the browser sandbox
// (see dockerRun.js): RUN lines execute, COPY copies, CMD runs. Images and
// containers are kept for the page's lifetime and shared by every terminal tab.

const images = []; // { repo, tag, id, created, image, size }
const containers = []; // { id, name, imageRef, command, created, status: 'running'|'exited', code, logs, ctrl, image }

const ADJ = ['brave', 'calm', 'eager', 'gentle', 'happy', 'jolly', 'keen', 'lucid', 'nifty', 'quirky', 'sharp', 'wise', 'zen', 'bold', 'cool'];
const NAMES = ['turing', 'lovelace', 'hopper', 'knuth', 'ritchie', 'torvalds', 'curie', 'noether', 'dijkstra', 'liskov', 'hamilton', 'babbage', 'shannon', 'kay', 'thompson'];
const pick = (a) => a[Math.floor(Math.random() * a.length)];
const hex = (n) => Array.from({ length: n }, () => Math.floor(Math.random() * 16).toString(16)).join('');
const OFFICIAL = /^(alpine|busybox|ubuntu|debian|node|python|nginx|httpd|redis|postgres|mysql|mongo|golang|openjdk|eclipse-temurin|ruby|php|rust|centos|fedora|amazonlinux)(:[\w.-]+)?$/;

const ago = (t) => { const s = Math.round((Date.now() - t) / 1000); return s < 60 ? `${s} second${s === 1 ? '' : 's'} ago` : s < 3600 ? `${Math.round(s / 60)} minute${Math.round(s / 60) === 1 ? '' : 's'} ago` : `${Math.round(s / 3600)} hours ago`; };
const sizeOf = (base = '') => (/alpine/.test(base) ? (/node/.test(base) ? '163MB' : /python/.test(base) ? '58.9MB' : '7.8MB') : /slim/.test(base) ? (/python/.test(base) ? '155MB' : '240MB') : /busybox/.test(base) ? '4.3MB' : /ubuntu/.test(base) ? '78.1MB' : /node/.test(base) ? '1.1GB' : /python/.test(base) ? '1.02GB' : /nginx/.test(base) ? '192MB' : '128MB');
const table = (rows) => {
  const widths = rows[0].map((_, i) => Math.max(...rows.map((r) => String(r[i]).length)) + 3);
  return `${rows.map((r) => r.map((v, i) => (i === r.length - 1 ? String(v) : String(v).padEnd(widths[i]))).join('').trimEnd()).join('\n')}\n`;
};
const shellQuote = (a) => (/^[\w@%+=:,./-]+$/.test(a) ? a : `'${a.replace(/'/g, "'\\''")}'`);
const SKIP = new Set(['node_modules', '.git', '__pycache__', '.venv']);

function findImage(ref) {
  const i = ref.lastIndexOf(':');
  const hasTag = i > 0 && !ref.slice(i).includes('/');
  const repo = hasTag ? ref.slice(0, i) : ref;
  const tag = hasTag ? ref.slice(i + 1) : 'latest';
  return images.find((x) => x.repo === repo && x.tag === tag) || (ref.length >= 4 ? images.find((x) => x.id.startsWith(ref)) : null) || null;
}
const findContainer = (ref) => containers.find((c) => c.name === ref || c.id.startsWith(ref));

// a shell inside a container's filesystem, typed into (docker run -it … sh, docker exec -it …, kubectl exec -it …)
export async function containerShell(api, root, { cwd = '/', env = {}, user = 'root', hostname }) {
  let lineCtrl = new AbortController();
  const signal = { get aborted() { return lineCtrl.signal.aborted; } };
  const sh = await makeSandboxShell({ root, cwd, env, user, hostname, signal, input: { line: (p) => api.readLine(p).then((l) => (l === false ? null : l)), all: api.readAll } });
  const off = api.trapInterrupt(() => { lineCtrl.abort(); sh.killRunning?.(); });
  let code = 0;
  try {
    for (;;) {
      const line = await api.readLine(`${user}@${hostname}:${sh.shell.cwd}${user === 'root' ? '#' : '$'} `, { history: api.histories.container, continuation: true });
      if (line === null) { api.write('exit\r\n'); break; }
      if (line === false || !line.trim()) continue;
      const m = line.trim().match(/^exit(?:\s+(\d+))?$/);
      if (m) { code = Number(m[1] || 0); break; }
      lineCtrl = new AbortController();
      code = await sh.shell.run(line, { onOutput: (t) => api.write(t) });
    }
  } finally { off(); sh.stop(); }
  return code;
}

export function makeDockerCommand(api) {
  const { tfs } = api;

  async function readContext(ctx, dir) {
    const files = {};
    let count = 0;
    const walk = async (abs, rel) => {
      let entries;
      try { entries = await ctx.fs.readdir(ctx.host(abs)); } catch { return; }
      for (const e of entries) {
        if (count > 400) return;
        if (e.dir) { if (!SKIP.has(e.name)) await walk(`${abs}/${e.name}`, `${rel}${e.name}/`); continue; }
        try { files[`${rel}${e.name}`] = await ctx.fs.readFile(ctx.host(`${abs}/${e.name}`)); count++; } catch { /* unreadable */ }
      }
    };
    await walk(dir, '');
    return files;
  }

  async function pull(ref, io, ctx, { quiet = false } = {}) {
    const name = ref.includes(':') ? ref : `${ref}:latest`;
    const [repo, tag] = name.split(':');
    if (!OFFICIAL.test(name)) {
      ctx.err(io, `Error response from daemon: pull access denied for ${repo}, repository does not exist or may require 'docker login'\n`);
      return null;
    }
    if (!quiet) ctx.out(io, `${tag}: Pulling from library/${repo}\n${hex(12)}: Pull complete\nDigest: sha256:${hex(64)}\nStatus: Downloaded newer image for ${name}\ndocker.io/library/${name}\n`);
    const built = await buildImage(`FROM ${name}\n`, { onLog: () => {} });
    if (!built.ok) return null;
    const img = { repo, tag, id: built.image.id, created: Date.now(), image: built.image, size: sizeOf(name) };
    images.push(img);
    return img;
  }

  async function build(args, io, ctx) {
    const tags = [];
    let file = null;
    const buildArgs = {};
    let path = null;
    for (let k = 0; k < args.length; k++) {
      const a = args[k];
      if (a === '-t' || a === '--tag') tags.push(args[++k]);
      else if (a.startsWith('--tag=')) tags.push(a.slice(6));
      else if (a === '-f' || a === '--file') file = args[++k];
      else if (a === '--build-arg') { const kv = args[++k] || ''; buildArgs[kv.split('=')[0]] = kv.slice(kv.indexOf('=') + 1); }
      else if (a === '--target' || a === '--platform' || a === '--progress') k++;
      else if (!a.startsWith('-')) path = a;
    }
    if (!path) { ctx.err(io, 'ERROR: docker buildx build requires 1 argument\nUsage:  docker build [OPTIONS] PATH\n(usually: docker build -t my-app .)\n'); return 1; }
    const img = await buildDir(ctx.abs(path), { file: file ? ctx.abs(file) : null, fileLabel: file, tags, buildArgs, log: (t) => ctx.out(io, t), io, ctx });
    return img ? 0 : 1;
  }

  // docker build's work: the Dockerfile in `dir`, its files as the context → the new image (or null)
  async function buildDir(dir, { file = null, fileLabel = null, tags = [], buildArgs = {}, log, io, ctx }) {
    let dockerfile;
    try { dockerfile = await ctx.fs.readFile(ctx.host(file || `${dir}/Dockerfile`)); } catch {
      ctx.err(io, `ERROR: failed to solve: failed to read dockerfile: open ${fileLabel || 'Dockerfile'}: no such file or directory\n`);
      return null;
    }
    const files = await readContext(ctx, dir);
    log(`[+] Building (context: ${Object.keys(files).length} file${Object.keys(files).length === 1 ? '' : 's'})\n`);
    const built = await buildImage(dockerfile, {
      files, buildArgs, signal: api.signal,
      onLog: log,
      onFiles: async (added) => { for (const [name, text] of Object.entries(added)) await ctx.fs.writeFile(ctx.host(`${dir}/${name}`), text); },
    });
    if (!built.ok) return null;
    const base = built.image.base || '';
    let entry = null;
    for (const t of tags.length ? tags : [null]) {
      const [repo, tag = 'latest'] = t ? t.split(/:(?=[^/]+$)/) : ['<none>', '<none>'];
      for (const old of images.filter((i) => i.repo === repo && i.tag === tag && repo !== '<none>')) { old.repo = '<none>'; old.tag = '<none>'; }
      entry = { repo, tag, id: built.image.id, created: Date.now(), image: built.image, size: sizeOf(base) };
      images.push(entry);
      if (t) log(`Successfully tagged ${repo}:${tag}\n`);
    }
    tfs.save();
    return entry;
  }

  // a container in the background (docker run -d, compose): output kept in c.logs and sent to c.listeners
  function launch(img, { name, env = {}, command = '', overrides = {} }) {
    const image = { ...img.image, ...overrides };
    const c = { id: hex(12), name, imageRef: img.repo === '<none>' ? img.id : `${img.repo}:${img.tag}`, command: command || image.cmd || '', created: Date.now(), status: 'running', code: null, logs: '', image, ctrl: new AbortController(), listeners: new Set() };
    containers.push(c);
    const emit = (t) => { c.logs = `${c.logs}${t}`.slice(-100_000); c.listeners.forEach((l) => l(t)); };
    c.done = runContainer(image, { env: { ...env, HOSTNAME: c.id }, command, signal: c.ctrl.signal, onOutput: emit, onNote: (t) => emit(`(${t})\n`) })
      .catch((e) => { emit(`${e.message}\n`); return 1; })
      .then((code) => { Object.assign(c, { status: 'exited', code: c.ctrl.signal.aborted ? 137 : code, finished: Date.now() }); c.listeners.forEach((l) => l(null)); return c.code; });
    return c;
  }

  async function run(args, io, ctx) {
    const env = {};
    let interactive = false;
    let rm = false;
    let detach = false;
    let name = null;
    let workdir = null;
    let entrypoint = null;
    let user = null;
    let k = 0;
    const notes = [];
    for (; k < args.length; k++) {
      const a = args[k];
      if (!a.startsWith('-')) break;
      if (/^-[it]+$/.test(a) || a === '--interactive' || a === '--tty') interactive = true;
      else if (a === '--rm') rm = true;
      else if (a === '-d' || a === '--detach') detach = true;
      else if (/^-[dit]+$/.test(a)) { interactive = /[it]/.test(a); detach = a.includes('d'); }
      else if (a === '-e' || a === '--env') { const kv = args[++k] || ''; const eq = kv.indexOf('='); env[eq < 0 ? kv : kv.slice(0, eq)] = eq < 0 ? (ctx.vars[kv] ?? '') : kv.slice(eq + 1); }
      else if (a.startsWith('-e') || a.startsWith('--env=')) { const kv = a.replace(/^(-e|--env=)/, ''); env[kv.split('=')[0]] = kv.slice(kv.indexOf('=') + 1); }
      else if (a === '--name') name = args[++k];
      else if (a.startsWith('--name=')) name = a.slice(7);
      else if (a === '-w' || a === '--workdir') workdir = args[++k];
      else if (a === '--entrypoint') entrypoint = args[++k];
      else if (a === '-u' || a === '--user') user = args[++k];
      else if (a === '-p' || a === '--publish') notes.push(`-p ${args[++k]}: ports can't be published from the browser sandbox — the app still runs inside`);
      else if (a === '-v' || a === '--volume' || a === '--mount') notes.push(`${a} ${args[++k]}: volumes aren't supported here — COPY the files in instead`);
      else if (/^--(network|hostname|platform|restart|memory|cpus|env-file|add-host|label)$/.test(a)) k++;
    }
    const ref = args[k];
    if (!ref) { ctx.err(io, '"docker run" requires at least 1 argument.\nUsage:  docker run [OPTIONS] IMAGE [COMMAND] [ARG...]\n'); return 125; }
    const cmdArgs = args.slice(k + 1);
    let img = findImage(ref);
    if (!img) {
      ctx.err(io, `Unable to find image '${ref.includes(':') ? ref : `${ref}:latest`}' locally\n`);
      img = await pull(ref, io, ctx);
      if (!img) return 125;
    }
    if (name && findContainer(name)) { ctx.err(io, `docker: Error response from daemon: Conflict. The container name "/${name}" is already in use.\n`); return 125; }
    for (const n of notes) ctx.err(io, `(${n})\n`);
    const image = { ...img.image, ...(workdir ? { workdir } : {}), ...(user ? { user } : {}), ...(entrypoint ? { entrypoint: JSON.stringify([entrypoint]) } : {}) };
    const id = hex(12);
    const c = { id, name: name || `${pick(ADJ)}_${pick(NAMES)}`, imageRef: img.repo === '<none>' ? img.id : `${img.repo}:${img.tag}`, command: cmdArgs.join(' ') || (image.cmd || ''), created: Date.now(), status: 'running', code: null, logs: '', image };

    // an interactive shell inside it
    const wantsShell = interactive && ((cmdArgs.length && /^(\/bin\/)?(sh|bash|ash)$/.test(cmdArgs[0]) && cmdArgs.length === 1) || (!cmdArgs.length && !image.cmd && !image.entrypoint && /alpine|busybox|ubuntu|debian|centos|fedora/.test(image.base || '')));
    if (wantsShell && !detach) {
      if (!rm) containers.push(c);
      const code = await containerShell(api, image.root, { cwd: image.workdir, env: { ...image.env, ...env, HOSTNAME: id }, user: image.user || 'root', hostname: id });
      Object.assign(c, { status: 'exited', code, finished: Date.now() });
      return code;
    }

    const ctrl = new AbortController();
    c.ctrl = ctrl;
    if (!rm || detach) containers.push(c);
    const command = cmdArgs.map(shellQuote).join(' ');
    let note = null;
    const started = runContainer(image, {
      env, command, signal: ctrl.signal,
      onOutput: (t) => { c.logs = `${c.logs}${t}`.slice(-100_000); if (!detach) ctx.out(io, t); },
      onNote: (t) => { note = t; },
    }).then((code) => {
      Object.assign(c, { status: 'exited', code: ctrl.signal.aborted ? 137 : code, finished: Date.now() });
      if (rm) containers.splice(containers.indexOf(c), 1);
      return c.code;
    });
    if (detach) { ctx.out(io, `${id}${hex(52)}\n`); return 0; }
    const off = api.onInterrupt(() => ctrl.abort());
    try {
      const code = await started;
      if (note && ctx.isTty(io)) ctx.err(io, `\x1b[2m(${note})\x1b[0m\n`);
      return code;
    } finally { off(); }
  }

  // ── docker compose ──
  const COMPOSE_FILES = ['compose.yaml', 'compose.yml', 'docker-compose.yml', 'docker-compose.yaml'];
  async function compose(args, io, ctx) {
    const tty = ctx.isTty(io);
    const col = (code, t) => (tty ? `\x1b[${code}m${t}\x1b[0m` : t);
    let file = null;
    let k = 0;
    for (; k < args.length && args[k].startsWith('-'); k++) if (args[k] === '-f' || args[k] === '--file') file = args[++k];
    const [verb = 'help', ...rest] = args.slice(k);
    if (verb === 'help' || verb === '--help') {
      ctx.out(io, 'Usage:  docker compose [-f FILE] COMMAND\n\n  up [-d]        build what needs building, start every service (and show their output)\n  down           stop and remove the containers\n  ps             list them\n  logs [-f] [S]  their output\n  build          just build the images\n  run S [CMD]    run one service once\n  config         the file, as compose reads it\n');
      return 0;
    }
    let path = file ? ctx.abs(file) : null;
    if (!path) for (const f of COMPOSE_FILES) { if (await ctx.fs.stat(ctx.host(`${ctx.cwd}/${f}`)).catch(() => null)) { path = `${ctx.cwd}/${f}`; break; } }
    if (!path) { ctx.err(io, `no configuration file provided: not found — put a compose.yaml (or docker-compose.yml) here\n`); return 1; }
    let spec;
    try { spec = parseYaml(await ctx.fs.readFile(ctx.host(path))) || {}; } catch (e) { ctx.err(io, `${path.split('/').pop()}: ${String(e.message).split('\n')[0]}\n`); return 1; }
    const services = spec.services || {};
    const names = Object.keys(services);
    if (!names.length) { ctx.err(io, 'no services in the compose file — add a services: section\n'); return 1; }
    const dir = path.slice(0, path.lastIndexOf('/'));
    const project = (spec.name || dir.split('/').pop() || 'project').toLowerCase().replace(/[^a-z0-9_-]+/g, '');
    const cname = (s) => `${project}-${s}-1`;
    // start order: what a service depends_on comes first
    const order = [];
    const visit = (s, seen = new Set()) => {
      if (order.includes(s)) return;
      if (seen.has(s)) throw new Error(`depends_on goes round in a circle at "${s}"`);
      seen.add(s);
      const deps = services[s]?.depends_on;
      for (const d of Array.isArray(deps) ? deps : Object.keys(deps || {})) { if (!services[d]) throw new Error(`service "${s}" depends on undefined service "${d}"`); visit(d, seen); }
      order.push(s);
    };
    try { names.forEach((s) => visit(s)); } catch (e) { ctx.err(io, `${e.message}\n`); return 1; }
    const svcEnv = async (svc) => {
      const env = {};
      for (const f of [].concat(svc.env_file || [])) {
        try { for (const line of (await ctx.fs.readFile(ctx.host(`${dir}/${f}`))).split('\n')) { const m = line.match(/^\s*([A-Za-z_]\w*)\s*=\s*(.*)$/); if (m) env[m[1]] = m[2].replace(/^["']|["']$/g, ''); } } catch { /* missing env file */ }
      }
      const e = svc.environment;
      if (Array.isArray(e)) for (const kv of e) { const i = String(kv).indexOf('='); env[i < 0 ? kv : kv.slice(0, i)] = i < 0 ? ctx.vars[kv] ?? '' : kv.slice(i + 1); }
      else Object.assign(env, Object.fromEntries(Object.entries(e || {}).map(([a, b]) => [a, b == null ? '' : String(b)])));
      return env;
    };
    const commandOf = (svc) => (svc.command == null ? '' : Array.isArray(svc.command) ? svc.command.map((a) => shellQuote(String(a))).join(' ') : String(svc.command));
    const imageFor = async (s, { rebuild = false } = {}) => {
      const svc = services[s];
      if (svc.build) {
        const tag = svc.image || `${project}-${s}`;
        if (!rebuild) { const have = findImage(tag); if (have) return have; }
        const b = typeof svc.build === 'string' ? { context: svc.build } : svc.build;
        const ctxDir = ctx.abs(`${dir}/${b.context || '.'}`);
        ctx.out(io, `${col('1', `[+] Building ${s}`)}\n`);
        const pre = col('2', `${s} `);
        return buildDir(ctxDir, { file: b.dockerfile ? ctx.abs(`${ctxDir}/${b.dockerfile}`) : null, fileLabel: b.dockerfile, tags: [tag], buildArgs: b.args || {}, log: (t) => ctx.out(io, t.split('\n').map((l, i, a) => (i === a.length - 1 && !l ? '' : `${pre}${l}`)).join('\n')), io, ctx });
      }
      if (!svc.image) { ctx.err(io, `service "${s}" has neither an image nor a build section\n`); return null; }
      return findImage(svc.image) || pull(svc.image, io, ctx, { quiet: true });
    };
    const mine = () => containers.filter((c) => c.project === project);

    if (verb === 'config') { ctx.out(io, `name: ${project}\nservices:\n${order.map((s) => `  ${s}:\n${Object.entries(services[s]).map(([a, b]) => `    ${a}: ${JSON.stringify(b)}`).join('\n')}`).join('\n')}\n`); return 0; }
    if (verb === 'build') { for (const s of order) if (services[s].build && !(await imageFor(s, { rebuild: true }))) return 1; return 0; }
    if (verb === 'ps') {
      ctx.out(io, table([['NAME', 'IMAGE', 'SERVICE', 'STATUS'], ...mine().map((c) => [c.name, c.imageRef, c.service, c.status === 'running' ? `Up ${ago(c.created).replace(' ago', '')}` : `Exited (${c.code})`])]));
      return 0;
    }
    if (verb === 'down') {
      for (const c of mine().reverse()) {
        c.ctrl?.abort();
        containers.splice(containers.indexOf(c), 1);
        ctx.out(io, ` ${col('32', '✔')} Container ${c.name}  Removed\n`);
      }
      ctx.out(io, ` ${col('32', '✔')} Network ${project}_default  Removed\n`);
      return 0;
    }
    const attach = async (list) => {
      const width = Math.max(...list.map((c) => c.service.length)) + 2;
      const colors = ['36', '33', '32', '35', '34', '31'];
      const offs = [];
      await new Promise((resolve) => {
        let live = list.length;
        if (!live) { resolve(); return; }
        list.forEach((c, i) => {
          const pre = col(colors[i % colors.length], `${c.service.padEnd(width)}| `);
          let partial = '';
          const l = (t) => {
            if (t == null) {
              if (partial) ctx.out(io, `${pre}${partial}\n`);
              partial = '';
              ctx.out(io, `${col(colors[i % colors.length], c.service)} exited with code ${c.code}\n`);
              if (--live === 0) resolve();
              return;
            }
            const parts = (partial + t).split('\n');
            partial = parts.pop();
            for (const line of parts) ctx.out(io, `${pre}${line}\n`);
          };
          // what it printed before we attached, then what comes next
          if (c.logs) l(c.logs);
          if (c.status !== 'running') { l(null); return; }
          c.listeners.add(l);
          offs.push(() => c.listeners.delete(l));
        });
        offs.push(api.onInterrupt(() => { ctx.out(io, '\nGracefully stopping...\n'); list.forEach((c) => c.ctrl.abort()); }));
      });
      offs.forEach((f) => f());
    };
    if (verb === 'logs') {
      const follow = rest.includes('-f') || rest.includes('--follow');
      const only = rest.filter((a) => !a.startsWith('-'));
      const list = mine().filter((c) => !only.length || only.includes(c.service));
      const width = Math.max(0, ...list.map((c) => c.service.length)) + 2;
      for (const c of list) ctx.out(io, c.logs.replace(/\n$/, '').split('\n').filter((l, i, a) => l || i < a.length - 1).map((l) => `${c.service.padEnd(width)}| ${l}\n`).join(''));
      if (follow) await attach(list.filter((c) => c.status === 'running'));
      return 0;
    }
    if (verb === 'run') {
      const s = rest.find((a) => !a.startsWith('-'));
      if (!services[s]) { ctx.err(io, `no such service: ${s}\n`); return 1; }
      const img = await imageFor(s);
      if (!img) return 1;
      const cmdArgs = rest.slice(rest.indexOf(s) + 1);
      const c = launch(img, { name: `${project}-${s}-run-${hex(6)}`, env: await svcEnv(services[s]), command: cmdArgs.length ? cmdArgs.map(shellQuote).join(' ') : commandOf(services[s]), overrides: services[s].working_dir ? { workdir: services[s].working_dir } : {} });
      Object.assign(c, { project, service: s });
      const l = (t) => { if (t != null) ctx.out(io, t); };
      c.listeners.add(l);
      const off = api.onInterrupt(() => c.ctrl.abort());
      const code = await c.done;
      off();
      if (rest.includes('--rm')) containers.splice(containers.indexOf(c), 1);
      return code;
    }
    if (verb !== 'up' && verb !== 'start') { ctx.err(io, `unknown docker compose command: ${verb}\n`); return 1; }
    const detach = rest.includes('-d') || rest.includes('--detach');
    const rebuild = rest.includes('--build');
    const notes = new Set();
    const started = [];
    for (const s of order) {
      const svc = services[s];
      const img = await imageFor(s, { rebuild });
      if (!img) return 1;
      if (svc.ports) notes.add('ports: can’t be published from the browser — the services still run (a Node server in one is reachable from another at localhost:PORT)');
      if (svc.volumes) notes.add('volumes: aren’t supported here — COPY files in with the Dockerfile instead');
      for (const old of mine().filter((c) => c.service === s)) { old.ctrl?.abort(); containers.splice(containers.indexOf(old), 1); }
      const c = launch(img, { name: cname(s), env: await svcEnv(svc), command: commandOf(svc), overrides: { ...(svc.working_dir ? { workdir: svc.working_dir } : {}), ...(svc.entrypoint ? { entrypoint: JSON.stringify([].concat(svc.entrypoint)) } : {}) } });
      Object.assign(c, { project, service: s });
      started.push(c);
    }
    ctx.out(io, `${col('1', `[+] Running ${started.length}/${started.length}`)}\n ${col('32', '✔')} Network ${project}_default  Created\n${started.map((c) => ` ${col('32', '✔')} Container ${c.name}  Started\n`).join('')}`);
    for (const n of notes) ctx.err(io, col('2', `(${n})\n`));
    if (detach) return 0;
    ctx.out(io, col('2', 'Attaching to ' + started.map((c) => c.name).join(', ') + '\n'));
    await attach(started);
    return 0;
  }

  async function exec(args, io, ctx) {
    let k = 0;
    let interactive = false;
    for (; k < args.length && args[k].startsWith('-'); k++) if (/^-[it]+$/.test(args[k])) interactive = true;
    const c = findContainer(args[k] || '');
    if (!c) { ctx.err(io, `Error response from daemon: No such container: ${args[k] || ''}\n`); return 1; }
    if (c.status !== 'running') { ctx.err(io, `Error response from daemon: container ${c.id} is not running\n`); return 1; }
    const cmd = args.slice(k + 1);
    if (interactive && cmd.length === 1 && /^(\/bin\/)?(sh|bash|ash)$/.test(cmd[0])) return containerShell(api, c.image.root, { cwd: c.image.workdir, env: c.image.env, user: c.image.user || 'root', hostname: c.id });
    const { shell, stop } = await makeSandboxShell({ root: c.image.root, cwd: c.image.workdir, env: { ...c.image.env, HOSTNAME: c.id }, user: c.image.user || 'root', hostname: c.id, signal: api.signal });
    try { return await shell.exec(cmd, { onOutput: (t) => ctx.out(io, t) }); } finally { stop(); }
  }

  const HELP = `
Usage:  docker [OPTIONS] COMMAND

A container runner that works in your browser: builds really run your
Dockerfile (RUN, COPY, ENV, WORKDIR…) and containers really run their CMD.

Common Commands:
  build       Build an image from a Dockerfile        docker build -t my-app .
  run         Create and run a new container          docker run --rm my-app
                                                       docker run -it alpine sh
  images      List images
  ps          List containers (-a: also stopped ones)
  exec        Run a command in a running container
  logs        Show a container's output (-f: follow)
  stop        Stop a running container
  rm / rmi    Remove containers / images
  pull        Get an official base image (alpine, node, python…)
  compose     Several services from compose.yaml: up, down, ps, logs

Not here: ports to your machine, volumes, pushing to a registry.
`;

  return async function docker(args, io, ctx) {
    const [cmd, ...rest] = args;
    switch (cmd) {
      case undefined: case 'help': case '--help': case '-h': ctx.out(io, HELP.slice(1)); return 0;
      case '--version': case '-v': case 'version': ctx.out(io, 'Docker version 27.3.1 (DEVSPAXE — runs in your browser sandbox)\n'); return 0;
      case 'build': return build(rest, io, ctx);
      case 'buildx': return rest[0] === 'build' ? build(rest.slice(1), io, ctx) : 0;
      case 'run': return run(rest, io, ctx);
      case 'pull': { if (!rest[0]) { ctx.err(io, '"docker pull" requires exactly 1 argument.\n'); return 1; } return (await pull(rest[0], io, ctx)) ? 0 : 1; }
      case 'images': case 'image':
        if (cmd === 'image' && rest[0] === 'rm') return docker(['rmi', ...rest.slice(1)], io, ctx);
        ctx.out(io, table([['REPOSITORY', 'TAG', 'IMAGE ID', 'CREATED', 'SIZE'], ...[...images].reverse().map((i) => [i.repo, i.tag, i.id, ago(i.created), i.size])]));
        return 0;
      case 'ps': case 'container': {
        if (cmd === 'container' && rest[0] !== 'ls') return docker([rest[0], ...rest.slice(1)], io, ctx);
        const all = rest.includes('-a') || rest.includes('--all');
        const list = containers.filter((c) => all || c.status === 'running');
        if (rest.includes('-q')) { ctx.out(io, list.map((c) => `${c.id}\n`).join('')); return 0; }
        ctx.out(io, table([['CONTAINER ID', 'IMAGE', 'COMMAND', 'CREATED', 'STATUS', 'NAMES'], ...[...list].reverse().map((c) => [c.id, c.imageRef, `"${String(c.command).slice(0, 20)}${String(c.command).length > 20 ? '…' : ''}"`, ago(c.created), c.status === 'running' ? `Up ${ago(c.created).replace(' ago', '')}` : `Exited (${c.code}) ${ago(c.finished || c.created)}`, c.name])]));
        return 0;
      }
      case 'logs': {
        const follow = rest.includes('-f') || rest.includes('--follow');
        const c = findContainer(rest.filter((a) => !a.startsWith('-'))[0] || '');
        if (!c) { ctx.err(io, `Error response from daemon: No such container: ${rest[0] || ''}\n`); return 1; }
        ctx.out(io, c.logs);
        if (!follow) return 0;
        let shown = c.logs.length;
        while (c.status === 'running' && !api.aborted) {
          await new Promise((r) => setTimeout(r, 200));
          if (c.logs.length > shown) { ctx.out(io, c.logs.slice(shown)); shown = c.logs.length; }
        }
        return 0;
      }
      case 'stop': case 'kill': {
        let code = 0;
        for (const ref of rest.filter((a) => !a.startsWith('-'))) {
          const c = findContainer(ref);
          if (!c) { ctx.err(io, `Error response from daemon: No such container: ${ref}\n`); code = 1; continue; }
          c.ctrl?.abort();
          ctx.out(io, `${ref}\n`);
        }
        return code;
      }
      case 'rm': {
        let code = 0;
        const force = rest.includes('-f');
        for (const ref of rest.filter((a) => !a.startsWith('-'))) {
          const c = findContainer(ref);
          if (!c) { ctx.err(io, `Error response from daemon: No such container: ${ref}\n`); code = 1; continue; }
          if (c.status === 'running' && !force) { ctx.err(io, `Error response from daemon: cannot remove container "/${c.name}": container is running: stop the container before removing or force remove\n`); code = 1; continue; }
          c.ctrl?.abort();
          containers.splice(containers.indexOf(c), 1);
          ctx.out(io, `${ref}\n`);
        }
        return code;
      }
      case 'rmi': {
        let code = 0;
        for (const ref of rest.filter((a) => !a.startsWith('-'))) {
          const i = findImage(ref);
          if (!i) { ctx.err(io, `Error response from daemon: No such image: ${ref}\n`); code = 1; continue; }
          images.splice(images.indexOf(i), 1);
          ctx.out(io, `Untagged: ${i.repo}:${i.tag}\nDeleted: sha256:${i.id}${hex(52)}\n`);
        }
        return code;
      }
      case 'exec': return exec(rest, io, ctx);
      case 'info': ctx.out(io, `Client: Docker (DEVSPAXE)\nServer:\n Containers: ${containers.length}\n  Running: ${containers.filter((c) => c.status === 'running').length}\n Images: ${images.length}\n Operating System: the browser’s Node sandbox (WebContainer)\n`); return 0;
      case 'compose': return compose(rest, io, ctx);
      case 'login': case 'push': ctx.err(io, `docker ${cmd}: there’s no registry to talk to from the browser sandbox — images stay on this page\n`); return 1;
      default: ctx.err(io, `docker: '${cmd}' is not a docker command.\nSee 'docker --help'\n`); return 1;
    }
  };
}
