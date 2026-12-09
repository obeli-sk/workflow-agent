#!/usr/bin/env bash
# Usage: with-sql.sh COMMAND [ARGS...]
# Runs COMMAND with the session database served by `obelisknet-local sql`, which
# applies the migrations declared in app.toml at start and whenever they change.
# SQL_LISTEN (default 127.0.0.1:9198) and SQL_DB (default: where
# `obelisk cloud app db pull --sql` restores the app's database) override where
# it listens and which file it serves. With LOCAL_SQL=false, DATABASE_URL names
# another Hrana server instead.
set -euo pipefail
cd "$(dirname "$0")/.."
SQL_LISTEN=${SQL_LISTEN:-127.0.0.1:9198}
LOCAL_SQL_URL=http://$SQL_LISTEN

if [[ ${LOCAL_SQL:-true} == false ]]; then
    : "${DATABASE_URL:?LOCAL_SQL=false needs DATABASE_URL}"
    exec "$@"
fi
if [[ -n ${DATABASE_URL:-} && $DATABASE_URL != "$LOCAL_SQL_URL" ]]; then
    echo "DATABASE_URL is $DATABASE_URL; set LOCAL_SQL=false to use it" >&2
    exit 1
fi
export DATABASE_URL=$LOCAL_SQL_URL
OBELISKNET_LOCAL=${OBELISKNET_LOCAL:-obelisknet-local}
if ! command -v "$OBELISKNET_LOCAL" >/dev/null; then
    echo "$OBELISKNET_LOCAL is not on PATH; install it or set LOCAL_SQL=false and DATABASE_URL" >&2
    exit 1
fi
sql_args=(sql --app app.toml --listen "$SQL_LISTEN")
[[ -n ${SQL_DB:-} ]] && sql_args+=(--db "$SQL_DB")
"$OBELISKNET_LOCAL" "${sql_args[@]}" &
sql=$!
command_pid=""
cleanup() {
    if [[ -n $command_pid ]]; then
        kill "$command_pid" 2>/dev/null || true
        wait "$command_pid" 2>/dev/null || true
    fi
    kill "$sql" 2>/dev/null || true
    wait "$sql" 2>/dev/null || true
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM
SECONDS=0
until curl -sf "$DATABASE_URL/health" >/dev/null; do
    if ! kill -0 "$sql" 2>/dev/null || [[ $SECONDS -ge 10 ]]; then
        echo "obelisknet-local sql failed to start" >&2
        exit 1
    fi
    sleep 0.2
done
"$@" &
command_pid=$!
status=0
wait "$command_pid" || status=$?
command_pid=""
exit "$status"
