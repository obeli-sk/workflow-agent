#!/usr/bin/env bash
# Runs Obelisk next to `obelisknet-local serve`, which serves the session database, the LLM
# integration (set OBELISKNET_LOCAL_LLM_BASE_URL to the provider) and the browser when enabled
# (scripts/with-integrations.sh; LOCAL_INTEGRATIONS=false keeps the URLs already set).
set -euo pipefail
cd "$(dirname "$0")/.."
export OBELISK__LIMITS__MAX_PERSISTED_VALUE_SIZE__MIB="${OBELISK__LIMITS__MAX_PERSISTED_VALUE_SIZE__MIB:-2}"
# Docs and example mounts of the release under test; `latest` follows the website.
export OBELISK_VERSION="${OBELISK_VERSION:-v0.43.0}"

./scripts/with-integrations.sh obelisk server run --dev --server-config server.toml --app-config app.toml --deployment deployment.toml
