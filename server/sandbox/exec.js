// Every process touching submitted code starts here, inside a job (openJob). A job gets a minimal env (not
// process.env, which holds API keys), its own absolute cwd (never the server dir), and an address-space cap.
// With SANDBOX_USERS set, each job also borrows one OS user from a pool for its whole life and runs as it via
// sudo, so jobs can't read each other or the server. A slot user is reused only after everything it ran has
// been killed and its files removed (--reclaim). sudo makes the child root, so the server can't signal it:
// kills go through the wrapper's --kill-all mode, which runs as the slot user.
const { execFile, spawn } = require('child_process');
const fsSync = require('fs');
const fs = require('fs').promises;
const os = require('os');
const path = require('path');

const SUDO_BIN = '/usr/bin/sudo';
const DEFAULT_WRAPPER = path.join(__dirname, 'run-limited.sh');
const JOB_DIR_PREFIX = 'devspaxe-';
const USER_NAME = /^[a-z_][a-z0-9_-]{0,31}$/;
// How long to wait for a killed process to exit before giving up, so a failed kill cannot pin a queue slot.
const KILL_GRACE_MS = 5_000;
// How long a job waits for a free slot user before failing with SANDBOX_BUSY.
const SLOT_WAIT_MS = 20_000;
const RECLAIM_RETRY_MS = 30_000;
const RECLAIM_ATTEMPTS = 5;

// Address-space caps (RLIMIT_AS, Linux only; macOS doesn't enforce it). 1 GiB fits g++ on <bits/stdc++.h> and a
// few-hundred-MB array, but stops a runaway allocation. The JVM reserves far more address space than it uses,
// so it gets 2 GiB with flags that bound each reservation (~1.1 GiB total) and SerialGC, which starts ~17
// threads regardless of core count (G1 starts GC workers per core and hit the thread cap on big CI hosts).
const MEMORY_MB = 1024;
const JVM_MEMORY_MB = 2048;
const JVM_FLAGS = [
  '-XX:+UseSerialGC',
  '-Xmx512m',
  '-XX:MaxMetaspaceSize=128m',
  '-XX:CompressedClassSpaceSize=64m',
  '-XX:ReservedCodeCacheSize=64m',
  '-XX:MaxDirectMemorySize=64m',
];

/** "a, b" -> ['a', 'b'], validated. Throws on anything that isn't a plain, unique user name. */
function parseSandboxUsers(value) {
  if (!value) return [];
  const users = String(value).split(',').map((s) => s.trim()).filter(Boolean);
  for (const u of users) {
    if (!USER_NAME.test(u)) throw new Error(`SANDBOX_USERS entries must be plain user names, got ${JSON.stringify(u)}`);
  }
  if (new Set(users).size !== users.length) throw new Error('SANDBOX_USERS has duplicate names');
  return users;
}

/** gid of each named group, from /etc/group. Throws if one is missing. */
function readGroupIds(names, groupFile = '/etc/group') {
  const gids = new Map();
  for (const line of fsSync.readFileSync(groupFile, 'utf8').split('\n')) {
    const [name, , gid] = line.split(':');
    if (names.includes(name) && /^\d+$/.test(gid || '')) gids.set(name, Number(gid));
  }
  for (const n of names) if (!gids.has(n)) throw new Error(`sandbox: no group named ${n} in ${groupFile}`);
  return gids;
}

function busyError() {
  const e = new Error('All sandbox users are busy.');
  e.code = 'SANDBOX_BUSY';
  return e;
}

