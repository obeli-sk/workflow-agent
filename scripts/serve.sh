#!/usr/bin/env bash
# Runs Obelisk and, when obelisknet-local is on PATH and BROWSER_URL is unset, the local browser
# service for the `browser` command.
set -euo pipefail
cd "$(dirname "$0")/.."
export OBELISK__LIMITS__MAX_PERSISTED_VALUE_SIZE__MIB="${OBELISK__LIMITS__MAX_PERSISTED_VALUE_SIZE__MIB:-2}"

if [[ -z "${BROWSER_URL:-}" ]] && command -v obelisknet-local >/dev/null; then
  export BROWSER_URL=http://127.0.0.1:9195
  obelisknet-local browser --app app.toml --server-config server.toml &
  browser=$!
  trap 'kill $browser 2>/dev/null; wait $browser' EXIT
fi
obelisk server run --dev --server-config server.toml --app-config app.toml --deployment deployment.toml
