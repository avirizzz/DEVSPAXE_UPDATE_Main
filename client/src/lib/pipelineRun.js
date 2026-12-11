import { comboLabel, interpolate, makeContext, shouldRun, triggerMatches } from './pipeline';
import { getWebContainer, writeFiles } from './webcontainer';
import { makeSandboxShell } from './sandboxShell';

const WORKSPACE = '/home/runner/work/project'; // where GitHub checks out your repo

// Running a pipeline from the pipeline block, two ways, with one result shape:
//   simulatePipeline — instant: realistic logs and timings, any step can be
//                      told to fail, so "what happens when tests break" is a click
//   runPipelineForReal — the `run:` commands really execute in the browser's
//                      Node (WebContainer) against a project's files
// Result: { runs, why, jobs: [{ key, jobId, name, status, reason, start, end, steps: [{ name, status, start, end, lines }] }] }
// status: queued · running · success · failure · skipped

// ── simulated logs ──────────────────────────────────────────────────────────

const actionName = (uses) => String(uses || '').split('@')[0];

function fakeUses(step, ctx, { runNumber }) {
  const a = actionName(step.uses);
  const w = Object.fromEntries(Object.entries(step.with || {}).map(([k, v]) => [k, interpolate(v, ctx)]));
  if (a === 'actions/checkout') return { s: 2, lines: [`Syncing repository: ${ctx.github.repository}`, 'Fetching the repository', `Checking out the ref ${ctx.github.ref}`, `HEAD is now at ${ctx.github.sha.slice(0, 7)} Update README`] };
  const setup = a.match(/^actions\/setup-(node|python|java|go|dotnet)$/);
  if (setup) {
    const tool = { node: 'Node.js', python: 'Python', java: 'Java', go: 'Go', dotnet: '.NET' }[setup[1]];
    const ver = w['node-version'] || w['python-version'] || w['java-version'] || w['go-version'] || w['dotnet-version'] || 'latest';
    const lines = [`Attempting to resolve ${tool} ${ver}`, `Found in cache @ /opt/hostedtoolcache/${setup[1]}/${ver}`, `${tool} ${ver} added to the path`];
    if (w.cache) lines.push(runNumber > 1 ? `Cache restored from key: ${setup[1]}-cache-linux-${w.cache}-1b2c3d` : `${w.cache} cache is not found (it will be saved after this job)`);
    return { s: runNumber > 1 && w.cache ? 2 : 4, lines };
  }
  if (a === 'actions/cache') return { s: 2, lines: runNumber > 1 ? [`Cache restored from key: ${w.key || 'cache-key'}`] : [`Cache not found for input keys: ${w.key || 'cache-key'}`, 'Post job: Cache saved successfully'] };
  if (a === 'actions/upload-artifact') return { s: 3, lines: [`Uploading artifact '${w.name || 'artifact'}' from ${w.path || '.'}`, `Artifact '${w.name || 'artifact'}' uploaded (128 KB) — download it from the run summary`] };
  if (a === 'actions/download-artifact') return { s: 2, lines: [`Downloading artifact '${w.name || 'artifact'}'`, 'Artifact download completed successfully'] };
  if (/docker\/(build-push-action|setup-buildx-action|login-action)/.test(a)) {
    if (a.endsWith('login-action')) return { s: 1, lines: [`Logging in to ${w.registry || 'docker.io'}…`, 'Login Succeeded'] };
    if (a.endsWith('setup-buildx-action')) return { s: 3, lines: ['Docker Buildx ready (builder: builder-1)'] };
    return { s: 35, lines: ['#1 [internal] load build definition from Dockerfile', '#5 [2/5] WORKDIR /app', '#7 [4/5] RUN npm ci', '#9 exporting to image', w.push === 'true' || w.push === true ? `pushed ${w.tags || 'image:latest'}` : `naming to ${w.tags || 'image:latest'} done`] };
  }
  return { s: 3, lines: [`Running ${step.uses}`, ...Object.entries(w).map(([k, v]) => `  with ${k}: ${v}`)] };
}