// sudoBin and groupIds exist for tests; production always uses /usr/bin/sudo and /etc/group.
function createSandbox({ users = [], wrapper = null, parentEnv = process.env, groupIds = null, sudoBin = SUDO_BIN } = {}) {
  const slotUsers = parseSandboxUsers(Array.isArray(users) ? users.join(',') : users);
  const isolated = slotUsers.length > 0;
  const runWrapper = wrapper || DEFAULT_WRAPPER;
  if (!path.isAbsolute(runWrapper)) {
    throw new Error(`SANDBOX_WRAPPER must be an absolute path, got ${JSON.stringify(runWrapper)}`);
  }
  // Each slot user's job dir belongs to that user's own group (the server user is in every slot group).
  const gidOf = isolated ? (groupIds || readGroupIds(slotUsers)) : new Map();

  const requireDir = (dir) => {
    if (typeof dir !== 'string' || !path.isAbsolute(dir)) {
      throw new Error('sandbox: every execution needs an absolute job directory as its cwd');
    }
  };

  /** The whole environment a submitted program (or its compiler) gets. Nothing else from the server. */
  function env(workDir) {
    requireDir(workDir);
    const lang = parentEnv.LANG || 'C.UTF-8';
    const out = {
      PATH: parentEnv.PATH || '/usr/local/bin:/usr/bin:/bin',
      LANG: lang,
      LC_ALL: parentEnv.LC_ALL || lang,
      HOME: workDir,
      TMPDIR: workDir,
    };
    if (parentEnv.JAVA_HOME) out.JAVA_HOME = parentEnv.JAVA_HOME;
    return out;
  }

  /** argv for running `argv` through the wrapper (as `user` when given) with an address-space cap. */
  function command(user, argv, { memoryMb = MEMORY_MB } = {}) {
    const wrapped = [runWrapper, '--as-mb', String(memoryMb), ...argv];
    return user
      ? { file: sudoBin, args: ['-n', '-u', user, '--', ...wrapped] }
      : { file: wrapped[0], args: wrapped.slice(1) };
  }

  // ── Slot pool ────────────────────────────────────────────────────────────
  const free = [...slotUsers];
  const waiters = [];
  function acquireUser(waitMs) {
    if (free.length) return Promise.resolve(free.shift());
    return new Promise((resolve, reject) => {
      const w = { resolve };
      w.timer = setTimeout(() => { waiters.splice(waiters.indexOf(w), 1); reject(busyError()); }, waitMs);
      waiters.push(w);
    });
  }
  function releaseUser(user) {
    const w = waiters.shift();
    if (w) { clearTimeout(w.timer); w.resolve(user); } else free.push(user);
  }

  /**
   * Run a wrapper maintenance mode as `user`. Resolves when the sudo process has actually exited (never
   * rejects): the server can't kill sudo, so a resolved promise must mean the helper is really done.
   */
  function helper(user, args) {
    return new Promise((resolve) => {
      let stderr = '';
      let error = null;
      const child = spawn(sudoBin, ['-n', '-u', user, '--', runWrapper, ...args],
        { cwd: '/', env: env('/'), stdio: ['ignore', 'ignore', 'pipe'] });
      const slow = setTimeout(() => console.error(`[sandbox] ${args[0]} as ${user} is taking unusually long`), 10_000);
      slow.unref();
      child.stderr.on('data', (d) => { if (stderr.length < 4096) stderr += d; });
      child.on('error', (e) => { error = e; });
      child.on('close', (code, signal) => {
        clearTimeout(slow);
        if (!error && code !== 0) error = new Error(`exited with ${code ?? signal}`);
        resolve({ error, stderr: stderr.trim() });
      });
    });
  }

  async function makeJobDir(prefix, user) {
    if (typeof prefix !== 'string' || !prefix.startsWith(JOB_DIR_PREFIX)) {
      throw new Error(`sandbox: job dir prefix must start with ${JOB_DIR_PREFIX}`);
    }
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), prefix));
    if (user) {
      // Owner: the server. Group: this job's slot user only. Other slot users can't enter.
      try {
        await fs.chown(dir, -1, gidOf.get(user));
        await fs.chmod(dir, 0o770);
      } catch (e) {
        await fs.rm(dir, { recursive: true, force: true }).catch(() => {});
        throw e;
      }
    }
    return dir;
  }

  /** Kill everything `user` runs, empty `dir`, purge its temp files; release the slot only if that worked. */
  async function reclaim(user, dir, attempt = 1) {
    const { error, stderr } = await helper(user, ['--reclaim', dir || '-']);
    if (dir) await fs.rm(dir, { recursive: true, force: true }).catch((e) => console.error(`[sandbox] removing ${dir}: ${e.message}`));
    if (!error) { releaseUser(user); return; }
    // Something of this user's may still be running; never hand the slot to another job until it's clean.
    if (attempt >= RECLAIM_ATTEMPTS) {
      console.error(`[sandbox] ${user} could not be reclaimed (${stderr || error.message}); taken out of the pool`);
      return;
    }
    console.error(`[sandbox] reclaiming ${user} failed (${stderr || error.message}); retrying`);
    setTimeout(() => { reclaim(user, null, attempt + 1); }, RECLAIM_RETRY_MS).unref();
  }

  /**
   * Start a job: a slot user (if isolated) and a fresh scratch dir. Everything the job runs goes through the
   * returned object, and close() must be called exactly when the job is over (it's idempotent).
   */
  async function openJob(prefix, { waitMs = SLOT_WAIT_MS } = {}) {
    const user = isolated ? await acquireUser(waitMs) : null;
    let dir;
    try {
      dir = await makeJobDir(prefix, user);
    } catch (e) {
      if (user) releaseUser(user); // nothing ran as it yet
      throw e;
    }
    const pending = new Set(); // in-flight kill helpers; close() waits for them before reusing the slot
    let closing = null;

    function kill(child) {
      if (!child || child.exitCode !== null || child.signalCode !== null) return; // already gone
      if (!user) {
        try { child.kill('SIGKILL'); } catch { /* gone */ }
        return;
      }
      if (closing) return; // reclaim kills everything anyway
      const p = helper(user, ['--kill-all']).then(({ error, stderr }) => {
        if (error) console.error(`[sandbox] kill as ${user} failed: ${stderr || error.message}`);
      });
      pending.add(p);
      p.finally(() => pending.delete(p));
    }

    /** Run to completion and collect output. Resolves { output, error, exitCode }. */
    function run(bin, args, { input, timeoutMs, memoryMb, maxBuffer = 2 * 1024 * 1024 } = {}) {
      if (closing) return Promise.reject(new Error('sandbox: job is closed'));
      const { file, args: argv } = command(user, [bin, ...args], { memoryMb });
      const timeoutMessage = `Execution timed out (${Math.round(timeoutMs / 1000)}s limit)`;

      return new Promise((resolve) => {
        let settled = false;
        let timedOut = false;
        let timer = null;
        let backstop = null;
        const settle = (result) => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          clearTimeout(backstop);
          resolve(result);
        };

        const child = execFile(file, argv, {
          cwd: dir,
          env: env(dir),
          maxBuffer,
          // Through sudo the child can't be signalled (EPERM), so the timer below enforces the deadline.
          ...(user ? {} : { timeout: timeoutMs }),
        }, (error, stdout, stderr) => {
          // e.g. maxBuffer: execFile tried to signal sudo itself and couldn't.
          if (user) kill(child);
          const killed = timedOut || (error && error.killed);
          settle({
            output: stdout || '',
            error: stderr || (error ? (killed ? timeoutMessage : error.message) : ''),
            exitCode: error ? (error.code || 1) : 0,
          });
        });

        if (user) {
          timer = setTimeout(() => {
            timedOut = true;
            kill(child);
            backstop = setTimeout(() => settle({ output: '', error: timeoutMessage, exitCode: 1 }), KILL_GRACE_MS);
          }, timeoutMs);
        }

        if (child.stdin) {
          child.stdin.on('error', () => { /* program exited without reading its input */ });
          if (typeof input === 'string') child.stdin.write(input);
          child.stdin.end();
        }
      });
    }

    /** Start an interactive program (stdio pipes left to the caller). Stop it with kill(). */
    function spawnInteractive(bin, args, { memoryMb } = {}) {
      if (closing) throw new Error('sandbox: job is closed');
      const { file, args: argv } = command(user, [bin, ...args], { memoryMb });
      return spawn(file, argv, { cwd: dir, env: env(dir), stdio: ['pipe', 'pipe', 'pipe'] });
    }

    async function close() {
      if (!user) {
        await fs.rm(dir, { recursive: true, force: true });
        return;
      }
      await Promise.all([...pending]);
      await reclaim(user, dir);
    }

    return {
      dir,
      user,
      run,
      spawn: spawnInteractive,
      kill,
      close: () => closing || (closing = close().catch((e) => console.error(`[sandbox] closing job: ${e.message}`))),
    };
  }

  return { users: slotUsers, isolated, wrapper: runWrapper, KILL_GRACE_MS, env, command, openJob };
}

module.exports = { createSandbox, parseSandboxUsers, readGroupIds, SUDO_BIN, MEMORY_MB, JVM_MEMORY_MB, JVM_FLAGS };
