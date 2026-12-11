#!/bin/bash
# ─────────────────────────────────────────────────────────────────────────
# Fixed, non-user-controlled wrapper around every submitted-code execution.
#
# IMPORTANT — why this doesn't reopen shell injection: nothing below is
# built from user input as a shell *string*. The caller (server/index.js)
# still uses execFile with an argv array; this script is just the first
# argv entry. "$@" re-expands the remaining argv entries as separate,
# unparsed arguments (that's what the quotes around $@ guarantee) and
# hands them straight to exec — never through a shell that could
# interpret metacharacters in them. A program whose source contains
# `; rm -rf /` is just bytes in a file on disk at this point; it only runs
# if python3/g++/java actually executes it as code, same as without this
# wrapper.
#
# What this adds: process-level resource limits, applied before exec, so
# a single submission can't CPU-spin forever or fork-bomb the shared
# container. These are a floor, not a full sandbox — they bound one
# process tree running as the same low-privilege user as every other
# concurrent job, not isolate it. Real isolation (its own network
# namespace, its own cgroup, can't see other jobs' processes) needs each
# submission in its own ephemeral container; see server/README's
# "Known limitation" note.
# ─────────────────────────────────────────────────────────────────────────
set -e

ulimit -t 10          # 10s CPU time (defense in depth alongside the Node-side wall-clock timeout)
# Fork-bomb mitigation: at most 64 MORE processes than this user already
# has. The limit counts every process the uid owns, not just this job's —
# a flat 64 is fine for the container's dedicated user, but on a laptop
# (hundreds of processes already) it stopped the compiler from spawning its
# own subprocesses, and macOS's g++ stub answered with an "install the
# developer tools" dialog.
running=$(ps -U "$(id -u)" -o pid= 2>/dev/null | wc -l | tr -d ' ')
ulimit -u $(( ${running:-0} + 64 )) 2>/dev/null || true
ulimit -f 65536       # max file size this process may create, in 512-byte blocks (~32MB)
ulimit -n 256         # max open file descriptors

exec "$@"
