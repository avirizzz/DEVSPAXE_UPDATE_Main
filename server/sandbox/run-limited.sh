#!/bin/bash
# Fixed wrapper around every submitted-code execution: applies resource limits, then execs the command.
# No shell injection: argv comes from execFile and "$@" is passed to exec unparsed, never through a shell string.
# Limits are a floor (CPU, tasks, memory, files), not isolation; real isolation needs a container per job.
#
#   run-limited.sh [--as-mb N] <command> [args...]   run with limits; N = address-space cap in MiB (Linux)
#
# With SANDBOX_USERS the server runs this via sudo as the job's slot user, and can't signal sudo children.
# Two maintenance modes run as that slot user on its behalf (refused for anyone else; see require_slot_user):
#   --kill-all           SIGKILL every process of this uid (a slot uid belongs to one job at a time)
#   --reclaim <dir|->    --kill-all, then empty the job dir and delete this uid's leftovers in shared temp space
set -e

# kill -1 signals every process the caller may signal. As root or as the server's own user that would be
# catastrophic, so only run it as a uid other than root and other than the user who invoked sudo.
require_slot_user() {
  me=$(id -u)
  if [ -z "${SUDO_UID:-}" ] || [ "$me" = 0 ] || [ "$me" = "$SUDO_UID" ]; then
    echo "run-limited: $1 only runs as a sandbox slot user via sudo" >&2
    exit 2
  fi
}
kill_all() {
  kill -s KILL -- -1 2>/dev/null || true
  sleep 0.1
  kill -s KILL -- -1 2>/dev/null || true
}

case "${1:-}" in
  --kill-all)
    require_slot_user --kill-all
    kill_all
    exit 0
    ;;
  --reclaim)
    require_slot_user --reclaim
    dir="${2:-}"
    case "$dir" in
      -) dir= ;;
      *..*|*//*) echo "run-limited: refusing to clean '$dir'" >&2; exit 2 ;;
      /*/devspaxe-*) ;;
      *) echo "run-limited: refusing to clean '$dir'" >&2; exit 2 ;;
    esac
    kill_all
    if [ -n "$dir" ] && [ -d "$dir" ] && [ ! -L "$dir" ]; then
      chmod -R u+rwX -- "$dir" 2>/dev/null || true
      find "$dir" -mindepth 1 -delete 2>/dev/null || true
    fi
    for t in /tmp /var/tmp /dev/shm; do
      [ -d "$t" ] || continue
      find "$t" -mindepth 1 -maxdepth 1 -user "$me" -exec chmod -R u+rwX -- {} + 2>/dev/null || true
      find "$t" -mindepth 1 -maxdepth 1 -user "$me" -exec rm -rf -- {} + 2>/dev/null || true
    done
    ipcrm --all 2>/dev/null || true   # SysV shared memory/semaphores/queues this uid created
    exit 0
    ;;
esac

as_mb=1024
if [ "${1:-}" = --as-mb ]; then
  as_mb="${2:-}"
  if ! [[ "$as_mb" =~ ^[1-9][0-9]{1,6}$ ]]; then
    echo "run-limited: bad --as-mb '$as_mb'" >&2
    exit 2
  fi
  shift 2
fi
if [ $# -eq 0 ]; then
  echo "run-limited: nothing to run" >&2
  exit 2
fi

# cwd is the job dir; point HOME/TMPDIR there since sudo's env_reset would set HOME to a nonexistent dir.
HOME="$PWD"
TMPDIR="$PWD"
# glibc reserves 64 MiB of address space per malloc arena, up to 8 per core; cap it so threaded programs
# (the JVM especially) fit under the address-space limit.
MALLOC_ARENA_MAX=2
export HOME TMPDIR MALLOC_ARENA_MAX

me=$(id -u)
ulimit -t 10          # 10s CPU time (defense in depth alongside the Node-side wall-clock timeout)
# Fork/thread-bomb cap, on top of what this uid already runs (a laptop or CI user already runs hundreds).
if [ "$(uname -s)" = Linux ]; then
  # Linux applies RLIMIT_NPROC to every thread of the real uid, so count threads, not processes.
  running=$(cat /proc/[0-9]*/status 2>/dev/null | awk -v me="$me" '/^Uid:/ { u = $2 } /^Threads:/ { if (u == me) n += $2 } END { print n + 0 }')
  # 128: a SerialGC JVM starts ~17 threads, so this fits three concurrent JVM jobs sharing one uid (local/CI)
  # with ~2x margin; in Docker each job has its own slot uid and the whole 128 to itself.
  headroom=128
  ulimit -v $(( as_mb * 1024 )) 2>/dev/null || true   # address space, KiB (fails only if already lower)
else
  # macOS counts processes, not threads.
  running=$(ps -U "$me" -o pid= 2>/dev/null | wc -l | tr -d ' ')
  headroom=64
fi
ulimit -u $(( ${running:-0} + headroom )) 2>/dev/null || true
ulimit -f 65536       # max file size this process may create, in 512-byte blocks (~32MB)
ulimit -n 256         # max open file descriptors

exec "$@"
