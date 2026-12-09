#!/usr/bin/env bash
# Runs Obelisk with the session database served by `obelisknet-local sql`
# (scripts/with-sql.sh; LOCAL_SQL=false plus DATABASE_URL points at another
# Hrana server instead) and the configured local browser service when BROWSER_URL is unset.
set -euo pipefail
cd "$(dirname "$0")/.."
export OBELISK__LIMITS__MAX_PERSISTED_VALUE_SIZE__MIB="${OBELISK__LIMITS__MAX_PERSISTED_VALUE_SIZE__MIB:-2}"
# Docs and example mounts of the release under test; `latest` follows the website.
export OBELISK_VERSION="${OBELISK_VERSION:-v0.43.0}"

if [[ -z "${BROWSER_URL:-}" ]] && command -v obelisknet-local >/dev/null \
  && yq -p toml -o yaml -e '.cloud.integrations[] | select(.type == "browser")' app.toml >/dev/null; then
  export BROWSER_URL=http://127.0.0.1:9195
  obelisknet-local browser --app app.toml --server-config server.toml &
  browser=$!
  trap 'kill $browser 2>/dev/null; wait $browser' EXIT
fi
./scripts/with-sql.sh obelisk server run --dev --server-config server.toml --app-config app.toml --deployment deployment.toml
