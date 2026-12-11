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
#
# With SANDBOX_USER set, the server runs this via
# `sudo -n -u <sandbox user>` (see sandbox/exec.js and the Dockerfile's
# sudoers rule, which allows exactly this file). The server can't signal
# a process under sudo, so two maintenance modes run here as the sandbox
# user on its behalf:
#   --kill-group <pgid>  SIGKILL a job's process group (pgid = the sudo pid)
#   --cleanup <dir>      empty a job's scratch dir, including files and
#                        directories the sandbox user made unreadable to
#                        the server user; the server then removes the dir.
# ─────────────────────────────────────────────────────────────────────────
set -e

case "${1:-}" in
  --kill-group)
    pgid="${2:-}"
    if ! [[ "$pgid" =~ ^[1-9][0-9]*$ ]] || [ "$pgid" -le 1 ]; then
      echo "run-limited: bad process group '$pgid'" >&2
      exit 2
    fi
    kill -KILL -- "-$pgid" 2>/dev/null || true
    exit 0
    ;;
  --cleanup)
    dir="${2:-}"
    case "$dir" in
      *..*|*//*) echo "run-limited: refusing to clean '$dir'" >&2; exit 2 ;;
      /*/devspaxe-*) ;;
      *) echo "run-limited: refusing to clean '$dir'" >&2; exit 2 ;;
    esac
    if [ ! -d "$dir" ] || [ -L "$dir" ]; then exit 0; fi
    chmod -R u+rwX -- "$dir" 2>/dev/null || true
    find "$dir" -mindepth 1 -delete 2>/dev/null || true
    exit 0
    ;;
esac

# The server always starts a job with cwd = that job's own scratch dir.
# Point HOME/TMPDIR there too — sudo's env_reset would otherwise set HOME
# to the sandbox user's (nonexistent) home.
HOME="$PWD"
TMPDIR="$PWD"
export HOME TMPDIR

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
