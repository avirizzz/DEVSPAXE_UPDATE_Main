#!/bin/bash
# Fixed wrapper around every submitted-code execution: applies resource limits, then execs "$@".
# No shell injection: argv comes from execFile and "$@" is passed to exec unparsed, never through a shell string.
# Limits are a floor (CPU, process count), not isolation; real isolation needs a container per job.
# Under SANDBOX_USER the server cannot signal sudo children, so two modes run as the sandbox user:
#   --kill-group <pgid>  SIGKILL a job's process group (pgid = the sudo pid)
#   --cleanup <dir>      empty a job dir, including files the server user cannot read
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

# cwd is the job dir; point HOME/TMPDIR there since sudo's env_reset would set HOME to a nonexistent dir.
HOME="$PWD"
TMPDIR="$PWD"
export HOME TMPDIR

ulimit -t 10          # 10s CPU time (defense in depth alongside the Node-side wall-clock timeout)
# Fork-bomb cap: 64 more processes than the user already has. The limit counts all of the uid's processes,
# so a flat 64 breaks compilers on a laptop (macOS g++ stub then opens an install dialog).
running=$(ps -U "$(id -u)" -o pid= 2>/dev/null | wc -l | tr -d ' ')
ulimit -u $(( ${running:-0} + 64 )) 2>/dev/null || true
ulimit -f 65536       # max file size this process may create, in 512-byte blocks (~32MB)
ulimit -n 256         # max open file descriptors

exec "$@"
