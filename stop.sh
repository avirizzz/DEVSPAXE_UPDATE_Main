#!/bin/bash
# Stops whatever's listening on DEVSPAXE's server/client ports. Finds
# processes by PORT rather than tracking PIDs from start.sh, because
# nodemon and `npm run dev` are wrapper processes — killing the wrapper's
# own PID often leaves the real node/vite child process (the one actually
# holding the port) still running. Asking "what's bound to this port" via
# lsof cuts through that wrapper layer directly, whatever it is.

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
LOG_DIR="$SCRIPT_DIR/logs"
mkdir -p "$LOG_DIR"
LOG_FILE="$LOG_DIR/stop.log"

log() { echo "[$(date '+%Y-%m-%d %H:%M:%S')] $1" >> "$LOG_FILE"; }

get_env_value() {
  grep -E "^$2=" "$1" 2>/dev/null | tail -1 | cut -d'=' -f2- | tr -d '"'"'"' \r'
}

SERVER_PORT=$(get_env_value "$SCRIPT_DIR/server/.env" "PORT")
SERVER_PORT="${SERVER_PORT:-5001}"
CLIENT_PORT=5173

STOPPED_ANY=0

for PORT in "$SERVER_PORT" "$CLIENT_PORT"; do
  PIDS=$(lsof -ti ":$PORT" 2>/dev/null || true)
  if [ -n "$PIDS" ]; then
    for PID in $PIDS; do
      kill "$PID" 2>/dev/null && log "Stopped process $PID on port $PORT." && STOPPED_ANY=1
    done
  fi
done

if [ "$STOPPED_ANY" = "0" ]; then
  log "Nothing was running on port $SERVER_PORT or $CLIENT_PORT."
else
  # Give graceful SIGTERM a moment before confirming.
  sleep 1
  for PORT in "$SERVER_PORT" "$CLIENT_PORT"; do
    STILL=$(lsof -ti ":$PORT" 2>/dev/null || true)
    if [ -n "$STILL" ]; then
      for PID in $STILL; do
        kill -9 "$PID" 2>/dev/null && log "Port $PORT didn't stop gracefully, force-killed $PID."
      done
    fi
  done
  log "Stop complete."
fi
