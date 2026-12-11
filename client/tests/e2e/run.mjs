#!/usr/bin/env node
// Browser tests: the terminal, Docker/pipeline/Kubernetes blocks, the
// dashboard. Starts what they need — two Vite servers for the test pages in
// ./harness and a copy of the API server with sign-in stubbed — runs each
// spec in ./specs in headless Chrome, then stops everything.
//
//   npm run test:e2e                     every spec
//   npm run test:e2e -- terminal docker  specs whose names contain these words
//
// Needs Chrome (CHROME_PATH, or the usual install location) and, for the
// C/C++/Java parts of the terminal spec, g++ and a JDK (server/toolchain.js
// finds them). Screenshots go to tests/e2e/output.

import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync } from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const client = path.resolve(here, '../..');
const out = path.join(here, 'output');
mkdirSync(out, { recursive: true });

const CHROME = process.env.CHROME_PATH || [
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/usr/bin/google-chrome', '/usr/bin/google-chrome-stable', '/usr/bin/chromium', '/usr/bin/chromium-browser',
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
].find((p) => existsSync(p));
if (!CHROME) { console.error('Chrome not found — set CHROME_PATH to a Chrome or Chromium executable.'); process.exit(2); }

const freePort = () => new Promise((resolve) => { const s = net.createServer(); s.listen(0, () => { const { port } = s.address(); s.close(() => resolve(port)); }); });
const waitFor = async (url, ms = 60_000) => {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) {
    try { const r = await fetch(url); if (r.status < 500) return; } catch { /* not up yet */ }
    await new Promise((r) => setTimeout(r, 300));
  }
  throw new Error(`${url} didn't start`);
};

const children = [];
const start = (cmd, args, env) => {
  const child = spawn(cmd, args, { cwd: client, env: { ...process.env, ...env }, stdio: ['ignore', 'pipe', 'pipe'] });
  let log = '';
  child.stdout.on('data', (d) => { log += d; });
  child.stderr.on('data', (d) => { log += d; });
  children.push(child);
  return () => log;
};
const stopAll = () => { for (const c of children) { try { c.kill(); } catch { /* gone */ } } };
process.on('exit', stopAll);
process.on('SIGINT', () => { stopAll(); process.exit(130); });

const [labPort, dashPort, apiPort] = [await freePort(), await freePort(), await freePort()];
const api = `http://localhost:${apiPort}/api`;
const vite = path.join(client, 'node_modules', '.bin', 'vite');
start(vite, ['--config', 'tests/e2e/harness/vite.wc.config.js', '--port', String(labPort), '--strictPort'], { E2E_API: api });
start(vite, ['--config', 'tests/e2e/harness/vite.dash.config.js', '--port', String(dashPort), '--strictPort'], {});
const serverLog = start(process.execPath, [path.join(here, 'stubServer.cjs')], { PORT: String(apiPort), FRONTEND_URL: `http://localhost:${labPort}` });

const LAB = `http://localhost:${labPort}/tests/e2e/harness/`;
const DASH = `http://localhost:${dashPort}/tests/e2e/harness/`;
try {
  await Promise.all([waitFor(`${LAB}lab.html`), waitFor(`${DASH}dash.html`), waitFor(`${api}/health`)]);
} catch (e) {
  console.error(e.message);
  console.error(serverLog());
  stopAll();
  process.exit(2);
}

const filters = process.argv.slice(2);
const specs = readdirSync(path.join(here, 'specs')).filter((f) => f.endsWith('.mjs')).sort()
  .filter((f) => !filters.length || filters.some((w) => f.includes(w)));

const results = [];
for (const spec of specs) {
  const t0 = Date.now();
  process.stdout.write(`\n▶ ${spec}\n`);
  const code = await new Promise((resolve) => {
    const child = spawn(process.execPath, [path.join(here, 'specs', spec)], {
      cwd: client,
      env: { ...process.env, CHROME_PATH: CHROME, E2E_LAB: LAB, E2E_DASH: DASH, E2E_OUT: out },
      stdio: 'inherit',
    });
    const timer = setTimeout(() => child.kill(), 20 * 60_000);
    child.on('exit', (c) => { clearTimeout(timer); resolve(c ?? 1); });
  });
  results.push({ spec, ok: code === 0, seconds: Math.round((Date.now() - t0) / 1000) });
}

stopAll();
console.log('\n── results ──');
for (const r of results) console.log(`${r.ok ? 'PASS' : 'FAIL'}  ${r.spec.padEnd(32)} ${r.seconds}s`);
const failed = results.filter((r) => !r.ok).length;
console.log(failed ? `\n${failed} of ${results.length} specs failed` : `\nall ${results.length} specs passed`);
process.exit(failed ? 1 : 0);