function fakeCommand(cmd, fail) {
  const c = cmd.trim();
  if (!c || c.startsWith('#')) return { s: 0, lines: [] };
  let m;
  if ((m = c.match(/^echo\s+(.*)$/))) return { s: 0.2, lines: [m[1].replace(/^["']|["']$/g, '')] };
  if (/^(npm ci|npm install|npm i|yarn( install)?|pnpm install)\b/.test(c)) return { s: 16, lines: fail ? ['npm ERR! code ERESOLVE', 'npm ERR! Could not resolve dependency: peer react@"^19" from react-dom@19.0.0'] : ['added 312 packages, and audited 313 packages in 9s', 'found 0 vulnerabilities'] };
  if (/^pip install\b/.test(c)) return { s: 12, lines: fail ? ['ERROR: No matching distribution found for numpy==9.9'] : ['Successfully installed numpy-2.2.5 pandas-2.3.3 pytest-8.3.4'] };
  if (/(^|\s)(npm (run )?test|npm t|jest|vitest|node --test|yarn test)\b/.test(c)) {
    return { s: 9, lines: fail
      ? ['FAIL  src/math.test.js', '  ✕ adds two numbers (4 ms)', '    Expected: 4', '    Received: 5', 'Tests:  1 failed, 23 passed, 24 total']
      : ['PASS  src/math.test.js', 'PASS  src/cart.test.js', 'Tests:  24 passed, 24 total', 'Time:   2.81 s'] };
  }
  if (/\bpytest\b|python -m unittest/.test(c)) return { s: 7, lines: fail ? ['FAILED tests/test_model.py::test_accuracy - assert 0.71 >= 0.8', '==== 1 failed, 17 passed in 2.94s ===='] : ['collected 18 items', 'tests/test_model.py ..........', 'tests/test_data.py ........', '==== 18 passed in 2.31s ===='] };
  if (/lint|eslint|flake8|ruff|pylint|prettier --check/.test(c)) return { s: 5, lines: fail ? ['src/app.js', "  12:5  error  'total' is assigned a value but never used  no-unused-vars", '✖ 1 problem (1 error, 0 warnings)'] : ['✔ No problems found'] };
  if (/build|tsc|webpack|vite build|mvn package|gradle build|cargo build|go build/.test(c)) return { s: 12, lines: fail ? ["src/cart.ts(14,7): error TS2322: Type 'string' is not assignable to type 'number'."] : ['dist/index.html      0.46 kB', 'dist/assets/app.js  142.31 kB │ gzip: 46.02 kB', '✓ built in 3.21s'] };
  if (/^docker build\b/.test(c)) return { s: 30, lines: fail ? ['ERROR: failed to solve: process "/bin/sh -c npm ci" did not complete successfully: exit code: 1'] : ['#8 [5/5] COPY . .', '#9 exporting layers', 'Successfully built 9f1c0e2a7b3d', 'Successfully tagged app:latest'] };
  if (/^docker push\b/.test(c)) return { s: 8, lines: ['latest: digest: sha256:4e1f…9a2c size: 1789'] };
  if (/deploy|kubectl apply|helm upgrade|vercel|netlify|scp|rsync/.test(c)) return { s: 6, lines: fail ? ['Error: deployment failed: unauthorized (check your token secret)'] : [`✓ ${c.split(' ').slice(0, 2).join(' ')} finished`] };
  return { s: 2, lines: fail ? ['Error: something went wrong'] : [] };
}

function fakeRun(step, ctx, fail) {
  const script = interpolate(step.run, ctx);
  const lines = [];
  let s = 0;
  const cmds = script.split('\n').filter((l) => l.trim());
  cmds.forEach((cmd, i) => {
    const failHere = fail && i === cmds.length - 1;
    const r = fakeCommand(cmd, failHere);
    lines.push(`$ ${cmd.trim()}`, ...r.lines);
    s += r.s;
  });
  if (fail) lines.push('Error: Process completed with exit code 1.');
  return { s: Math.max(0.5, s), lines };
}

// ── shared: walk the jobs in order ─────────────────────────────────────────

function instancesOf(job) {
  return job.combos.map((combo, i) => ({
    key: job.combos.length > 1 ? `${job.id}#${i}` : job.id,
    jobId: job.id,
    combo,
    name: combo ? `${job.name} (${comboLabel(combo)})` : job.name,
  }));
}

function blankResult(analysis) {
  return analysis.levels.flat().flatMap((id) => {
    const job = analysis.jobs.find((j) => j.id === id);
    return instancesOf(job).map((inst) => ({ ...inst, status: 'queued', reason: '', start: null, end: null, steps: job.steps.map((st) => ({ name: st.name, index: st.index, status: 'queued', lines: [], start: null, end: null })) }));
  });
}

const needsContext = (job, results) => Object.fromEntries(job.needs.map((n) => {
  const insts = results.filter((r) => r.jobId === n);
  const result = insts.some((r) => r.status === 'failure') ? 'failure' : insts.every((r) => r.status === 'skipped') ? 'skipped' : 'success';
  return [n, { result, outputs: {} }];
}));

function jobGate(job, results, ctx) {
  const needs = needsContext(job, results);
  const upstreamOk = Object.values(needs).every((n) => n.result === 'success');
  const gctx = { ...ctx, needs, status: upstreamOk ? 'success' : 'failure' };
  if (shouldRun(job.if, gctx)) return { run: true };
  if (!upstreamOk && !job.if) {
    const bad = Object.entries(needs).find(([, n]) => n.result !== 'success');
    return { run: false, reason: `Skipped — it needs \`${bad[0]}\`, which ${bad[1].result === 'failure' ? 'failed' : 'was skipped'}.` };
  }
  return { run: false, reason: `Skipped — \`if: ${job.if}\` was false for this run.` };
}

// ── simulated ───────────────────────────────────────────────────────────────

/** failSteps: Set of "jobId:stepIndex" that should fail. */
export function simulatePipeline(analysis, { event = 'push', branch = 'main', failSteps = new Set(), runNumber = 1 } = {}) {
  const trig = triggerMatches(analysis.workflow?.on, event, branch);
  const results = blankResult(analysis);
  if (!trig.runs) return { runs: false, why: trig.why, jobs: results.map((r) => ({ ...r, status: 'skipped', reason: trig.why })) };
  const wfEnv = analysis.workflow?.env || {};
  const ends = new Map(); // jobId -> latest end time of its instances

  for (const level of analysis.levels) {
    for (const id of level) {
      const job = analysis.jobs.find((j) => j.id === id);
      for (const r of results.filter((x) => x.jobId === id)) {
        const ctx = makeContext({ event, branch, combo: r.combo, env: { ...wfEnv, ...job.env } });
        ctx.github.job = id;
        const start = Math.max(0, ...job.needs.map((n) => ends.get(n) ?? 0)) + 1;
        r.start = start;
        const gate = jobGate(job, results, ctx);
        if (!gate.run) { r.status = 'skipped'; r.reason = gate.reason; r.end = start; r.steps.forEach((s) => { s.status = 'skipped'; }); continue; }
        let t = start + 1; // runner start-up
        let status = 'success';
        job.steps.forEach((st, i) => {
          const s = r.steps[i];
          const sctx = { ...ctx, status, env: { ...ctx.env, ...st.env } };
          if (!shouldRun(st.if, sctx)) { s.status = 'skipped'; s.start = s.end = t; s.lines = [st.if ? `Skipped — if: ${st.if}` : 'Skipped — an earlier step failed']; return; }
          const fail = failSteps.has(`${id}:${st.index}`);
          const out = st.uses ? fakeUses(st, sctx, { runNumber }) : fakeRun(st, sctx, fail);
          if (st.uses && fail) out.lines.push(`Error: ${actionName(st.uses)} failed`);
          s.start = t; t += out.s; s.end = t; s.lines = out.lines;
          s.status = fail ? 'failure' : 'success';
          if (fail && !st.continueOnError) status = 'failure';
          if (fail && st.continueOnError) s.lines.push('continue-on-error: true — the job carries on');
        });
        r.status = status;
        r.end = t + 0.5;
        ends.set(id, Math.max(ends.get(id) ?? 0, r.end));
      }
    }
  }
  return { runs: true, why: '', jobs: results };
}

// ── for real, in the browser's Node ─────────────────────────────────────────

const ANSI = /\x1b\[[0-9;?]*[A-Za-z]|\x1b\][^\x07]*\x07/g; // eslint-disable-line no-control-regex
const STEP_TIMEOUT_MS = 120_000;

async function copyDir(wc, from, to) {
  let entries;
  try { entries = await wc.fs.readdir(from, { withFileTypes: true }); } catch { return 0; }
  await wc.fs.mkdir(to, { recursive: true });
  let n = 0;
  for (const e of entries) {
    if (e.isDirectory()) n += await copyDir(wc, `${from}/${e.name}`, `${to}/${e.name}`);
    else { await wc.fs.writeFile(`${to}/${e.name}`, await wc.fs.readFile(`${from}/${e.name}`)); n++; }
  }
  return n;
}

/**
 * Really run it. files: the project ({ "package.json": "…", … }) that
 * actions/checkout puts in each job's fresh folder. onUpdate(result) is
 * called as things change; signal aborts.
 */
export async function runPipelineForReal(analysis, { event = 'push', branch = 'main', files = {}, onUpdate = () => {}, signal } = {}) {
  const trig = triggerMatches(analysis.workflow?.on, event, branch);
  const results = blankResult(analysis);
  const emit = () => onUpdate({ runs: trig.runs, why: trig.why, jobs: results.map((r) => ({ ...r, steps: r.steps.map((s) => ({ ...s, lines: [...s.lines] })) })) });
  if (!trig.runs) { results.forEach((r) => { r.status = 'skipped'; r.reason = trig.why; }); emit(); return; }

  const wc = await getWebContainer();
  const runDir = `ci/run-${Date.now().toString(36)}`;
  const artifacts = `${runDir}/_artifacts`;
  const wfEnv = analysis.workflow?.env || {};
  const t0 = performance.now();
  const now = () => (performance.now() - t0) / 1000;
  let current = null; // the running step's shell, for Stop

  const abort = () => { try { current?.stop(); } catch { /* gone */ } };
  signal?.addEventListener('abort', abort);

  try {
    for (const level of analysis.levels) {
      for (const id of level) {
        const job = analysis.jobs.find((j) => j.id === id);
        for (const r of results.filter((x) => x.jobId === id)) {
          if (signal?.aborted) break;
          const ctx = makeContext({ event, branch, combo: r.combo, env: { ...wfEnv, ...job.env } });
          ctx.github.job = id;
          r.start = now();
          const gate = jobGate(job, results, ctx);
          if (!gate.run) { r.status = 'skipped'; r.reason = gate.reason; r.end = now(); r.steps.forEach((s) => { s.status = 'skipped'; }); emit(); continue; }
          r.status = 'running';
          const machine = `${runDir}/${r.key.replace(/[^\w-]/g, '_')}`; // this job's own machine ("/")
          const dir = `${machine}${WORKSPACE}`;
          await wc.fs.mkdir(dir, { recursive: true }); // a fresh, empty workspace — checkout fills it
          emit();
          let status = 'success';

          for (const [i, st] of job.steps.entries()) {
            const s = r.steps[i];
            // Output arrives in chunks that can end mid-line, with \r\n endings and
            // \r-redrawn progress lines: keep the unfinished tail until its newline.
            let partial = '';
            const tidy = (line) => line.replace(/\r+$/, '').split('\r').pop();
            const log = (text, { stream = false } = {}) => {
              const parts = (partial + String(text).replace(ANSI, '')).split('\n');
              partial = stream ? parts.pop() : '';
              for (const line of parts) { const clean = tidy(line); if (clean.trim() || (s.lines.length && s.lines[s.lines.length - 1] !== '')) s.lines.push(clean); }
            };
            const flush = () => { if (partial) { const clean = tidy(partial); partial = ''; if (clean.trim()) s.lines.push(clean); } };
            if (signal?.aborted) { s.status = 'skipped'; continue; }
            const sctx = { ...ctx, status, env: { ...ctx.env, ...st.env } };
            if (!shouldRun(st.if, sctx)) { s.status = 'skipped'; s.lines = [st.if ? `Skipped — if: ${st.if}` : 'Skipped — an earlier step failed']; emit(); continue; }
            s.status = 'running'; s.start = now(); emit();
            let ok = true;
            const a = actionName(st.uses);
            const w = Object.fromEntries(Object.entries(st.with || {}).map(([k, v]) => [k, interpolate(v, sctx)]));
            if (st.uses) {
              if (a === 'actions/checkout') {
                await writeFiles(wc, dir, files);
                log(`Checked out ${Object.keys(files).length} files into a fresh workspace`);
              } else if (/^actions\/setup-node$/.test(a)) {
                const p = await wc.spawn('node', ['--version']);
                let v = ''; p.output.pipeTo(new WritableStream({ write(d) { v += d; } })); await p.exit;
                log(`${w['node-version'] ? `Asked for Node ${w['node-version']} — ` : ''}the browser sandbox has Node ${v.trim()}, using that`);
              } else if (a === 'actions/upload-artifact') {
                const n = await copyDir(wc, `${dir}/${String(w.path || '.').replace(/\/$/, '')}`, `${artifacts}/${w.name || 'artifact'}`);
                if (n) log(`Uploaded artifact '${w.name || 'artifact'}' (${n} file${n === 1 ? '' : 's'})`);
                else { log(`No files found at ${w.path || '.'} — nothing to upload`); ok = w['if-no-files-found'] !== 'error'; }
              } else if (a === 'actions/download-artifact') {
                const n = await copyDir(wc, `${artifacts}/${w.name || 'artifact'}`, `${dir}/${w.path || w.name || '.'}`);
                if (n) log(`Downloaded artifact '${w.name || 'artifact'}' (${n} files)`); else { log(`Artifact '${w.name || 'artifact'}' not found — did an earlier job upload it?`); ok = false; }
              } else if (a === 'actions/cache') {
                log('Caching isn’t available in the browser sandbox — skipped (nothing breaks without it)');
              } else {
                log(`${st.uses} can’t run in the browser sandbox — skipped. On GitHub it would run here.`);
                s.status = 'skipped'; s.end = now(); emit(); continue;
              }
            } else {
              const script = interpolate(st.run, sctx);
              log(`$ ${script.trim().split('\n').join('\n$ ')}`);
              const env = Object.fromEntries(Object.entries({ CI: 'true', GITHUB_ACTIONS: 'true', GITHUB_REF: ctx.github.ref, GITHUB_REF_NAME: branch, GITHUB_SHA: ctx.github.sha, GITHUB_EVENT_NAME: event, ...sctx.env }).map(([k, v]) => [k, interpolate(v, sctx)]));
              const wd = st.workingDirectory ? interpolate(st.workingDirectory, sctx) : '';
              const cwd = wd.startsWith('/') ? wd : `${WORKSPACE}${wd ? `/${wd}` : ''}`;
              try {
                current = await makeSandboxShell({ root: machine, cwd, env: { ...env, GITHUB_WORKSPACE: WORKSPACE, RUNNER_OS: 'Linux' }, user: 'runner', hostname: 'runner', signal });
                const timer = new Promise((res) => setTimeout(() => res('timeout'), STEP_TIMEOUT_MS));
                // like GitHub's `bash -e`: the first failing command fails the step
                const code = await Promise.race([current.shell.run(script, { exitOnError: true, onOutput: (d) => { log(d, { stream: true }); emit(); } }), timer]);
                flush();
                if (code === 'timeout') { abort(); log(`Stopped after ${STEP_TIMEOUT_MS / 1000}s`); ok = false; }
                else if (code !== 0) { log(`Error: Process completed with exit code ${code}.`); ok = false; }
              } catch (e) {
                log(`Error: ${e.message}`); ok = false;
              } finally {
                current = null;
              }
            }
            if (signal?.aborted) { log('Stopped.'); ok = false; }
            s.status = ok ? 'success' : 'failure';
            s.end = now();
            if (!ok && !st.continueOnError) status = 'failure';
            if (!ok && st.continueOnError) log('continue-on-error: true — the job carries on');
            emit();
          }
          r.status = signal?.aborted ? 'failure' : status;
          r.end = now();
          emit();
        }
      }
    }
  } finally {
    signal?.removeEventListener('abort', abort);
    results.forEach((r) => { if (r.status === 'queued') { r.status = 'skipped'; r.reason = r.reason || 'Not run (stopped).'; } });
    emit();
  }
}

// ── starting points ─────────────────────────────────────────────────────────

const lock = (name) => `${JSON.stringify({ name, version: '1.0.0', lockfileVersion: 3, requires: true, packages: { '': { name, version: '1.0.0' } } }, null, 2)}\n`;

/** A tiny real project (no dependencies) the pipeline can check out and actually test. */
export const SAMPLE_PROJECT = {
  'package.json': `${JSON.stringify({ name: 'ci-demo', version: '1.0.0', type: 'module', scripts: { test: 'node --test', lint: 'node scripts/lint.js', build: 'node scripts/build.js' } }, null, 2)}\n`,
  'package-lock.json': lock('ci-demo'),
  'src/cart.js': `// Change a number here and watch the tests fail in the pipeline.
export function subtotal(items) {
  return items.reduce((sum, item) => sum + item.price * item.qty, 0);
}

export function withTax(amount, rate = 0.2) {
  return Math.round(amount * (1 + rate) * 100) / 100;
}
`,
  'test/cart.test.js': `import test from 'node:test';
import assert from 'node:assert/strict';
import { subtotal, withTax } from '../src/cart.js';

test('adds up price × quantity', () => {
  assert.equal(subtotal([{ price: 2, qty: 3 }, { price: 5, qty: 1 }]), 11);
});

test('adds 20% tax by default', () => {
  assert.equal(withTax(10), 12);
});
`,
  'scripts/lint.js': `// A tiny linter: no console.log and no \`var\` in src/.
import { readdirSync, readFileSync } from 'node:fs';
let problems = 0;
for (const file of readdirSync('src')) {
  readFileSync(\`src/\${file}\`, 'utf8').split('\\n').forEach((line, i) => {
    if (/console\\.log/.test(line)) { console.log(\`src/\${file}:\${i + 1}  no console.log in source\`); problems++; }
    if (/\\bvar\\s/.test(line)) { console.log(\`src/\${file}:\${i + 1}  use let/const, not var\`); problems++; }
  });
}
console.log(problems ? \`✖ \${problems} problem(s)\` : '✔ No problems found');
process.exit(problems ? 1 : 0);
`,
  'scripts/build.js': `// "Build": copy src/ into dist/ with a banner.
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
mkdirSync('dist', { recursive: true });
for (const file of readdirSync('src')) {
  const out = \`// built \${new Date().toISOString()}\\n\${readFileSync(\`src/\${file}\`, 'utf8')}\`;
  writeFileSync(\`dist/\${file}\`, out);
  console.log(\`dist/\${file}  \${(out.length / 1024).toFixed(2)} kB\`);
}
console.log('✓ built');
`,
};

export const PIPELINE_TEMPLATES = [
  {
    id: 'hello',
    label: 'Hello, CI (the smallest one)',
    yaml: `name: Hello CI

on: push

jobs:
  hello:
    runs-on: ubuntu-latest
    steps:
      - run: echo "Hello from CI!"
`,
  },
  {
    id: 'node',
    label: 'Node: test, lint, build, deploy',
    yaml: `name: CI

on:
  push:
    branches: [main]
  pull_request:

jobs:
  test:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
        with:
          node-version: 22
          cache: npm
      - run: npm ci
      - run: npm test

  lint:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - run: npm ci
      - run: npm run lint

  build:
    needs: [test, lint]
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - run: npm ci
      - run: npm run build
      - uses: actions/upload-artifact@v4
        with:
          name: dist
          path: dist/

  deploy:
    needs: build
    if: github.ref == 'refs/heads/main'
    runs-on: ubuntu-latest
    steps:
      - uses: actions/download-artifact@v4
        with:
          name: dist
          path: dist
      - run: |
          echo "Deploying \${{ github.sha }} to production"
          ls dist
`,
  },
  {
    id: 'python',
    label: 'Python: pytest on 3 versions (matrix)',
    yaml: `name: Python CI

on: [push, pull_request]

jobs:
  test:
    runs-on: ubuntu-latest
    strategy:
      matrix:
        python-version: ["3.11", "3.12", "3.13"]
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-python@v5
        with:
          python-version: \${{ matrix.python-version }}
          cache: pip
      - run: pip install -r requirements.txt
      - run: pytest -q
`,
  },
  {
    id: 'docker',
    label: 'Docker: build and push an image on main',
    yaml: `name: Docker image

on:
  push:
    branches: [main]
    tags: ["v*"]

env:
  IMAGE: ghcr.io/you/project

jobs:
  test:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - run: npm ci && npm test

  image:
    needs: test
    runs-on: ubuntu-latest
    permissions:
      packages: write
    steps:
      - uses: actions/checkout@v4
      - uses: docker/setup-buildx-action@v3
      - uses: docker/login-action@v3
        with:
          registry: ghcr.io
          username: \${{ github.actor }}
          password: \${{ secrets.GITHUB_TOKEN }}
      - uses: docker/build-push-action@v6
        with:
          push: true
          tags: \${{ env.IMAGE }}:\${{ github.sha }}
`,
  },
];
