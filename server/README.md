# DEVSPAXE execution server

Runs submitted Python/C/C++/Java through `execFile` (no shell interpolation),
queued and rate-limited. See `index.js` for the full request flow.

## Setup

```bash
cp .env.example .env   # fill in SUPABASE_URL / SUPABASE_ANON_KEY / FRONTEND_URL
npm install
node index.js
```

`/api/execute` requires a valid Supabase session JWT (`Authorization: Bearer
<token>`) and rejects every request with 503 until `SUPABASE_URL` /
`SUPABASE_ANON_KEY` are set.

## What's actually sandboxed here

- `execFile` with an argv array — submitted code is never interpolated into
  a shell string, so shell metacharacters in it are inert.
- Every run goes through `sandbox/run-limited.sh`, a fixed (non-user-input)
  wrapper that applies `ulimit` caps before exec: CPU time, max processes
  (fork-bomb mitigation), max file size, max open file descriptors.
- A wall-clock timeout (15s), a request queue (max 3 concurrent jobs), a
  per-user rate limit (10 runs/min), and a max payload size, all enforced
  server-side.
- The container runs as an unprivileged user (`USER node` in the
  Dockerfile), not root.

Every compile and run, on every endpoint (`/api/execute`,
`/api/execute-batch`, `/api/trace`, `/api/run`), is started through
`sandbox/exec.js`, which adds:

- **A scrubbed environment.** The child gets only `PATH`, `LANG`/`LC_ALL`,
  `HOME` and `TMPDIR` (both set to the job's own scratch dir), and
  `JAVA_HOME` if the server has one. Nothing else from the server's
  environment, so `GROQ_API_KEY`, `SUPABASE_*` and anything else from
  `.env` are not visible to submitted code via `os.environ`/`getenv`.
- **Its own working directory.** Each job's cwd is its fresh `mkdtemp`
  dir under the OS temp dir, never the server directory. An execution
  without one is refused, not defaulted.
- **A separate OS user (Docker image only).** With `SANDBOX_USER` set (the
  Dockerfile sets `SANDBOX_USER=sandbox` and `SANDBOX_WRAPPER`), each job
  runs via `sudo -n -u sandbox /usr/local/lib/devspaxe/run-limited.sh …`.
  The sudoers rule lets `node` run only that one root-owned script, only
  as `sandbox`, with `env_reset`. `/app` and `/home/node` are `750
  node:node`, so `sandbox` can't read the server source or a `.env`, and
  as a different uid it can't read `/proc/<server pid>/environ`. Because
  sudo runs as root, the server can't signal the job itself, so timeouts
  and stops run the wrapper's `--kill-group` mode as `sandbox` (SIGKILL to
  the job's process group), and job dirs are emptied by its `--cleanup`
  mode before the server deletes them. At startup the server checks that
  the sudo rule works and logs an `[ERROR]` if it doesn't. Executions fail
  closed either way.

Local dev (macOS, `start.sh`) leaves `SANDBOX_USER` unset: the env scrub
and per-job cwd still apply, but submitted code runs as **your own user**
and can read any file you can, including `server/.env`. Only run code you
trust on a dev machine.

## Known limitation: this is not a full per-submission sandbox

What is still **not** protected:

- **Network egress.** A submission can open outbound connections (DNS
  exfiltration, calling an attacker's server, hitting Supabase with
  anything it learns). Blocking that needs a separate network namespace
  per run (Linux network namespaces / `--network=none` on a per-run
  container), which needs infrastructure this single long-lived
  container doesn't have.
- **Other jobs.** All submissions share the one `sandbox` uid, one
  filesystem and one process table. A job can see other jobs' processes
  (`ps`), read or tamper with another job's scratch dir in `/tmp` while
  it's running, or signal its processes. The `ulimit -u` process cap is
  shared across all concurrent jobs too.
- **World-readable files.** `sandbox` can still read anything on the
  image that is world-readable (system files, the toolchains, `/proc`
  info about other processes that isn't owner-only).
- **Escaped child processes.** A program that forks and moves its child
  out of the job's process group (`setsid()`/`setpgid()`) can outlive the
  job. The CPU `ulimit` caps the CPU it can burn, but one that sleeps or
  waits on the network lingers until it exits or the container restarts.
- **Locally, without `SANDBOX_USER`**, submitted code has your user's file
  access, as described above.

Closing that gap properly means moving execution to **ephemeral, one-shot
containers per submission** (e.g. spawn a short-lived Docker container,
or use a managed sandboxed-execution service such as Judge0/Piston),
torn down immediately after. That's a real architecture change, not a
config tweak — tracked as follow-up work, not done in this pass.
