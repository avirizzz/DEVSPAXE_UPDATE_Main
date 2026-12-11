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
  wrapper that applies `ulimit` caps before exec:
  - CPU time: 10 s per process.
  - Tasks (fork/thread-bomb cap): what the uid already runs plus 128 on
    Linux, where `RLIMIT_NPROC` counts **threads**; plus 64 processes on
    macOS, where it counts processes. A SerialGC JVM starts ~17 threads,
    so 128 fits three concurrent JVM jobs sharing one uid (local dev/CI)
    with ~2x margin; in Docker each job has its own uid and all 128.
  - Address space (Linux only; macOS doesn't enforce it): 1 GiB, enough
    for g++ on `<bits/stdc++.h>` or a few-hundred-MB array, so a runaway
    allocation fails with `MemoryError`/`bad_alloc` instead of exhausting
    the box. Java and javac get 2 GiB plus flags that bound each JVM
    reservation (`-Xmx512m`, metaspace 128m, class space 64m, code cache
    64m, direct memory 64m: ~1.1 GiB reserved) and SerialGC, whose thread
    count doesn't grow with core count. `MALLOC_ARENA_MAX=2` keeps glibc
    from reserving 64 MiB per thread.
  - Max file size (~32 MB) and 256 open files.
- A wall-clock timeout (15s), a request queue (max 3 concurrent jobs, plus
  up to 6 interactive `/api/run` sessions), a
  per-user rate limit (10 runs/min), and a max payload size, all enforced
  server-side.
- The container runs as an unprivileged user (`USER node` in the
  Dockerfile), not root.

Every compile and run, on every endpoint (`/api/execute`,
`/api/execute-batch`, `/api/trace`, `/api/run`), happens inside a job from
`sandbox/exec.js`, which adds:

- **A scrubbed environment.** The child gets only `PATH`, `LANG`/`LC_ALL`,
  `HOME` and `TMPDIR` (both set to the job's own scratch dir), and
  `JAVA_HOME` if the server has one (plus `MALLOC_ARENA_MAX` from the
  wrapper). Nothing else from the server's environment, so
  `GROQ_API_KEY`, `SUPABASE_*` and anything else from `.env` are not
  visible to submitted code via `os.environ`/`getenv`.
- **Its own working directory.** Each job's cwd is its fresh `mkdtemp`
  dir under the OS temp dir, never the server directory.
- **Its own OS user (Docker image only).** The Dockerfile creates slot
  users `sandbox0`–`sandbox8`, each with its own group, and sets
  `SANDBOX_USERS` to that list. Nine = the 3 queued executions plus the 6
  interactive `/api/run` sessions, which aren't in the queue; a job that
  can't get a free slot waits up to 20 s, then gets a 503.
  - A job borrows one slot user for its whole life (compile and run) and
    runs as it via `sudo -n -u sandboxN /usr/local/lib/devspaxe/run-limited.sh …`.
    The sudoers rule lets `node` run only that one root-owned script,
    only as a slot user, with `env_reset`.
  - The job dir is `node:sandboxN 0770`, and `node` is in every slot
    group, so only the server and that job's user can enter it. Other
    jobs can't list, read, or swap its files (e.g. its compiled binary),
    can't read its stdin (a pipe), and as different uids can't signal its
    processes or read their `/proc/<pid>/cwd`, `environ` or memory.
  - `/app` and `/home/node` are `750 node:node`, so slot users can't read
    the server source or a `.env`, nor `/proc/<server pid>/environ`.
  - Each uid's task cap is its own, so one job can't use up the thread
    cap for the others.
  - When a job ends, the wrapper's `--reclaim` mode runs as its slot user:
    `kill -KILL -1` (everything that uid runs, including children that
    escaped with `setsid()`), empties the job dir, and deletes the uid's
    leftovers in `/tmp`, `/var/tmp`, `/dev/shm` and SysV IPC. The slot
    goes back to the pool only if that succeeded; otherwise it's retried
    and, failing that, taken out of the pool. Mid-job stops (timeout,
    kill button, idle) use `--kill-all`, because the server can't signal
    sudo, which runs as root.
  - `tini` is PID 1 so killed orphans are reaped instead of lingering as
    zombies that count toward their uid's task cap.
  - At startup the server opens one job per slot user, runs `id -un`, and
    logs an `[ERROR]` if any slot is broken. Executions fail closed either
    way.

Local dev (macOS, `start.sh`) and CI leave `SANDBOX_USERS` unset: the env
scrub, per-job cwd and ulimits still apply, but submitted code runs as
**your own user**, can read any file you can (including `server/.env`),
and jobs aren't isolated from each other. Only run code you trust on a
dev machine. The old single `SANDBOX_USER` setting is refused at startup.

## Known limitation: this is not a full per-submission sandbox

What is still **not** protected:

- **Network egress.** A submission can open outbound connections (DNS
  exfiltration, calling an attacker's server, hitting Supabase with
  anything it learns). Blocking that needs a separate network namespace
  per run (Linux network namespaces / `--network=none` on a per-run
  container), which needs infrastructure this single long-lived
  container doesn't have.
- **Total memory per job.** The address-space cap is per process. A job
  can fork up to its task cap, each child with its own 1 GiB, so a
  deliberate fork-and-allocate program can still push the container into
  its OOM killer. A real per-job memory limit needs a cgroup per job
  (`memory.max`), which a non-root server in one container can't create.
- **Seeing other jobs.** Jobs share one process table: `ps` shows other
  jobs' command lines, including program arguments, and file names. It
  doesn't show their files, stdin, or environment.
- **Shared machine.** Jobs share CPU (only the per-process CPU-time cap
  and the queue bound it), disk, and the kernel; a kernel exploit escapes
  everything here.
- **World-readable files.** Slot users can still read anything on the
  image that is world-readable (system files, the toolchains, `/proc`
  info that isn't owner-only).
- **Locally and in CI, without `SANDBOX_USERS`**, submitted code has your
  user's file access and jobs share a uid, as described above.

Closing that gap properly means moving execution to **ephemeral, one-shot
containers per submission** (e.g. spawn a short-lived Docker container,
or use a managed sandboxed-execution service such as Judge0/Piston),
torn down immediately after. That's a real architecture change, not a
config tweak — tracked as follow-up work, not done in this pass.
