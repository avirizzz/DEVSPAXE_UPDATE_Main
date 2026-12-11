// Submitted code must not see server secrets or start in the server directory. Unit checks on sandbox/exec.js,
// then end to end with a canary GROQ_API_KEY (Python parts skipped without python3). The sudo path needs Docker; only its argv is checked.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const toolchain = require('../toolchain');
const { createSandbox, parseSandboxUsers, readGroupIds, SUDO_BIN, MEMORY_MB, JVM_MEMORY_MB } = require('../sandbox/exec');

const SERVER_DIR = path.join(__dirname, '..');
const CANARY = `canary-${process.pid}-${Date.now()}`;
const SECRET_KEYS = ['GROQ_API_KEY', 'SUPABASE_ANON_KEY', 'SUPABASE_URL', 'FRONTEND_URL', 'PORT'];
const hasPython = !!toolchain.tool('python');
const H = { 'Content-Type': 'application/json', Authorization: 'Bearer test' };

// Unit: sandbox/exec.js
const parentEnv = { PATH: '/usr/bin:/bin', LANG: 'en_US.UTF-8', GROQ_API_KEY: CANARY, SUPABASE_ANON_KEY: CANARY };

test('the child env is only PATH, locale, HOME and TMPDIR (= the job dir)', () => {
  const env = createSandbox({ parentEnv }).env('/tmp/devspaxe-x');
  assert.deepEqual(env, { PATH: '/usr/bin:/bin', LANG: 'en_US.UTF-8', LC_ALL: 'en_US.UTF-8', HOME: '/tmp/devspaxe-x', TMPDIR: '/tmp/devspaxe-x' });
  assert.equal(createSandbox({ parentEnv: { ...parentEnv, JAVA_HOME: '/jdk' } }).env('/w').JAVA_HOME, '/jdk');
});

const WRAPPER = '/usr/local/lib/devspaxe/run-limited.sh';

test('slot users run through sudo with an address-space cap; bad config is refused', () => {
  const sb = createSandbox({ users: 'sandbox0, sandbox1', wrapper: WRAPPER, parentEnv, groupIds: new Map([['sandbox0', 1], ['sandbox1', 2]]) });
  assert.deepEqual(sb.users, ['sandbox0', 'sandbox1']);
  assert.deepEqual(sb.command('sandbox1', ['/usr/bin/python3', 'x.py']), {
    file: SUDO_BIN,
    args: ['-n', '-u', 'sandbox1', '--', WRAPPER, '--as-mb', String(MEMORY_MB), '/usr/bin/python3', 'x.py'],
  });
  assert.deepEqual(sb.command(null, ['/x'], { memoryMb: JVM_MEMORY_MB }), { file: WRAPPER, args: ['--as-mb', String(JVM_MEMORY_MB), '/x'] });
  assert.throws(() => parseSandboxUsers('sandbox0,root -s'), /SANDBOX_USERS/);
  assert.throws(() => parseSandboxUsers('#0'), /SANDBOX_USERS/);
  assert.throws(() => parseSandboxUsers('a,a'), /duplicate/);
  assert.deepEqual(parseSandboxUsers(''), []);
  assert.throws(() => createSandbox({ wrapper: 'sandbox/run-limited.sh' }), /absolute/);
});

test('slot groups come from the group file; a missing one is refused', () => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'grp-')), 'group');
  fs.writeFileSync(file, 'node:x:1000:\nsandbox0:x:998:node\nsandbox1:x:997:node\n');
  assert.deepEqual(readGroupIds(['sandbox0', 'sandbox1'], file), new Map([['sandbox0', 998], ['sandbox1', 997]]));
  assert.throws(() => readGroupIds(['sandbox2'], file), /no group named sandbox2/);
});

// The pool, without real sudo: `sudoBin` stands in for it (true = reclaim works, false = reclaim fails).
// Job dirs are handed to our own gid, which is always allowed.
const poolSandbox = (sudoBin) => createSandbox({
  users: ['sb0', 'sb1'], parentEnv, sudoBin, groupIds: new Map([['sb0', process.getgid()], ['sb1', process.getgid()]]),
});

test('each open job holds its own slot user and a 0770 dir; a full pool fails busy, a closed job frees its slot', async () => {
  const sb = poolSandbox('/usr/bin/true');
  const a = await sb.openJob('devspaxe-test-');
  const b = await sb.openJob('devspaxe-test-');
  assert.notEqual(a.user, b.user);
  assert.equal(fs.statSync(a.dir).mode & 0o777, 0o770);
  await assert.rejects(sb.openJob('devspaxe-test-', { waitMs: 50 }), (e) => e.code === 'SANDBOX_BUSY');
  const waiting = sb.openJob('devspaxe-test-', { waitMs: 5000 });
  await a.close();
  const c = await waiting;
  assert.equal(c.user, a.user);
  assert.equal(fs.existsSync(a.dir), false);
  await Promise.all([b.close(), c.close()]);
  await assert.rejects(sb.openJob('other-'), /prefix/);
});

