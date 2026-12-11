#!/bin/bash
# DEVSPAXE local launcher — starts the server + client, waits until both
# are actually ready, then opens the browser. Safe to run (or double-click
# via Start DEVSPAXE.app) more than once: if it's already running, this
# just opens the browser again instead of spawning a second copy.
#
# Meant to be run either directly from a terminal or via an Automator
# "Run Shell Script" app (which runs with a minimal PATH that doesn't
# include nvm-managed Node) — hence sourcing nvm explicitly below instead
# of assuming `node`/`npm`/`npx` are already reachable.

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
LOG_DIR="$SCRIPT_DIR/logs"
mkdir -p "$LOG_DIR"
LOG_FILE="$LOG_DIR/start.log"

log() { echo "[$(date '+%Y-%m-%d %H:%M:%S')] $1" >> "$LOG_FILE"; }

# --- make sure Node is actually reachable --------------------------------
export NVM_DIR="$HOME/.nvm"
if [ -s "$NVM_DIR/nvm.sh" ]; then
  # shellcheck source=/dev/null
  . "$NVM_DIR/nvm.sh"
fi
if ! command -v node >/dev/null 2>&1; then
  log "ERROR: 'node' not found even after sourcing nvm. If you don't use nvm, edit this script to add your Node install's bin directory to PATH."
  exit 1
fi
log "Using node at $(command -v node) ($(node --version))."

CLIENT_ENV="$SCRIPT_DIR/client/.env"
SERVER_ENV="$SCRIPT_DIR/server/.env"
CLIENT_PORT=5173

# --- env validation -------------------------------------------------------
if [ ! -f "$CLIENT_ENV" ]; then
  log "ERROR: $CLIENT_ENV is missing. Create it with VITE_SUPABASE_URL / VITE_SUPABASE_ANON_KEY / VITE_API_URL before starting."
  exit 1
fi
if [ ! -f "$SERVER_ENV" ]; then
  log "ERROR: $SERVER_ENV is missing. Create it with SUPABASE_URL / SUPABASE_ANON_KEY before starting."
  exit 1
fi

get_env_value() {
  # $1 = file, $2 = key. Last match wins (matches how a shell would read
  # a repeated key), strips surrounding quotes/whitespace.
  grep -E "^$2=" "$1" | tail -1 | cut -d'=' -f2- | tr -d '"'"'"' \r'
}

VITE_SUPABASE_URL=$(get_env_value "$CLIENT_ENV" "VITE_SUPABASE_URL")
VITE_SUPABASE_ANON_KEY=$(get_env_value "$CLIENT_ENV" "VITE_SUPABASE_ANON_KEY")
VITE_API_URL=$(get_env_value "$CLIENT_ENV" "VITE_API_URL")
SUPABASE_URL=$(get_env_value "$SERVER_ENV" "SUPABASE_URL")
SUPABASE_ANON_KEY=$(get_env_value "$SERVER_ENV" "SUPABASE_ANON_KEY")
SERVER_PORT=$(get_env_value "$SERVER_ENV" "PORT")
SERVER_PORT="${SERVER_PORT:-5001}"

MISSING=""
[ -z "$VITE_SUPABASE_URL" ] && MISSING="$MISSING VITE_SUPABASE_URL"
[ -z "$VITE_SUPABASE_ANON_KEY" ] && MISSING="$MISSING VITE_SUPABASE_ANON_KEY"
[ -z "$VITE_API_URL" ] && MISSING="$MISSING VITE_API_URL"
[ -z "$SUPABASE_URL" ] && MISSING="$MISSING SUPABASE_URL"
[ -z "$SUPABASE_ANON_KEY" ] && MISSING="$MISSING SUPABASE_ANON_KEY"

if [ -n "$MISSING" ]; then
  log "ERROR: missing required env values:$MISSING"
  exit 1
fi

# Catch the exact "Failed to fetch" bug from earlier this session: the
# client pointed at a port nothing was listening on.
VITE_API_PORT=$(echo "$VITE_API_URL" | sed -E 's#^https?://[^:/]+:?([0-9]*).*#\1#')
VITE_API_PORT="${VITE_API_PORT:-80}"
if [ "$VITE_API_PORT" != "$SERVER_PORT" ]; then
  log "ERROR: client/.env's VITE_API_URL points at port $VITE_API_PORT, but the server runs on port $SERVER_PORT (server/.env's PORT, or 5001 by default). Fix one before starting — this exact mismatch has caused a silent 'Failed to fetch' before."
  exit 1
fi

log "Env check passed. Server port=$SERVER_PORT, client port=$CLIENT_PORT."

# --- already running? ------------------------------------------------------
if curl -s -o /dev/null -w "%{http_code}" "http://localhost:$SERVER_PORT/api/health" 2>/dev/null | grep -q "200"; then
  log "Already running — opening browser without starting new processes."
  open "http://localhost:$CLIENT_PORT"
  exit 0
fi

if lsof -ti ":$SERVER_PORT" >/dev/null 2>&1 || lsof -ti ":$CLIENT_PORT" >/dev/null 2>&1; then
  log "ERROR: port $SERVER_PORT or $CLIENT_PORT is already in use by something that isn't answering a health check. Run stop.sh first, or find out what else is using that port (lsof -i :$SERVER_PORT)."
  exit 1
fi

# --- start -------------------------------------------------------------
log "Starting server..."
cd "$SCRIPT_DIR/server"
nohup npx nodemon index.js >> "$LOG_DIR/server.log" 2>&1 &
disown

log "Starting client..."
cd "$SCRIPT_DIR/client"
nohup npm run dev >> "$LOG_DIR/client.log" 2>&1 &
disown

cd "$SCRIPT_DIR"

# --- wait for both to be ready -------------------------------------------
log "Waiting for server and client to become ready..."
READY=0
for _ in $(seq 1 40); do
  SERVER_UP=$(curl -s -o /dev/null -w "%{http_code}" "http://localhost:$SERVER_PORT/api/health" 2>/dev/null)
  CLIENT_UP=$(curl -s -o /dev/null -w "%{http_code}" "http://localhost:$CLIENT_PORT" 2>/dev/null)
  if [ "$SERVER_UP" = "200" ] && [ -n "$CLIENT_UP" ] && [ "$CLIENT_UP" != "000" ]; then
    READY=1
    break
  fi
  sleep 1
done

if [ "$READY" = "1" ]; then
  log "Ready. Opening browser."
else
  log "WARNING: not confirmed ready after 40s — opening browser anyway. Check logs/server.log and logs/client.log if something looks wrong."
fi

open "http://localhost:$CLIENT_PORT"
