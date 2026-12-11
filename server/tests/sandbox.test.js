// Submitted code must not see the server's secrets or start in the server's
// directory. Unit checks on sandbox/exec.js (env, argv, fail-closed cwd),
// then end to end: a Python program run through /api/execute and /api/trace
// on a server whose environment holds a canary GROQ_API_KEY. The Python
// parts are skipped when this machine has no python3 (toolchain.js decides).
// The SANDBOX_USER (sudo) path needs Linux + the Docker image; only its
// argv is checked here.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const toolchain = require('../toolchain');
const { createSandbox, SUDO_BIN } = require('../sandbox/exec');

const SERVER_DIR = path.join(__dirname, '..');
const CANARY = `canary-${process.pid}-${Date.now()}`;
const SECRET_KEYS = ['GROQ_API_KEY', 'SUPABASE_ANON_KEY', 'SUPABASE_URL', 'FRONTEND_URL', 'PORT'];
const hasPython = !!toolchain.tool('python');
const H = { 'Content-Type': 'application/json', Authorization: 'Bearer test' };

// ── Unit: sandbox/exec.js ───────────────────────────────────────────────────
const parentEnv = { PATH: '/usr/bin:/bin', LANG: 'en_US.UTF-8', GROQ_API_KEY: CANARY, SUPABASE_ANON_KEY: CANARY };

test('the child env is only PATH, locale, HOME and TMPDIR (= the job dir)', () => {
  const env = createSandbox({ parentEnv }).env('/tmp/devspaxe-x');
  assert.deepEqual(env, { PATH: '/usr/bin:/bin', LANG: 'en_US.UTF-8', LC_ALL: 'en_US.UTF-8', HOME: '/tmp/devspaxe-x', TMPDIR: '/tmp/devspaxe-x' });
  assert.equal(createSandbox({ parentEnv: { ...parentEnv, JAVA_HOME: '/jdk' } }).env('/w').JAVA_HOME, '/jdk');
});

test('SANDBOX_USER routes through sudo to the wrapper; bad config is refused', () => {
  const sb = createSandbox({ user: 'sandbox', wrapper: '/usr/local/lib/devspaxe/run-limited.sh', parentEnv });
  assert.deepEqual(sb.command(['/usr/bin/python3', 'x.py']), {
    file: SUDO_BIN,
    args: ['-n', '-u', 'sandbox', '--', '/usr/local/lib/devspaxe/run-limited.sh', '/usr/bin/python3', 'x.py'],
  });
  assert.throws(() => createSandbox({ user: 'root -s' }), /SANDBOX_USER/);
  assert.throws(() => createSandbox({ user: '#0' }), /SANDBOX_USER/);
  assert.throws(() => createSandbox({ wrapper: 'sandbox/run-limited.sh' }), /absolute/);
});

test('running without a job cwd is refused, not defaulted to the server dir', async () => {
  const sb = createSandbox({ parentEnv });
  await assert.rejects(sb.run('/bin/pwd', [], { timeoutMs: 5000 }), /cwd/);
  await assert.rejects(sb.run('/bin/pwd', [], { cwd: 'relative', timeoutMs: 5000 }), /cwd/);
  assert.throws(() => sb.spawn('/bin/pwd', [], {}), /cwd/);
  await assert.rejects(sb.makeJobDir('other-'), /prefix/);
});

test('a job sees the scrubbed env and starts in its own dir (no python needed)', async () => {
  const sb = createSandbox({ parentEnv: { ...process.env, GROQ_API_KEY: CANARY } });
  const dir = await sb.makeJobDir('devspaxe-test-');
  try {
    const r = await sb.run('/usr/bin/env', [], { cwd: dir, timeoutMs: 10_000 });
    assert.equal(r.exitCode, 0, r.error);
    assert.ok(!r.output.includes(CANARY), 'canary leaked into the child env');
    const home = /^HOME=(.*)$/m.exec(r.output)?.[1];
    assert.equal(home && fs.realpathSync(home), fs.realpathSync(dir));
    const pwd = await sb.run('/bin/pwd', ['-P'], { cwd: dir, timeoutMs: 10_000 });
    assert.equal(pwd.output.trim(), fs.realpathSync(dir));
  } finally {
    await sb.removeJobDir(dir);
  }
  assert.equal(fs.existsSync(dir), false);
});

// ── End to end: the real server ─────────────────────────────────────────────
let child;
let API;

before(async () => {
  if (!hasPython) return;
  const port = await new Promise((resolve) => { const s = net.createServer(); s.listen(0, () => { const p = s.address().port; s.close(() => resolve(p)); }); });
  API = `http://localhost:${port}/api`;
  child = spawn(process.execPath, ['-e', `
    const Module = require('module');
    const load = Module._load;
    Module._load = function (req, ...rest) {
      if (req === '@supabase/supabase-js') return { createClient: () => ({ auth: { getUser: async () => ({ data: { user: { id: 'test-user' } }, error: null }) } }) };
      return load.call(this, req, ...rest);
    };
    require(${JSON.stringify(path.join(SERVER_DIR, 'index.js'))});
  `], { cwd: SERVER_DIR, env: { ...process.env, PORT: String(port), SUPABASE_URL: 'http://stub', SUPABASE_ANON_KEY: CANARY, GROQ_API_KEY: CANARY, SANDBOX_USER: '', SANDBOX_WRAPPER: '' }, stdio: 'ignore' });
  for (let i = 0; i < 100; i++) {
    try { if ((await fetch(`${API}/health`)).ok) return; } catch { /* starting */ }
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error('server did not start');
});
after(() => child?.kill());

const post = (route, body) => fetch(`${API}/${route}`, { method: 'POST', headers: H, body: JSON.stringify(body) }).then((r) => r.json());

const PROBE = `
import os, json
print(json.dumps({
  "env": dict(os.environ),
  "cwd": os.getcwd(),
  "script_dir": os.path.dirname(os.path.realpath(__file__)),
  "home": os.path.realpath(os.environ.get("HOME", "")),
}))
`;

test('a Python program cannot see GROQ_API_KEY and runs in its job tmpDir', { skip: !hasPython && 'no python3 here' }, async () => {
  const r = await post('execute', { language: 'python', code: PROBE });
  assert.equal(r.exitCode, 0, r.error);
  const info = JSON.parse(r.output);
  for (const key of SECRET_KEYS) assert.ok(!(key in info.env), `${key} leaked into the program's environment`);
  assert.ok(!JSON.stringify(info.env).includes(CANARY), 'a server secret value leaked into the environment');
  assert.equal(info.cwd, info.script_dir, 'cwd should be the job dir holding script.py');
  assert.match(path.basename(info.cwd), /^devspaxe-/);
  assert.notEqual(info.cwd, fs.realpathSync(SERVER_DIR));
  assert.equal(info.home, info.cwd);
  assert.equal(fs.existsSync(path.join(info.cwd, '.env')), false);
});

test('traced Python still finds its file from the job dir, with the same scrubbed env', { skip: !hasPython && 'no python3 here' }, async () => {
  const r = await post('trace', { language: 'python', code: `import os\nx = os.environ.get("GROQ_API_KEY", "none")\nprint(x, os.getcwd())\n` });
  assert.equal(r.exitCode, 0, r.error);
  assert.ok(r.trace.length > 0, 'expected trace steps');
  const [value, cwd] = r.output.trim().split(' ');
  assert.equal(value, 'none');
  assert.match(path.basename(cwd), /^devspaxe-trace-/);
});
