#!/usr/bin/env bash
# Isolated live verifier for SquareOne (built prod bundle + local Supabase demo).
# Exit codes: 0 = PASS, 1 = FAIL, 2 = NOT FULLY CHECKED (demo busy / Docker unavailable).
set -euo pipefail

RUN_SQL=0
SCRIPT=""
OUT="${OUT:-$(mktemp -d "${TMPDIR:-/tmp}/squareone-verify-shots.XXXXXX")}"

while [ "$#" -gt 0 ]; do
  case "$1" in
    --sql) RUN_SQL=1; shift ;;
    --script) SCRIPT="${2:?--script needs a path}"; shift 2 ;;
    --out) OUT="${2:?--out needs a directory}"; shift 2 ;;
    *) echo "Unknown arg: $1" >&2; exit 1 ;;
  esac
done

REPO=$(cd "$(dirname "$0")/../../.." && pwd)
SMOKE="$REPO/.claude/skills/verify/smoke.cjs"
WORKDIR=""
DIST_DIR=""
PREVIEW_PID=""
STARTED_DOCKER=0

cleanup() {
  local code=$?
  if [ -n "$PREVIEW_PID" ]; then
    kill "$PREVIEW_PID" >/dev/null 2>&1 || true
    wait "$PREVIEW_PID" 2>/dev/null || true
  fi
  if [ -n "$WORKDIR" ] && [ -d "$WORKDIR" ]; then
    supabase stop --workdir "$WORKDIR" --no-backup >/dev/null 2>&1 || true
    rm -rf -- "$WORKDIR"
  fi
  if [ -n "$DIST_DIR" ] && [ -d "$DIST_DIR" ]; then
    rm -rf -- "$DIST_DIR"
  fi
  if [ "$STARTED_DOCKER" -eq 1 ]; then
    docker desktop stop >/dev/null 2>&1 || true
  fi
  exit "$code"
}
trap cleanup EXIT

# 1. Busy check — never collide with another agent's demo.
if lsof -iTCP:54321 -sTCP:LISTEN -n -P >/dev/null 2>&1 || lsof -iTCP:3010 -sTCP:LISTEN -n -P >/dev/null 2>&1; then
  echo "NOT FULLY CHECKED: demo busy (port 54321 or 3010 already in use)."
  exit 2
fi

# 2. Ensure Docker is running (start if closed, remember to stop on exit).
if ! docker info --format '{{.ServerVersion}}' >/dev/null 2>&1; then
  if command -v open >/dev/null 2>&1; then
    open -ga Docker >/dev/null 2>&1 || true
    STARTED_DOCKER=1
    ready=0
    for _ in $(seq 1 45); do
      if docker info --format '{{.ServerVersion}}' >/dev/null 2>&1; then
        ready=1
        break
      fi
      sleep 2
    done
    if [ "$ready" -ne 1 ]; then
      echo "NOT FULLY CHECKED: Docker did not become ready within 90s."
      exit 2
    fi
  else
    echo "NOT FULLY CHECKED: Docker daemon is not running."
    exit 2
  fi
fi

