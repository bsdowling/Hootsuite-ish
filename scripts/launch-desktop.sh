#!/bin/bash
# Start the local API + UI for a click-to-open desktop launch.
# Loads mock flags and other settings from the repo-root .env via the API.

set -eu

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
ROOT="${HOOTSUITE_ISH_ROOT:-$(cd "$SCRIPT_DIR/.." && pwd)}"
DATA_DIR="$ROOT/data"
LOG_FILE="$DATA_DIR/desktop-launch.log"
OWNED_PID_FILE="$DATA_DIR/desktop-owned.pid"
NO_OPEN=0
STOP=0

for arg in "$@"; do
  case "$arg" in
    --no-open) NO_OPEN=1 ;;
    --stop) STOP=1 ;;
    *)
      echo "Unknown argument: $arg" >&2
      exit 2
      ;;
  esac
done

mkdir -p "$DATA_DIR"
touch "$LOG_FILE"

log() {
  printf '%s %s\n' "$(date '+%Y-%m-%dT%H:%M:%S')" "$*" >>"$LOG_FILE"
}

alert() {
  message="$1"
  log "ALERT: $message"
  if [ "$(uname -s)" = "Darwin" ]; then
    osascript -e "display alert \"Hootsuite-ish\" message \"${message}\" as warning" >/dev/null 2>&1 || true
  else
    printf '%s\n' "$message" >&2
  fi
}

remember_repo() {
  if [ "$(uname -s)" = "Darwin" ]; then
    support="$HOME/Library/Application Support/Hootsuite-ish"
  else
    support="${XDG_CONFIG_HOME:-$HOME/.config}/hootsuite-ish"
  fi
  mkdir -p "$support"
  printf '%s\n' "$ROOT" >"$support/repo-path"
}

prepend_path() {
  dir="$1"
  if [ -d "$dir" ]; then
    PATH="$dir:$PATH"
  fi
}

augment_path() {
  prepend_path "/opt/homebrew/bin"
  prepend_path "/usr/local/bin"
  prepend_path "$HOME/.volta/bin"
  prepend_path "$HOME/.local/share/fnm/aliases/default/bin"
  prepend_path "$HOME/Library/Application Support/fnm/aliases/default/bin"
  prepend_path "$HOME/.local/bin"
  if [ -d "$HOME/.nvm/versions/node" ]; then
    latest="$(ls -1t "$HOME/.nvm/versions/node" 2>/dev/null | head -n 1 || true)"
    if [ -n "$latest" ]; then
      prepend_path "$HOME/.nvm/versions/node/$latest/bin"
    fi
  fi
  export PATH
}

find_node() {
  if command -v node >/dev/null 2>&1; then
    command -v node
    return 0
  fi
  return 1
}

run_pnpm() {
  if command -v pnpm >/dev/null 2>&1; then
    pnpm "$@"
    return
  fi
  if command -v corepack >/dev/null 2>&1; then
    corepack pnpm "$@"
    return
  fi
  alert "pnpm is missing. Install Node.js 22 from nodejs.org, then open Hootsuite-ish again."
  exit 1
}

read_env_value() {
  key="$1"
  file="$ROOT/.env"
  if [ ! -f "$file" ]; then
    return 0
  fi
  # Last matching assignment wins. Do not print the file.
  awk -F= -v key="$key" '
    $0 ~ "^[[:space:]]*" key "=" {
      value = substr($0, index($0, "=") + 1)
      gsub(/^[[:space:]]+|[[:space:]]+$/, "", value)
      gsub(/^["'\'']|["'\'']$/, "", value)
      found = value
    }
    END { if (found != "") print found }
  ' "$file"
}

api_port() {
  port="${HOOTSUITE_ISH_API_PORT:-}"
  if [ -z "$port" ]; then
    port="$(read_env_value HOOTSUITE_ISH_API_PORT || true)"
  fi
  if [ -z "$port" ]; then
    port="8787"
  fi
  printf '%s\n' "$port"
}

health_ok() {
  port="$1"
  curl -sf "http://127.0.0.1:${port}/api/health" >/dev/null 2>&1
}

ui_ok() {
  port="$1"
  curl -sf "http://127.0.0.1:${port}/" >/dev/null 2>&1
}

stop_owned() {
  if [ ! -f "$OWNED_PID_FILE" ]; then
    return 0
  fi
  pid="$(cat "$OWNED_PID_FILE" 2>/dev/null || true)"
  rm -f "$OWNED_PID_FILE"
  if [ -n "$pid" ] && kill -0 "$pid" >/dev/null 2>&1; then
    log "Stopping API pid $pid"
    kill "$pid" >/dev/null 2>&1 || true
    sleep 0.3
    if kill -0 "$pid" >/dev/null 2>&1; then
      kill -9 "$pid" >/dev/null 2>&1 || true
    fi
    # tsx may leave a child node process on the same group.
    if command -v pkill >/dev/null 2>&1; then
      pkill -P "$pid" >/dev/null 2>&1 || true
    fi
  fi
}

