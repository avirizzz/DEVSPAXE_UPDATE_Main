// Dockerfiles for the Docker block: parse, check against good practice (each
// check passes or fails, like a test suite), split into stages and layers, and
// simulate `docker build` with Docker's layer cache — so "why did changing one
// line rebuild everything after it?" can be seen, not just read about.

const INSTRUCTIONS = new Set(['FROM', 'RUN', 'CMD', 'LABEL', 'MAINTAINER', 'EXPOSE', 'ENV', 'ADD', 'COPY', 'ENTRYPOINT', 'VOLUME', 'USER', 'WORKDIR', 'ARG', 'ONBUILD', 'STOPSIGNAL', 'HEALTHCHECK', 'SHELL']);
const LAYER = new Set(['RUN', 'COPY', 'ADD']);

/** → [{ line, endLine, instr, args, raw, flags: {from, chown…}, stage }] */
export function parseDockerfile(text) {
  const out = [];
  const lines = String(text || '').split('\n');
  for (let i = 0; i < lines.length; i++) {
    let raw = lines[i];
    const start = i;
    if (!raw.trim() || raw.trim().startsWith('#')) continue;
    while (/\\\s*$/.test(raw) && i + 1 < lines.length) {
      i++;
      const next = lines[i];
      if (next.trim().startsWith('#')) continue;
      raw = `${raw.replace(/\s*\\\s*$/, '')} ${next.trim()}`;
    }
    const m = raw.trim().match(/^(\S+)\s*(.*)$/);
    const instr = m[1].toUpperCase();
    let args = m[2].trim();
    const flags = {};
    while ((LAYER.has(instr) || instr === 'FROM') && /^--[\w-]+(=\S+)?/.test(args)) {
      const f = args.match(/^--([\w-]+)(?:=(\S+))?\s*/);
      flags[f[1]] = f[2] ?? true;
      args = args.slice(f[0].length);
    }
    out.push({ line: start + 1, endLine: i + 1, instr, word: m[1], args, raw: raw.trim(), flags });
  }
  // stages
  let stage = -1;
  const names = [];
  for (const ins of out) {
    if (ins.instr === 'FROM') {
      stage++;
      const fm = ins.args.match(/^(\S+)(?:\s+AS\s+(\S+))?/i);
      ins.image = fm?.[1] || '';
      ins.alias = fm?.[2] || null;
      names[stage] = ins.alias || String(stage);
    }
    ins.stage = Math.max(stage, 0);
  }
  return out;
}