test('a slot whose processes could not be reclaimed is never handed to another job', async () => {
  const sb = poolSandbox('/usr/bin/false');
  const a = await sb.openJob('devspaxe-test-');
  const b = await sb.openJob('devspaxe-test-');
  const quiet = console.error;
  console.error = () => {};
  try { await a.close(); } finally { console.error = quiet; }
  await assert.rejects(sb.openJob('devspaxe-test-', { waitMs: 50 }), (e) => e.code === 'SANDBOX_BUSY');
  console.error = () => {};
  try { await b.close(); } finally { console.error = quiet; }
});

test('a job sees the scrubbed env and starts in its own dir (no python needed)', async () => {
  const sb = createSandbox({ parentEnv: { ...process.env, GROQ_API_KEY: CANARY } });
  const job = await sb.openJob('devspaxe-test-');
  try {
    const r = await job.run('/usr/bin/env', [], { timeoutMs: 10_000 });
    assert.equal(r.exitCode, 0, r.error);
    assert.ok(!r.output.includes(CANARY), 'canary leaked into the child env');
    const home = /^HOME=(.*)$/m.exec(r.output)?.[1];
    assert.equal(home && fs.realpathSync(home), fs.realpathSync(job.dir));
    const pwd = await job.run('/bin/pwd', ['-P'], { timeoutMs: 10_000 });
    assert.equal(pwd.output.trim(), fs.realpathSync(job.dir));
  } finally {
    await job.close();
  }
  assert.equal(fs.existsSync(job.dir), false);
  assert.throws(() => sb.env('relative'), /absolute/);
});

test('the wrapper refuses a malformed memory cap', async () => {
  const sb = createSandbox({ parentEnv });
  const job = await sb.openJob('devspaxe-test-');
  try {
    const bad = await job.run('/bin/pwd', [], { timeoutMs: 10_000, memoryMb: '1g' });
    assert.equal(bad.exitCode, 2);
    assert.match(bad.error, /bad --as-mb/);
  } finally {
    await job.close();
  }
});

test('Linux: the task cap counts threads and the address-space cap is set', { skip: process.platform !== 'linux' && 'Linux only' }, async () => {
  const job = await createSandbox({ parentEnv: process.env }).openJob('devspaxe-test-');
  try {
    const r = await job.run('/bin/sh', ['-c', 'ulimit -v; ulimit -u'], { timeoutMs: 10_000 });
    const [as, nproc] = r.output.trim().split('\n');
    assert.equal(as, String(MEMORY_MB * 1024));
    const threads = Number(fs.readFileSync('/proc/self/status', 'utf8').match(/^Threads:\s+(\d+)/m)[1]);
    assert.ok(Number(nproc) >= 128 + threads, `task cap ${nproc} should leave 128 on top of this uid's threads`);
  } finally {
    await job.close();
  }
});

// End to end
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
  `], { cwd: SERVER_DIR, env: { ...process.env, PORT: String(port), SUPABASE_URL: 'http://stub', SUPABASE_ANON_KEY: CANARY, GROQ_API_KEY: CANARY, SANDBOX_USER: '', SANDBOX_USERS: '', SANDBOX_WRAPPER: '' }, stdio: 'ignore' });
  for (let i = 0; i < 100; i++) {
    try { if ((await fetch(`${API}/health`)).ok) return; } catch { /* starting */ }
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error('server did not start');
});
// Job dirs are removed just after each response; let the last one finish before stopping the server.
after(async () => { await new Promise((r) => setTimeout(r, 500)); child?.kill(); });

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

test('Linux: a Python job that allocates ~2 GB fails cleanly and the server carries on', { skip: (!hasPython && 'no python3 here') || (process.platform !== 'linux' && 'RLIMIT_AS is only enforced on Linux') }, async () => {
  const r = await post('execute', { language: 'python', code: 'x = bytearray(2 * 1024 ** 3)\nprint("allocated")\n' });
  assert.notEqual(r.exitCode, 0);
  assert.match(r.error, /MemoryError/);
  assert.ok(!r.output.includes('allocated'));
  assert.ok((await fetch(`${API}/health`)).ok);
});
