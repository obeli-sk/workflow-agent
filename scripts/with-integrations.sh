#!/usr/bin/env bash
# Usage: with-integrations.sh COMMAND [ARGS...]
# Runs COMMAND next to `obelisknet-local serve`, which serves app.toml's integrations as the cloud
# does: the session database (migrations applied at start and whenever they change), the LLM
# integration in front of OBELISKNET_LOCAL_LLM_BASE_URL and, when enabled, the browser.
# OBELISKNET_LOCAL_SQL_LISTEN (default 127.0.0.1:9198), OBELISKNET_LOCAL_LLM_LISTEN (127.0.0.1:9190) and
# OBELISKNET_LOCAL_SQL_DB (default: where `obelisk cloud app db pull --sql` restores the app's database)
# move them, and DATABASE_URL, LLM_BASE_URL and BROWSER_URL follow. With LOCAL_INTEGRATIONS=false,
# COMMAND runs alone against the URLs already set. APP_CONFIG and SERVER_CONFIG (default app.toml and
# server.toml) name the files obelisknet-local reads.
set -euo pipefail
cd "$(dirname "$0")/.."
APP_CONFIG=${APP_CONFIG:-app.toml}
SERVER_CONFIG=${SERVER_CONFIG:-server.toml}

if [[ ${LOCAL_INTEGRATIONS:-true} == false ]]; then
    : "${DATABASE_URL:?LOCAL_INTEGRATIONS=false needs DATABASE_URL}"
    : "${LLM_BASE_URL:?LOCAL_INTEGRATIONS=false needs LLM_BASE_URL}"
    exec "$@"
fi
export OBELISKNET_LOCAL_SQL_LISTEN=${OBELISKNET_LOCAL_SQL_LISTEN:-127.0.0.1:9198}
export OBELISKNET_LOCAL_LLM_LISTEN=${OBELISKNET_LOCAL_LLM_LISTEN:-127.0.0.1:9190}
export OBELISKNET_LOCAL_BROWSER_LISTEN=${OBELISKNET_LOCAL_BROWSER_LISTEN:-127.0.0.1:9195}
export DATABASE_URL=http://$OBELISKNET_LOCAL_SQL_LISTEN
export LLM_BASE_URL=http://$OBELISKNET_LOCAL_LLM_LISTEN/v1
listens=("$OBELISKNET_LOCAL_SQL_LISTEN" "$OBELISKNET_LOCAL_LLM_LISTEN")
if yq -p toml -o yaml -e '.cloud.integrations[] | select(.type == "browser")' "$APP_CONFIG" >/dev/null 2>&1; then
    export BROWSER_URL=http://$OBELISKNET_LOCAL_BROWSER_LISTEN
    listens+=("$OBELISKNET_LOCAL_BROWSER_LISTEN")
fi
OBELISKNET_LOCAL=${OBELISKNET_LOCAL:-obelisknet-local}
if ! command -v "$OBELISKNET_LOCAL" >/dev/null; then
    echo "$OBELISKNET_LOCAL is not on PATH; install it, or set LOCAL_INTEGRATIONS=false and the URLs" >&2
    exit 1
fi
"$OBELISKNET_LOCAL" serve --app "$APP_CONFIG" --server-config "$SERVER_CONFIG" &
integrations=$!
command_pid=""
cleanup() {
    if [[ -n $command_pid ]]; then
        kill "$command_pid" 2>/dev/null || true
        wait "$command_pid" 2>/dev/null || true
    fi
    kill "$integrations" 2>/dev/null || true
    wait "$integrations" 2>/dev/null || true
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM
SECONDS=0
for listen in "${listens[@]}"; do
    until (exec 3<>"/dev/tcp/${listen%:*}/${listen##*:}") 2>/dev/null; do
        if ! kill -0 "$integrations" 2>/dev/null || [[ $SECONDS -ge 10 ]]; then
            echo "obelisknet-local failed to start" >&2
            exit 1
        fi
        sleep 0.2
    done
done
echo "obelisknet-local ready, running $@" >&2
"$@" &
command_pid=$!
status=0
wait "$command_pid" || status=$?
command_pid=""
echo "exitting with $status" >&2
exit "$status"