const isExecForm = (args) => /^\s*\[/.test(args);
const imageTag = (image) => {
  const noDigest = image.split('@')[0];
  const last = noDigest.split('/').pop();
  return last.includes(':') ? last.split(':').pop() : null;
};

/**
 * Checks, each { id, level: 'error'|'warning'|'tip', ok, title, detail, line }.
 * Every check is listed — passing ones too — so it reads like a test run.
 */
export function checkDockerfile(text, { hasDockerignore = false } = {}) {
  const ins = parseDockerfile(text);
  const checks = [];
  const check = (id, level, ok, title, detail = '', line = null) => checks.push({ id, level, ok, title, detail, line });
  const stages = ins.filter((i) => i.instr === 'FROM');
  const aliases = new Set(stages.map((s) => s.alias).filter(Boolean));
  const final = ins.filter((i) => i.stage === stages.length - 1);
  const firstReal = ins.find((i) => i.instr !== 'ARG');

  // structure
  check('from-first', 'error', !!firstReal && firstReal.instr === 'FROM', 'Starts with FROM', 'Every Dockerfile starts from a base image: FROM node:22-alpine (only ARG may come before it).', firstReal?.line);
  const unknown = ins.filter((i) => !INSTRUCTIONS.has(i.instr));
  check('known', 'error', !unknown.length, 'Only real instructions', unknown.length ? `${unknown[0].word} isn’t a Dockerfile instruction${/^(INSTALL|APT|NPM|PIP)$/.test(unknown[0].instr) ? ' — wrap commands in RUN' : ''}.` : '', unknown[0]?.line);
  const badFrom = ins.filter((i) => i.instr === 'COPY' && i.flags.from && !/^\d+$/.test(i.flags.from) && !aliases.has(i.flags.from) && !String(i.flags.from).includes('/') && !String(i.flags.from).includes(':'));
  check('stage-ref', 'error', !badFrom.length, 'COPY --from points at a real stage', badFrom.length ? `There’s no stage called "${badFrom[0].flags.from}" — name one with FROM … AS ${badFrom[0].flags.from}.` : '', badFrom[0]?.line);

  // base image
  const untagged = stages.filter((s) => s.image !== 'scratch' && !aliases.has(s.image) && !/\$/.test(s.image) && (!imageTag(s.image) || imageTag(s.image) === 'latest') && !s.image.includes('@'));
  check('pin-base', 'warning', !untagged.length, 'Base image has a pinned version', untagged.length ? `${untagged[0].image} ${imageTag(untagged[0].image) === 'latest' ? 'uses :latest' : 'has no tag'} — it can change under you. Pin it, e.g. node:22-alpine or python:3.13-slim.` : '', untagged[0]?.line);
  const big = stages.filter((s) => /^(node|python|ruby|golang|openjdk|eclipse-temurin)(:[\d.]+)?$/.test(s.image));
  check('slim-base', 'tip', !big.length, 'Uses a small base image', big.length ? `${big[0].image} is the full image (~1 GB). Try -slim or -alpine — smaller to download and fewer things to patch.` : '', big[0]?.line);

  // RUN hygiene
  const runs = ins.filter((i) => i.instr === 'RUN');
  const aptNoUpdate = runs.find((r) => /apt(-get)? install/.test(r.args) && !/apt(-get)? update/.test(r.args));
  check('apt-update', 'warning', !aptNoUpdate, 'apt-get update and install in the same RUN', aptNoUpdate ? 'Run them together — RUN apt-get update && apt-get install -y … — or the cached update layer goes stale and installs fail.' : '', aptNoUpdate?.line);
  const aptNoY = runs.find((r) => /apt(-get)? install/.test(r.args) && !/\s-y\b|--yes|-qy\b/.test(r.args));
  check('apt-yes', 'error', !aptNoY, 'apt-get install answers yes', aptNoY ? 'Add -y: there’s nobody to press "Y" during a build, so it stops and fails.' : '', aptNoY?.line);
  const aptNoClean = runs.find((r) => /apt(-get)? install/.test(r.args) && !/rm -rf \/var\/lib\/apt\/lists/.test(r.args));
  check('apt-clean', 'tip', !aptNoClean, 'Cleans the apt cache', aptNoClean ? 'End that RUN with && rm -rf /var/lib/apt/lists/* so the package lists don’t bloat the layer.' : '', aptNoClean?.line);
  const cdRun = runs.find((r) => /(^|&&\s*|;\s*)cd\s+\S+/.test(r.args));
  check('workdir', 'warning', !cdRun, 'Uses WORKDIR instead of cd', cdRun ? '`cd` only lasts for that one RUN. Use WORKDIR /app to change directory for everything after it.' : '', cdRun?.line);
  const sudo = runs.find((r) => /\bsudo\b/.test(r.args));
  check('no-sudo', 'warning', !sudo, 'No sudo', sudo ? 'Builds already run as root — sudo isn’t installed in most images and isn’t needed.' : '', sudo?.line);
  const npmInstall = runs.find((r) => /\bnpm (install|i)\b(?!\s+-g)/.test(r.args) && !/npm ci/.test(r.args));
  check('npm-ci', 'tip', !npmInstall, 'Installs exact versions (npm ci)', npmInstall ? 'npm ci installs exactly what package-lock.json says (and fails if it’s out of date) — repeatable builds.' : '', npmInstall?.line);
  const pipCache = runs.find((r) => /pip3? install/.test(r.args) && !/--no-cache-dir/.test(r.args));
  check('pip-cache', 'tip', !pipCache, 'pip doesn’t keep its download cache', pipCache ? 'Add --no-cache-dir to pip install — the cache is dead weight in an image.' : '', pipCache?.line);

  // COPY order (layer cache)
  const copyAll = final.find((i) => (i.instr === 'COPY' || i.instr === 'ADD') && /^\.\s+\S+/.test(i.args) && !i.flags.from);
  const installAfter = copyAll && final.find((i) => i.instr === 'RUN' && i.line > copyAll.line && /(npm (ci|install|i)|yarn|pnpm i|pip3? install -r|bundle install|go mod download|mvn .*dependency)/.test(i.args));
  check('cache-order', 'warning', !installAfter, 'Dependencies install before the code is copied', installAfter ? `COPY . . (line ${copyAll.line}) comes before "${installAfter.args.slice(0, 40)}" — so every code change reinstalls every dependency. COPY package*.json first, install, then COPY . .` : '', installAfter?.line);
  const addLocal = ins.find((i) => i.instr === 'ADD' && !/https?:\/\/|\.(tar|tgz|tar\.gz|tar\.xz)\b/.test(i.args));
  check('copy-not-add', 'warning', !addLocal, 'COPY for local files (not ADD)', addLocal ? 'ADD also unpacks archives and downloads URLs — surprising. For plain files, use COPY.' : '', addLocal?.line);
  check('dockerignore', 'tip', !copyAll || hasDockerignore, 'Has a .dockerignore', copyAll && !hasDockerignore ? 'COPY . . sends everything — add a .dockerignore (node_modules, .git, .env) so the build is faster and secrets don’t end up in the image.' : '', copyAll?.line);

  // runtime
  const user = final.filter((i) => i.instr === 'USER');
  const rootUser = !user.length || /^(root|0)(:|$)/.test(user[user.length - 1].args);
  check('non-root', 'warning', !rootUser, 'Runs as a non-root user', rootUser ? 'The container runs as root — if your app is broken into, so is the container. Add USER node (or create a user) near the end.' : '', user[user.length - 1]?.line || stages[stages.length - 1]?.line);
  const cmds = final.filter((i) => i.instr === 'CMD');
  const entry = final.filter((i) => i.instr === 'ENTRYPOINT');
  check('has-cmd', 'warning', !!(cmds.length || entry.length), 'Says what to run (CMD)', 'Add CMD ["node", "server.js"] — what the container does when it starts.', stages[stages.length - 1]?.line);
  check('one-cmd', 'warning', cmds.length <= 1, 'Only one CMD', cmds.length > 1 ? `There are ${cmds.length} CMDs — only the last one counts.` : '', cmds[0]?.line);
  const shellForm = [...cmds, ...entry].find((i) => !isExecForm(i.args));
  check('exec-form', 'tip', !shellForm, 'CMD in exec form ["…"]', shellForm ? `Write ${shellForm.instr} ["${shellForm.args.split(/\s+/).join('", "')}"] — in shell form your app doesn’t get Ctrl+C / stop signals, so it’s killed after 10s instead of shutting down cleanly.` : '', shellForm?.line);
  const badPort = ins.find((i) => i.instr === 'EXPOSE' && i.args.split(/\s+/).some((p) => !/^\d{1,5}(\/(tcp|udp))?$/.test(p) || Number(p.split('/')[0]) > 65535));
  check('expose', 'error', !badPort, 'EXPOSE has valid ports', badPort ? 'Ports are numbers 1–65535, optionally /tcp or /udp.' : '', badPort?.line);
  const secret = ins.find((i) => (i.instr === 'ENV' || i.instr === 'ARG') && /(PASSWORD|SECRET|TOKEN|API_?KEY|PRIVATE_KEY)\s*[= ]\s*\S+/i.test(i.args));
  check('no-secrets', 'error', !secret, 'No secrets baked into the image', secret ? 'Anyone who pulls the image can read ENV/ARG values (docker history). Pass secrets at run time: docker run -e, or build secrets.' : '', secret?.line);
  const relWorkdir = ins.find((i) => i.instr === 'WORKDIR' && !/^["']?(\/|\$)/.test(i.args));
  check('abs-workdir', 'tip', !relWorkdir, 'WORKDIR is an absolute path', relWorkdir ? `Use an absolute path (WORKDIR /app) — relative ones depend on what came before.` : '', relWorkdir?.line);
  const health = final.some((i) => i.instr === 'HEALTHCHECK');
  const port = final.find((i) => i.instr === 'EXPOSE')?.args.split(/[\s/]/)[0];
  check('healthcheck', 'tip', health || !port, 'Has a HEALTHCHECK', `Optional: HEALTHCHECK CMD wget -qO- http://localhost:${port}/ || exit 1 lets Docker know when the app is actually ready, not just started.`, null);

  // A snippet (no FROM) or a tiny file is someone trying one small thing:
  // checks about a whole, shippable image don't apply yet, or are just tips.
  const snippet = !firstReal || firstReal.instr !== 'FROM';
  const small = ins.length <= 4;
  const WHOLE_IMAGE = new Set(['from-first', 'pin-base', 'slim-base', 'non-root', 'has-cmd', 'dockerignore', 'healthcheck', 'exec-form']);
  // Most errors are bad practice that still builds (a secret in ENV builds fine — that's the problem).
  // Only these make `docker build` itself stop, so only these keep Run from running.
  const BREAKS_BUILD = new Set(['known', 'stage-ref', 'expose']);
  const scaled = checks
    .filter((k) => !(snippet && WHOLE_IMAGE.has(k.id)))
    .map((k) => (small && WHOLE_IMAGE.has(k.id) && k.level !== 'error' ? { ...k, level: 'tip' } : k))
    .map((k) => ({ ...k, blocks: !k.ok && BREAKS_BUILD.has(k.id) }));
  return { instructions: ins, checks: scaled, snippet };
}

// ── layers and the build cache ───────────────────────────────────────────────

function estimateSeconds(ins) {
  const a = ins.args;
  if (ins.instr === 'FROM') return ins.image === 'scratch' ? 0 : /alpine/.test(ins.image) ? 3 : /slim/.test(ins.image) ? 6 : 14;
  if (ins.instr === 'RUN') {
    if (/npm (ci|install|i)\b|yarn|pnpm/.test(a)) return 24;
    if (/pip3? install/.test(a)) return 18;
    if (/apt(-get)? (update|install)|apk add/.test(a)) return 15;
    if (/build|compile|tsc|go build|mvn|gradle|cargo/.test(a)) return 20;
    return 3;
  }
  if (ins.instr === 'COPY' || ins.instr === 'ADD') return /^\.\s/.test(a) ? 2 : 0.5;
  return 0;
}

function estimateMB(ins) {
  const a = ins.args;
  if (ins.instr === 'FROM') {
    if (ins.image === 'scratch') return 0;
    if (/nginx/.test(ins.image)) return /alpine/.test(ins.image) ? 50 : 190;
    if (/alpine/.test(ins.image)) return /node/.test(ins.image) ? 55 : /python/.test(ins.image) ? 50 : 8;
    if (/slim/.test(ins.image)) return /node/.test(ins.image) ? 75 : /python/.test(ins.image) ? 125 : 80;
    return /node/.test(ins.image) ? 1100 : /python/.test(ins.image) ? 1020 : /ubuntu/.test(ins.image) ? 78 : 200;
  }
  if (ins.instr === 'RUN') return /npm (ci|install|i)\b|yarn|pnpm/.test(a) ? 85 : /pip3? install/.test(a) ? 120 : /apt(-get)? install|apk add/.test(a) ? (/rm -rf \/var\/lib\/apt/.test(a) ? 45 : 70) : /build/.test(a) ? 12 : 1;
  if (ins.instr === 'COPY' || ins.instr === 'ADD') return /^\.\s/.test(a) ? 6 : 0.1;
  return 0;
}

/**
 * What `docker build` does now, given the previous build's cache.
 * changed: { code: true, deps: true } — pretend source files / package files changed since last time.
 * → { steps: [{ line, label, cached, seconds, mb, layer }], seconds, mb, cacheKeys }
 */
export function simulateBuild(text, previousKeys = null, changed = {}) {
  const ins = parseDockerfile(text);
  const steps = [];
  const keys = [];
  let broken = false; // once one step misses the cache, everything after it in the stage rebuilds
  let stage = -1;
  ins.forEach((i, n) => {
    if (i.instr === 'FROM') { stage = i.stage; broken = false; }
    const touchesCode = (i.instr === 'COPY' || i.instr === 'ADD') && !i.flags.from && /^\.\s/.test(i.args);
    const touchesDeps = (i.instr === 'COPY' || i.instr === 'ADD') && !i.flags.from && /(package(-lock)?\.json|package\*\.json|requirements.*\.txt|Gemfile|go\.(mod|sum)|pom\.xml|yarn\.lock|pnpm-lock)/.test(i.args);
    const key = `${stage}|${i.raw}|${touchesCode && changed.code ? 'code*' : ''}${(touchesDeps || touchesCode) && changed.deps ? 'deps*' : ''}`;
    keys.push(key);
    const hit = !!previousKeys && previousKeys[n] === key && !broken;
    if (!hit && previousKeys) broken = true;
    const seconds = hit ? 0 : estimateSeconds(i);
    steps.push({ line: i.line, instr: i.instr, label: `${i.word} ${i.args}`.trim(), cached: hit, seconds, mb: estimateMB(i), layer: LAYER.has(i.instr) || i.instr === 'FROM', stage: i.stage, why: !hit && previousKeys ? (touchesCode && changed.code ? 'your code changed' : (touchesDeps || touchesCode) && changed.deps ? 'package files changed' : previousKeys[n] !== key ? 'this line changed' : 'a step above it was rebuilt') : '' });
  });
  const lastStage = Math.max(0, ...ins.map((i) => i.stage));
  const finalSteps = steps.filter((s) => s.stage === lastStage);
  return {
    steps,
    seconds: steps.reduce((a, s) => a + s.seconds, 0),
    mb: Math.round(finalSteps.reduce((a, s) => a + s.mb, 0)),
    cacheKeys: keys,
  };
}

/** What `docker run` would do with this image. */
export function describeRun(text, { hostPort = 8080 } = {}) {
  const ins = parseDockerfile(text);
  const lastStage = Math.max(0, ...ins.map((i) => i.stage));
  const final = ins.filter((i) => i.stage === lastStage);
  const last = (k) => final.filter((i) => i.instr === k).pop();
  const exposed = final.filter((i) => i.instr === 'EXPOSE').flatMap((i) => i.args.split(/\s+/)).map((p) => p.split('/')[0]).filter(Boolean);
  const parseCmd = (a) => (isExecForm(a) ? (() => { try { return JSON.parse(a).join(' '); } catch { return a; } })() : a);
  const entry = last('ENTRYPOINT');
  const cmd = last('CMD');
  const command = [entry && parseCmd(entry.args), cmd && parseCmd(cmd.args)].filter(Boolean).join(' ');
  const envs = final.filter((i) => i.instr === 'ENV').map((i) => i.args);
  return {
    base: ins.find((i) => i.instr === 'FROM' && i.stage === lastStage)?.image || '',
    user: last('USER')?.args || 'root',
    workdir: last('WORKDIR')?.args || '/',
    command: command || '(nothing — no CMD or ENTRYPOINT)',
    ports: exposed,
    env: envs,
    runLine: `docker run --rm${exposed[0] ? ` -p ${hostPort}:${exposed[0]}` : ''} my-app`,
    url: exposed[0] ? `http://localhost:${hostPort}` : null,
  };
}

export const DOCKER_TEMPLATES = [
  {
    id: 'hello',
    label: 'Hello, container (the smallest one)',
    dockerfile: `FROM alpine:3.20
CMD ["echo", "Hello from a container!"]
`,
    dockerignore: '',
  },
  {
    id: 'node-good',
    label: 'Node app — good practice',
    dockerfile: `# Small base image, pinned version
FROM node:22-alpine

WORKDIR /app

# Dependencies first: this layer stays cached until package files change
COPY package*.json ./
RUN npm ci --omit=dev

# Then the code
COPY . .

ENV NODE_ENV=production
EXPOSE 3000

# Don't run as root
USER node

CMD ["node", "server.js"]
`,
    dockerignore: 'node_modules\n.git\n.env\nnpm-debug.log\n',
  },
  {
    id: 'node-bad',
    label: 'Node app — spot the problems',
    dockerfile: `FROM node:latest

COPY . /app
RUN cd /app && npm install

ENV API_KEY=sk_live_123456

EXPOSE 3000
CMD node /app/server.js
`,
    dockerignore: '',
  },
  {
    id: 'python',
    label: 'Python (Flask) app',
    dockerfile: `FROM python:3.13-slim

WORKDIR /app

COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt

COPY . .

RUN useradd --create-home appuser
USER appuser

EXPOSE 5000
CMD ["gunicorn", "--bind", "0.0.0.0:5000", "app:app"]
`,
    dockerignore: '__pycache__\n.venv\n.git\n.env\n',
  },
  {
    id: 'multistage',
    label: 'Multi-stage build (React → nginx)',
    dockerfile: `# Stage 1: build the site
FROM node:22-alpine AS build
WORKDIR /app
COPY package*.json ./
RUN npm ci
COPY . .
RUN npm run build

# Stage 2: only the built files, served by nginx
FROM nginx:1.27-alpine
COPY --from=build /app/dist /usr/share/nginx/html
EXPOSE 80
CMD ["nginx", "-g", "daemon off;"]
`,
    dockerignore: 'node_modules\n.git\ndist\n',
  },
];
