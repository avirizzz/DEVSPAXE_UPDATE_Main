import { parseDockerfile } from './dockerfile';
import { makeSandboxShell } from './sandboxShell';
import { getWebContainer } from './webcontainer';
import { starterFor, concreteName } from './starterFiles';

// Actually build and run a (small) Dockerfile in the browser: every
// instruction is applied to a folder that plays the image's filesystem, RUN
// lines really execute (and print), and CMD / ENTRYPOINT runs as the
// container — so even a two-line Dockerfile shows its output.
//
// It isn't Docker: there's no Linux kernel, so system packages (apt, apk),
// compilers and servers are skipped with a note. Shell commands, files, ENV,
// WORKDIR, USER, node, npm and python3 behave the way they would. Nothing is
// allowed to fail just because something is missing: a file you COPY but
// haven't added yet gets a starter version (and appears on the Files tab).

// What the base image would run if there's no CMD
const DEFAULT_CMD = [
  [/^(alpine|busybox|ubuntu|debian|centos|fedora|amazonlinux)/, ['sh']],
  [/^node/, ['node']],
  [/^python/, ['python3']],
  [/^(nginx|httpd|redis|postgres|mysql|mongo)/, null],
];

const short = () => Math.random().toString(16).slice(2, 14).padEnd(12, '0');
const isExec = (args) => /^\s*\[/.test(args);
const parseExec = (args) => { try { const v = JSON.parse(args); return Array.isArray(v) ? v.map(String) : null; } catch { return null; } };

// ENV A=1 B="two words"  /  ENV A 1
function parseEnv(args, expand) {
  const out = {};
  if (!/^\S+=/.test(args.trim())) { const m = args.trim().match(/^(\S+)\s+(.*)$/); if (m) out[m[1]] = expand(m[2].replace(/^["']|["']$/g, '')); return out; }
  const re = /([A-Za-z_]\w*)=("(?:[^"\\]|\\.)*"|'[^']*'|\S*)/g;
  let m;
  while ((m = re.exec(args))) out[m[1]] = m[2].startsWith("'") ? m[2].slice(1, -1) : expand(m[2].replace(/^"|"$/g, '').replace(/\\"/g, '"'));
  return out;
}
const expandVars = (s, vars) => String(s).replace(/\$\{([A-Za-z_]\w*)(?::-([^}]*))?\}|\$([A-Za-z_]\w*)/g, (_, a, def, b) => vars[a || b] ?? def ?? '');

const globRe = (g) => new RegExp(`^${g.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*\*/g, '§').replace(/\*/g, '[^/]*').replace(/§/g, '.*').replace(/\?/g, '.')}$`);

/** Which context files a COPY source means: "." (everything), "src/" (a folder), "package*.json" (a glob), "app.js". */
function matchContext(files, src) {
  const s = src.replace(/^\.\//, '').replace(/\/+$/, '');
  if (s === '.' || s === '') return Object.keys(files).map((f) => [f, f]);
  const folder = Object.keys(files).filter((f) => f.startsWith(`${s}/`)).map((f) => [f, f.slice(s.length + 1)]);
  if (folder.length) return folder;
  const re = globRe(s);
  return Object.keys(files).filter((f) => re.test(f)).map((f) => [f, f.split('/').pop()]);
}

const looksLikeFolder = (p) => p.endsWith('/') || (!/\.[\w-]+$/.test(p.split('/').pop()) && !/^(Makefile|Dockerfile|Gemfile|Procfile|Pipfile|LICENSE|README)$/i.test(p.split('/').pop()));

const OS_RELEASE = (base) => (/alpine/.test(base) ? 'NAME="Alpine Linux"\nID=alpine\nVERSION_ID=3.20\nPRETTY_NAME="Alpine Linux v3.20"\n'
  : /ubuntu/.test(base) ? 'NAME="Ubuntu"\nID=ubuntu\nVERSION_ID="24.04"\nPRETTY_NAME="Ubuntu 24.04 LTS"\n'
    : 'NAME="Debian GNU/Linux"\nID=debian\nVERSION_ID="12"\nPRETTY_NAME="Debian GNU/Linux 12 (bookworm)"\n');

// The program a container starts: ENTRYPOINT + CMD (or `command` instead of CMD)
function startArgv(image, command = '') {
  const entry = image.entrypoint ? (isExec(image.entrypoint) ? parseExec(image.entrypoint) : ['/bin/sh', '-c', image.entrypoint]) : null;
  const cmd = command.trim() ? ['/bin/sh', '-c', command.trim()] : image.cmd ? (isExec(image.cmd) ? parseExec(image.cmd) : ['/bin/sh', '-c', image.cmd]) : null;
  if (!entry) return cmd;
  // ENTRYPOINT in shell form ignores CMD; in exec form CMD becomes its arguments
  return isExec(image.entrypoint) ? [...entry, ...(cmd || [])] : entry;
}

/**
 * build → { ok, image } and logs through onLog(text). image is what `run` needs.
 * files: the build context { "app.js": "…" }. buildArgs: { NAME: "x" }.
 * onFiles(added): starter files that were added to the context because the Dockerfile needed them.
 */
export async function buildImage(text, { files: given = {}, buildArgs = {}, onLog = () => {}, onFiles = () => {}, signal } = {}) {
  let files = { ...given };
  const added = {};
  try {
    return await build();
  } finally {
    if (Object.keys(added).length) onFiles(added);
  }

  async function build() {
    let ins = parseDockerfile(text);
    const assumed = !ins.length || ins.find((i) => i.instr !== 'ARG')?.instr !== 'FROM';
    if (assumed) ins = [...parseDockerfile('FROM alpine:3.20'), ...ins].map((i) => ({ ...i, stage: 0 }));
    const wc = await getWebContainer();
    const id = short();
    const base = `img/${id}`;
    const stages = []; // { name, root, env, workdir, user, cmd, entrypoint, ports, base, skipped }
    let st = null;
    const globalArgs = {};
    const total = ins.length;

    const log = (s) => onLog(s.endsWith('\n') ? s : `${s}\n`);
    const addStarter = (name, why) => {
      const content = starterFor(name);
      files = { ...files, [name]: content };
      added[name] = content;
      log(`  (${name} ${why} — added a starter ${name.split('/').pop()} so this can go on. It's on the Files tab now: edit it to make it yours.)`);
      return content;
    };
    if (assumed) log('(no FROM line — assuming FROM alpine:3.20, a tiny Linux, so the lines you wrote can run)');

    for (const [n, i] of ins.entries()) {
      if (signal?.aborted) { log('Stopped.'); return { ok: false }; }
      const label = `#${n + 1} [${n + 1}/${total}] ${i.word.toUpperCase()} ${i.args}`.trim();
      log(label);
      const vars = { ...(st?.env || {}), ...(st?.args || {}) };
      switch (i.instr) {
        case 'FROM': {
          const from = stages.find((s) => s.name === i.image);
          const root = `${base}/s${stages.length}`;
          st = { name: i.alias || String(stages.length), root, env: { PATH: '/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin', ...(from?.env || {}) }, args: { ...globalArgs }, workdir: from?.workdir || '/', user: from?.user || 'root', cmd: from?.cmd ?? null, entrypoint: from?.entrypoint ?? null, ports: [...(from?.ports || [])], base: from ? from.base : i.image, skipped: [] };
          await wc.fs.mkdir(root, { recursive: true });
          for (const d of ['tmp', 'root', 'home', 'etc', 'usr/local/bin', 'usr/bin', 'var/log']) await wc.fs.mkdir(`${root}/${d}`, { recursive: true });
          if (from) { const sh = await makeSandboxShell({ root: '' }); await sh.shell.exec(['cp', '-r', `${from.root}/.`, root]); }
          else if (i.image !== 'scratch') {
            await wc.fs.writeFile(`${root}/etc/os-release`, OS_RELEASE(i.image));
            await wc.fs.writeFile(`${root}/etc/passwd`, 'root:x:0:0:root:/root:/bin/sh\n');
            await wc.fs.writeFile(`${root}/etc/hosts`, '127.0.0.1\tlocalhost\n::1\tlocalhost\n');
          }
          if (/node/.test(st.base) && !from) st.env.NODE_VERSION = '22';
          if (/python/.test(st.base) && !from) st.env.PYTHON_VERSION = '3.13';
          stages.push(st);
          log(from ? `  starts from the earlier stage “${i.image}”` : i.image === 'scratch' ? '  an empty image' : `  base image ${i.image}`);
          break;
        }
        case 'ARG': {
          const [name, def] = i.args.split('=');
          const v = buildArgs[name] ?? (def != null ? expandVars(def.replace(/^["']|["']$/g, ''), vars) : '');
          if (st) st.args[name] = v; else globalArgs[name] = v;
          log(`  ${name}=${v}${buildArgs[name] != null ? ' (from --build-arg)' : ''}  (only during the build)`);
          break;
        }
        case 'ENV': {
          const set = parseEnv(i.args, (s) => expandVars(s, vars));
          Object.assign(st.env, set);
          log(`  ${Object.entries(set).map(([k, v]) => `${k}=${v}`).join('  ')}`);
          break;
        }
        case 'WORKDIR': {
          const p = expandVars(i.args.replace(/^["']|["']$/g, ''), vars);
          st.workdir = p.startsWith('/') ? p : `${st.workdir.replace(/\/$/, '')}/${p}`;
          await wc.fs.mkdir(`${st.root}${st.workdir}`, { recursive: true });
          log(`  now in ${st.workdir}`);
          break;
        }
        case 'COPY':
        case 'ADD': {
          const parts = (isExec(i.args) ? parseExec(i.args) : i.args.split(/\s+/)) || [];
          if (parts.length < 2) { log('  (COPY needs a source and a destination — COPY app.js /app/ — skipped)'); break; }
          const dest = expandVars(parts.pop(), vars);
          const destAbs = dest.startsWith('/') ? dest : `${st.workdir.replace(/\/$/, '')}/${dest === '.' ? '' : dest}`;
          const intoDir = dest.endsWith('/') || dest === '.' || parts.length > 1 || parts.some((p) => /[*?]/.test(p) || p === '.' || p.endsWith('/'));
          let copied = 0;
          if (i.flags.from) {
            const src = stages.find((s) => s.name === i.flags.from || String(stages.indexOf(s)) === i.flags.from);
            if (!src) {
              log(`  (copies from the image “${i.flags.from}” — pulling other images needs Docker, so it's skipped here)`);
              break;
            }
            const sh = await makeSandboxShell({ root: '' });
            for (const p of parts) {
              await wc.fs.mkdir(`${st.root}${intoDir ? destAbs : destAbs.split('/').slice(0, -1).join('/')}`, { recursive: true });
              const code = await sh.shell.exec(['cp', '-r', `${src.root}${p.startsWith('/') ? p : `${src.workdir}/${p}`}`, `${st.root}${destAbs}`]);
              if (code === 0) copied++;
              else log(`  (${p} isn't in the “${src.name}” stage — nothing was made there, so nothing is copied)`);
            }
          } else if (/^https?:\/\//.test(parts[0])) {
            log('  (downloads from the internet — that needs a real machine, so it\'s skipped here)');
            break;
          } else {
            for (const p of parts) {
              let matches = matchContext(files, p);
              if (!matches.length) {
                const s = p.replace(/^\.\//, '');
                if (looksLikeFolder(s) && !/[*?]/.test(s)) {
                  await wc.fs.mkdir(`${st.root}${intoDir ? `${destAbs.replace(/\/$/, '')}/${s.replace(/\/+$/, '').split('/').pop()}` : destAbs}`, { recursive: true });
                  log(`  (${p} isn't in your files — copied an empty folder so the build can go on. Add files under ${s.replace(/\/+$/, '')}/ on the Files tab.)`);
                  continue;
                }
                const name = concreteName(s);
                addStarter(name, `isn't in your files`);
                matches = [[name, name.split('/').pop()]];
              }
              for (const [from, name] of matches) {
                const target = intoDir || matches.length > 1 ? `${destAbs.replace(/\/$/, '')}/${name}` : destAbs;
                const dir = target.split('/').slice(0, -1).join('/');
                if (dir) await wc.fs.mkdir(`${st.root}${dir}`, { recursive: true });
                await wc.fs.writeFile(`${st.root}${target}`, files[from] ?? '');
                copied++;
              }
            }
          }
          log(`  copied ${copied} file${copied === 1 ? '' : 's'} → ${destAbs.replace(/\/\.\/?$/, '/')}`);
          break;
        }
        case 'RUN': {
          const stage = st;
          const shellFor = await makeSandboxShell({ root: st.root, cwd: st.workdir, env: { ...st.env, ...st.args }, user: st.user, hostname: 'buildkitsandbox', signal, onSkip: (c, kind) => stage.skipped.push({ c, kind }) });
          const show = (s) => { for (const line of s.replace(/\n$/, '').split('\n')) log(`  ${line}`); };
          const argv = isExec(i.args) ? parseExec(i.args) : null;
          const code = argv ? await shellFor.shell.exec(argv, { onOutput: show }) : await shellFor.shell.run(i.args, { onOutput: show });
          if (code !== 0) { log(`ERROR: process "/bin/sh -c ${i.args.slice(0, 60)}" did not complete successfully: exit code ${code}`); return { ok: false }; }
          break;
        }
        case 'USER': st.user = expandVars(i.args, vars).split(':')[0]; log(`  later commands run as ${st.user}`); break;
        case 'EXPOSE': st.ports.push(...i.args.split(/\s+/).map((p) => p.split('/')[0])); log(`  the app listens on ${i.args} (publish it with docker run -p)`); break;
        case 'CMD': st.cmd = i.args; log('  (the default command — runs when the container starts, not now)'); break;
        case 'ENTRYPOINT': st.entrypoint = i.args; log('  (the program the container always runs)'); break;
        default: log('  (metadata only)');
      }
    }
    const final = stages[stages.length - 1];
    await ensureProgram(final);
    log(`Successfully built ${id.slice(0, 12)}`);
    return { ok: true, image: { ...final, id, assumed, skipped: stages.flatMap((s) => s.skipped) } };

    // CMD ["node", "server.js"] but no server.js: add a starter, so there's something to run
    async function ensureProgram(image) {
      const argv = startArgv(image);
      if (!argv) return;
      const inImage = (p) => wc.fs.readFile(`${image.root}${p}`).then(() => true, () => false);
      const firstCommand = (s) => (s || '').split(/&&|\|\||;|\|/)[0].trim().split(/\s+/);
      let words = argv[0] === '/bin/sh' && argv[1] === '-c' ? firstCommand(argv[2]) : argv;
      // npm start / yarn start / npm run dev: look inside package.json's script
      if (/^(npm|yarn|pnpm)$/.test(words[0] || '')) {
        const script = words[1] === 'run' || words[1] === 'run-script' ? words[2] : words[0] === 'npm' && !/^(start|test)$/.test(words[1] || '') ? null : words[1];
        const pkg = await wc.fs.readFile(`${image.root}${image.workdir.replace(/\/$/, '')}/package.json`, 'utf-8').then((t) => JSON.parse(t), () => null);
        if (!script || !pkg?.scripts?.[script]) return;
        words = firstCommand(pkg.scripts[script]);
      }
      const prog = (words[0] || '').split('/').pop();
      let file = null;
      if (/^(node|python3?|sh|bash|ruby|perl|php)$/.test(prog)) file = words.slice(1).find((w) => !w.startsWith('-'));
      else if (/\.(sh|js|py)$/.test(words[0] || '')) {
        file = words[0];
        // a bare name (ENTRYPOINT ["run.sh"]) is found on the PATH
        if (!file.includes('/')) {
          for (const d of (image.env.PATH || '').split(':')) if (await inImage(`${d}/${file}`)) return;
          file = `/usr/local/bin/${file}`;
        }
      }
      if (!file || !/\.[\w]+$/.test(file) || /^\$/.test(file)) return;
      const path = file.startsWith('/') ? file : `${image.workdir.replace(/\/$/, '')}/${file}`;
      if (await inImage(path)) return;
      const copiesAll = ins.some((x) => x.stage === stages.length - 1 && (x.instr === 'COPY' || x.instr === 'ADD') && !x.flags.from && /^\.\/?\s/.test(x.args));
      const inContext = image.workdir !== '/' && path.startsWith(`${image.workdir.replace(/\/$/, '')}/`) ? path.slice(image.workdir.replace(/\/$/, '').length + 1) : path.split('/').pop();
      let content;
      if (copiesAll && !(inContext in files)) content = addStarter(inContext, `isn't in your files, and the container runs it`);
      else {
        content = starterFor(file);
        log(`  (${file} isn't in the image — wrote a starter ${file.split('/').pop()} so the container has something to run. To use your own, add it on the Files tab and COPY it in.)`);
      }
      const dir = path.split('/').slice(0, -1).join('/');
      if (dir) await wc.fs.mkdir(`${image.root}${dir}`, { recursive: true });
      await wc.fs.writeFile(`${image.root}${path}`, content);
    }
  }
}

/**
 * docker run: the image's ENTRYPOINT + CMD (or `command` instead of CMD), with
 * extra -e env. Output through onOutput. → exit code
 * onNote(text): when the container's program can't run in the browser (a
 * server, a compiled binary) — said instead of a misleading "success".
 */
export async function runContainer(image, { env = {}, command = '', onOutput = () => {}, onNote = () => {}, signal } = {}) {
  const hostname = short();
  const skipped = [];
  const { shell, stop } = await makeSandboxShell({ root: image.root, cwd: image.workdir, env: { ...image.env, ...env, HOSTNAME: hostname }, user: image.user, hostname, signal, onSkip: (c, kind) => skipped.push({ c, kind }) });
  signal?.addEventListener('abort', stop);
  try {
    const argv = startArgv(image, command);
    if (!argv) {
      const def = DEFAULT_CMD.find(([re]) => re.test(image.base || ''));
      if (def && def[1] === null) { onNote(`${image.base} would now start its own server — the browser sandbox can't run that program, but everything before it ran for real.`); return 0; }
      if (def) { onOutput(`(no CMD — ${image.base} would run "${def[1].join(' ')}", which exits straight away without input. Add a CMD to see something happen.)\n`); return 0; }
      onOutput('docker: Error response from daemon: No command specified.\n');
      return 125;
    }
    const code = await shell.exec(argv, { onOutput });
    const server = skipped.find((s) => s.kind === 'server');
    if (server) onNote(`${server.c} would now be serving your app — the browser sandbox can't run ${server.c} itself, but everything before it ran for real.`);
    else if (code === 0 && skipped.length && !command.trim()) onNote(`The container's program (${skipped[0].c}) can't run in the browser sandbox — everything else ran for real.`);
    else if (code === 127) {
      const builders = [...new Set((image.skipped || []).filter((s) => s.kind === 'build').map((s) => s.c))];
      if (builders.length) { onNote(`That program would have been made by ${builders.join(', ')} during the build. Compiling needs a real machine, so there's nothing to run here — everything else ran for real.`); return 0; }
    }
    return code;
  } finally {
    signal?.removeEventListener('abort', stop);
    stop();
  }
}