# 3. Resolve Playwright early so we don't fail after booting Supabase.
PLAYWRIGHT_PATH=$(node -e '
  const os = require("os"), path = require("path");
  const list = [
    process.env.PLAYWRIGHT_PATH,
    "playwright",
    path.join(os.homedir(), ".claude/skills/playwright-skill/node_modules/playwright"),
    path.join(os.homedir(), ".agents/skills/playwright-skill/node_modules/playwright"),
    path.join(os.homedir(), ".gemini/skills/playwright-skill/node_modules/playwright"),
  ].filter(Boolean);
  for (const c of list) { try { console.log(require.resolve(c)); process.exit(0); } catch {} }
  process.exit(1);
' 2>/dev/null || true)

if [ -z "$PLAYWRIGHT_PATH" ]; then
  echo "NOT FULLY CHECKED: Playwright not found."
  exit 2
fi

if [ -z "${PLAYWRIGHT_CHANNEL:-}" ]; then
  PLAYWRIGHT_CHANNEL=$(PLAYWRIGHT_PATH="$PLAYWRIGHT_PATH" node -e '
    const fs = require("fs");
    const { chromium } = require(process.env.PLAYWRIGHT_PATH);
    if (!fs.existsSync(chromium.executablePath()) && fs.existsSync("/Applications/Google Chrome.app")) {
      console.log("chrome");
    }
  ' 2>/dev/null || true)
fi

# 4. Boot isolated local Supabase demo.
DEMO_LOG=$(mktemp "${TMPDIR:-/tmp}/squareone-demo-log.XXXXXX")
if ! bash "$REPO/supabase/demo/start.sh" >"$DEMO_LOG" 2>&1; then
  tail -n 30 "$DEMO_LOG" >&2
  rm -f "$DEMO_LOG"
  echo "NOT FULLY CHECKED: supabase/demo/start.sh failed."
  exit 2
fi

DEMO_ENV=$(sed -n 's/.*Credentials: //p' "$DEMO_LOG" | head -n 1)
rm -f "$DEMO_LOG"
if [ -z "$DEMO_ENV" ] || [ ! -f "$DEMO_ENV" ]; then
  echo "NOT FULLY CHECKED: could not parse demo.env path from start.sh."
  exit 2
fi
WORKDIR=$(dirname "$DEMO_ENV")

set -a
# shellcheck source=/dev/null
source "$DEMO_ENV"
set +a

if [[ "${VITE_SUPABASE_URL:-}" != http://127.0.0.1:* ]]; then
  echo "FAIL: VITE_SUPABASE_URL is not local loopback (${VITE_SUPABASE_URL:-unset})."
  exit 1
fi

DB_URL=$(supabase status --workdir "$WORKDIR" -o json 2>/dev/null | node -e '
  const data = JSON.parse(require("fs").readFileSync(0, "utf8"));
  console.log(data.DB_URL || "");
')
if [[ "$DB_URL" != *127.0.0.1* && "$DB_URL" != *localhost* ]]; then
  echo "FAIL: refusing non-local DB_URL."
  exit 1
fi

# 5. Optional SQL tests against isolated demo Postgres.
if [ "$RUN_SQL" -eq 1 ]; then
  if ! command -v psql >/dev/null 2>&1; then
    echo "NOT FULLY CHECKED: psql not installed."
    exit 2
  fi
  sql_count=0
  for sql_file in "$REPO"/supabase/tests/*.sql; do
    [ -f "$sql_file" ] || continue
    if ! psql "$DB_URL" -v ON_ERROR_STOP=1 -q -f "$sql_file" >/dev/null; then
      echo "FAIL sql: $(basename "$sql_file")"
      exit 1
    fi
    sql_count=$((sql_count + 1))
  done
  echo "PASS sql ($sql_count files)"
fi

# 6. Build the real production bundle into a temp directory using demo.env.
DIST_DIR=$(mktemp -d "${TMPDIR:-/tmp}/squareone-verify-dist.XXXXXX")
(cd "$REPO" && BROWSERSLIST_IGNORE_OLD_DATA=1 npx vite build --outDir "$DIST_DIR" --emptyOutDir --logLevel error)

# Guard: verify no live Supabase host leaked into the demo bundle.
if rg -q "supabase\.(co|in)" "$DIST_DIR/assets/" 2>/dev/null; then
  echo "FAIL: live Supabase host found in demo build output."
  exit 1
fi

# 7. Serve the built bundle on 127.0.0.1:3010.
PREVIEW_LOG="$WORKDIR/preview.log"
(cd "$REPO" && npx vite preview --outDir "$DIST_DIR" --host 127.0.0.1 --port 3010 --strictPort --logLevel error) >"$PREVIEW_LOG" 2>&1 &
PREVIEW_PID=$!

preview_ready=0
for _ in $(seq 1 30); do
  if curl -fsS http://127.0.0.1:3010/ >/dev/null 2>&1; then
    preview_ready=1
    break
  fi
  sleep 0.5
done
if [ "$preview_ready" -ne 1 ]; then
  cat "$PREVIEW_LOG" >&2
  echo "FAIL: built preview server did not start on 127.0.0.1:3010."
  exit 1
fi

# 8. Export isolated runtime vars and run smoke + optional change script.
mkdir -p "$OUT" "$WORKDIR/cli-config"
export BASE="http://127.0.0.1:3010"
export OUT PLAYWRIGHT_PATH PLAYWRIGHT_CHANNEL DB_URL
export SQUAREONE_APP_URL="$BASE"
export SQUAREONE_CONFIG_DIR="$WORKDIR/cli-config"

node "$SMOKE"

if [ -n "$SCRIPT" ]; then
  if [ ! -f "$SCRIPT" ]; then
    echo "FAIL: --script not found: $SCRIPT"
    exit 1
  fi
  echo "--- change check: $(basename "$SCRIPT") ---"
  case "$SCRIPT" in
    *.sh) bash "$SCRIPT" ;;
    *) node "$SCRIPT" ;;
  esac
fi