open_ui() {
  url="$1"
  if [ "$NO_OPEN" -eq 1 ]; then
    return 0
  fi

  tauri_app="$ROOT/apps/desktop/src-tauri/target/release/bundle/macos/Hootsuite-ish.app"
  if [ "$(uname -s)" = "Darwin" ] && [ -d "$tauri_app" ]; then
    log "Opening Tauri app $tauri_app"
    open "$tauri_app"
    return 0
  fi

  if [ "$(uname -s)" = "Darwin" ]; then
    for browser in "Google Chrome" "Microsoft Edge" "Brave Browser" "Chromium"; do
      if [ -d "/Applications/${browser}.app" ] || [ -d "$HOME/Applications/${browser}.app" ]; then
        log "Opening $browser app window $url"
        open -na "$browser" --args --app="$url"
        return 0
      fi
    done
    log "Opening default browser $url"
    open "$url"
    return 0
  fi

  if command -v xdg-open >/dev/null 2>&1; then
    xdg-open "$url" >/dev/null 2>&1 || true
  fi
}

if [ "$STOP" -eq 1 ]; then
  stop_owned
  exit 0
fi

if [ ! -f "$ROOT/packages/core/src/server.ts" ]; then
  alert "Could not find the Hootsuite-ish folder. Keep Hootsuite-ish.app inside that folder."
  exit 1
fi

cd "$ROOT"
remember_repo
augment_path

if ! NODE_BIN="$(find_node)"; then
  alert "Install Node.js 22 from nodejs.org (the Mac installer), then double-click Hootsuite-ish again."
  if [ "$(uname -s)" = "Darwin" ]; then
    open "https://nodejs.org/en/download" >/dev/null 2>&1 || true
  fi
  exit 1
fi

NODE_DIR="$(cd "$(dirname "$NODE_BIN")" && pwd)"
PATH="$NODE_DIR:$PATH"
export PATH

PORT="$(api_port)"
UI_URL="http://127.0.0.1:${PORT}"

if health_ok "$PORT" && ui_ok "$PORT"; then
  log "Reusing API already serving UI on $UI_URL"
  printf 'UI_URL=%s\n' "$UI_URL"
  open_ui "$UI_URL"
  exit 0
fi

if [ ! -x "$ROOT/node_modules/.bin/tsx" ] && [ ! -x "$ROOT/packages/core/node_modules/.bin/tsx" ]; then
  log "Installing dependencies"
  if [ "$(uname -s)" = "Darwin" ] && [ "$NO_OPEN" -eq 0 ]; then
    osascript -e 'display notification "Getting Hootsuite-ish ready…" with title "Hootsuite-ish"' >/dev/null 2>&1 || true
  fi
  run_pnpm install >>"$LOG_FILE" 2>&1
fi

need_build=0
if [ ! -f "$ROOT/apps/web/dist/index.html" ]; then
  need_build=1
elif [ -n "$(find "$ROOT/apps/web/src" "$ROOT/apps/web/index.html" "$ROOT/apps/web/package.json" -newer "$ROOT/apps/web/dist/index.html" 2>/dev/null | head -n 1)" ]; then
  need_build=1
fi
if [ "$need_build" -eq 1 ]; then
  log "Building web UI"
  run_pnpm --filter @hootsuite-ish/web build >>"$LOG_FILE" 2>&1
fi

if health_ok "$PORT"; then
  log "API is already on port $PORT but is not serving the UI"
  alert "Hootsuite-ish is already running in another mode. Quit the other copy, then open the icon again."
  exit 1
fi

TSX_BIN="$ROOT/node_modules/.bin/tsx"
if [ ! -x "$TSX_BIN" ]; then
  TSX_BIN="$ROOT/packages/core/node_modules/.bin/tsx"
fi
if [ ! -x "$TSX_BIN" ]; then
  alert "Could not find the local app runner after install. See data/desktop-launch.log."
  exit 1
fi

log "Starting API with repo-root .env (if present)"
# Keep mock flags from .env. Set desktop origin so OAuth returns to this window.
# loadLocalEnvFile will not override values already set here.
export HOOTSUITE_ISH_SERVE_WEB=1
export HOOTSUITE_ISH_WEB_ORIGIN="$UI_URL"
export HOOTSUITE_ISH_API_PORT="$PORT"

nohup "$TSX_BIN" "$ROOT/packages/core/src/server.ts" >>"$LOG_FILE" 2>&1 &
api_pid=$!
printf '%s\n' "$api_pid" >"$OWNED_PID_FILE"
log "API pid $api_pid"

ready=0
i=0
while [ "$i" -lt 80 ]; do
  if health_ok "$PORT" && ui_ok "$PORT"; then
    ready=1
    break
  fi
  if ! kill -0 "$api_pid" >/dev/null 2>&1; then
    break
  fi
  i=$((i + 1))
  sleep 0.25
done

if [ "$ready" -ne 1 ]; then
  stop_owned
  alert "Hootsuite-ish could not start. See data/desktop-launch.log in the project folder."
  exit 1
fi

log "Ready at $UI_URL"
printf 'UI_URL=%s\n' "$UI_URL"
open_ui "$UI_URL"
