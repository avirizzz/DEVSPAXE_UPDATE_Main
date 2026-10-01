# DEVSPAXE execution server

Runs submitted Python/C++/Java through `execFile` (no shell interpolation),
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

## Known limitation: this is not a full per-submission sandbox

All concurrent executions share **one container, one filesystem, one
network namespace, and one OS user**. The limits above bound a single
process tree's CPU/process/file usage; they do **not** give one submission
its own network access control, its own view of the process table, or
isolation from other jobs running at the same moment. A submission can
still make outbound network connections (DNS exfiltration, calling out to
an attacker's server, etc) — nothing here blocks that, because doing so
requires a separate network namespace per run (Linux network namespaces /
`--network=none` on a per-run container), which this single-long-lived-
container architecture doesn't have.

Closing that gap properly means moving execution to **ephemeral, one-shot
containers per submission** (e.g. spawn a short-lived Docker container,
or use a managed sandboxed-execution service such as Judge0/Piston),
torn down immediately after. That's a real architecture change, not a
config tweak — tracked as follow-up work, not done in this pass.
