// Every process touching submitted code starts here. It gets a minimal env (not process.env, which holds API keys),
// a job-owned absolute cwd (never the server dir), and with SANDBOX_USER set runs as that OS user via sudo.
// sudo makes the child root, so the server cannot signal it: kill and cleanup go through the wrapper's --kill-group/--cleanup modes.
const { execFile, spawn } = require('child_process');
const fs = require('fs').promises;
const os = require('os');
const path = require('path');

const SUDO_BIN = '/usr/bin/sudo';
const DEFAULT_WRAPPER = path.join(__dirname, 'run-limited.sh');
const JOB_DIR_PREFIX = 'devspaxe-';
const HELPER_TIMEOUT_MS = 10_000;
// How long to wait for a killed process to exit before giving up, so a failed kill cannot pin a queue slot.
const KILL_GRACE_MS = 5_000;

function createSandbox({ user = null, wrapper = null, parentEnv = process.env } = {}) {
  if (user && !/^[a-z_][a-z0-9_-]{0,31}$/.test(user)) {
    throw new Error(`SANDBOX_USER must be a plain user name, got ${JSON.stringify(user)}`);
  }
  const sandboxUser = user || null;
  const runWrapper = wrapper || DEFAULT_WRAPPER;
  if (!path.isAbsolute(runWrapper)) {
    throw new Error(`SANDBOX_WRAPPER must be an absolute path, got ${JSON.stringify(runWrapper)}`);
  }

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

  /** argv for running `argv` through the wrapper, as the sandbox user when one is configured. */
  function command(argv) {
    return sandboxUser
      ? { file: SUDO_BIN, args: ['-n', '-u', sandboxUser, '--', runWrapper, ...argv] }
      : { file: runWrapper, args: argv };
  }

  /** Run one of the wrapper's maintenance modes as the sandbox user. Never rejects. */
  function helper(args) {
    return new Promise((resolve) => {
      execFile(SUDO_BIN, ['-n', '-u', sandboxUser, '--', runWrapper, ...args],
        { cwd: '/', env: env('/'), timeout: HELPER_TIMEOUT_MS },
        (error, stdout, stderr) => resolve({ error, stderr: stderr || '' }));
    });
  }

  /** Stop a job started by run()/spawn(), whichever user it runs as. Safe to call more than once. */
  function kill(child) {
    if (!child || child.exitCode !== null || child.signalCode !== null) return; // already gone (and its pid may be reused)
    if (!sandboxUser) {
      try { child.kill('SIGKILL'); } catch { /* gone */ }
      return;
    }
    if (!child.pid) return; // never started
// The child is sudo (root) and leads its own process group; kill that group as the sandbox user.
    helper(['--kill-group', String(child.pid)]).then(({ error, stderr }) => {
      if (error) console.error(`[sandbox] kill of job ${child.pid} failed: ${stderr.trim() || error.message}`);
    });
  }

  /**
   * Run bin with args through the wrapper and collect its output.
   * Resolves { output, error, exitCode }; rejects only if cwd is missing.
   */
  function run(bin, args, { input, cwd, timeoutMs, maxBuffer = 2 * 1024 * 1024 } = {}) {
    try { requireDir(cwd); } catch (e) { return Promise.reject(e); }
    const { file, args: argv } = command([bin, ...args]);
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
        cwd,
        env: env(cwd),
        maxBuffer,
// Through sudo the child cannot be signalled (EPERM), so kill() enforces the deadline.
        ...(sandboxUser ? { detached: true } : { timeout: timeoutMs }),
      }, (error, stdout, stderr) => {
        // e.g. maxBuffer: execFile tried to signal sudo itself and couldn't.
        if (sandboxUser) kill(child);
        const killed = timedOut || (error && error.killed);
        settle({
          output: stdout || '',
          error: stderr || (error ? (killed ? timeoutMessage : error.message) : ''),
          exitCode: error ? (error.code || 1) : 0,
        });
      });

      if (sandboxUser) {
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
  function spawnInteractive(bin, args, { cwd } = {}) {
    requireDir(cwd);
    const { file, args: argv } = command([bin, ...args]);
    return spawn(file, argv, { cwd, env: env(cwd), stdio: ['pipe', 'pipe', 'pipe'], detached: !!sandboxUser });
  }

  /** A fresh scratch dir for one job; the sandbox user can work in it. */
  async function makeJobDir(prefix) {
    if (typeof prefix !== 'string' || !prefix.startsWith(JOB_DIR_PREFIX)) {
      throw new Error(`sandbox: job dir prefix must start with ${JOB_DIR_PREFIX}`);
    }
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), prefix));
    if (sandboxUser) {
// mkdtemp gives 0700; the sandbox user must write compiler output here. Only the server and sandbox users exist in the container.
      try {
        await fs.chmod(dir, 0o777);
      } catch (e) {
        await fs.rm(dir, { recursive: true, force: true }).catch(() => {});
        throw e;
      }
    }
    return dir;
  }

  /** Delete a job dir, including anything the sandbox user created in it. */
  async function removeJobDir(dir) {
    if (!dir) return;
    if (sandboxUser) {
      const { error, stderr } = await helper(['--cleanup', dir]);
      if (error) console.error(`[sandbox] cleanup of ${dir} failed: ${stderr.trim() || error.message}`);
    }
    await fs.rm(dir, { recursive: true, force: true });
  }

  return {
    user: sandboxUser,
    wrapper: runWrapper,
    KILL_GRACE_MS,
    env,
    command,
    run,
    spawn: spawnInteractive,
    kill,
    makeJobDir,
    removeJobDir,
  };
}

module.exports = { createSandbox, SUDO_BIN };
