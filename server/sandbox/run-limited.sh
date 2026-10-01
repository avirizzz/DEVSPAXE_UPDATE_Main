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
ulimit -u 64          # max processes/threads for this uid — fork-bomb mitigation
ulimit -f 65536       # max file size this process may create, in 512-byte blocks (~32MB)
ulimit -n 256         # max open file descriptors

exec "$@"
