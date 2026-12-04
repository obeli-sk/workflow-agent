#!/usr/bin/env bash

# End-to-end coverage for the `browser` command against obelisknet-local's real browser service:
# a debug session loads the agent's own UI from the debug server, and normal sessions are refused
# because app.toml has no allowed_host entry for them.
# Needs obelisknet-local, which is built for x86_64 Linux only; skipped elsewhere unless CI is set.

set -euo pipefail
cd "$(dirname "$0")/.."
ROOT="$PWD"
source "$ROOT/test/e2e-lib.sh"

if ! command -v obelisknet-local >/dev/null; then
    [[ -z "${CI:-}" ]] || { echo "obelisknet-local is not on PATH" >&2; exit 1; }
    echo ">>> browser E2E SKIP: obelisknet-local is not on PATH"
    exit 0
fi

API_PORT=28021
UI_PORT=28096
BROWSER_PORT=28097
e2e_init "browser-e2e" "$API_PORT" "$UI_PORT" "e2e-browser-token"
export OBELISK_API_URL="$E2E_API_URL"
export BROWSER_URL="http://127.0.0.1:${BROWSER_PORT}"
DEBUG_URL="http://${OBELISK__HTTP_SERVER__DEBUG__LISTENING_ADDR}/"

# server.toml on this suite's ports: obelisknet-local reads the debug server's address from it, and
# obelisk sends the execution ID header only to its integration origins (not settable by env).
export E2E_SERVER_CONFIG="$E2E_TMP/server.toml"
sed -e "s|127.0.0.1:9092|${OBELISK__HTTP_SERVER__DEBUG__LISTENING_ADDR}|" \
    -e "s|127.0.0.1:9195|127.0.0.1:${BROWSER_PORT}|" "$ROOT/server.toml" > "$E2E_SERVER_CONFIG"
obelisknet-local browser --app "$ROOT/app.toml" --server-config "$E2E_SERVER_CONFIG" \
    --listen "127.0.0.1:${BROWSER_PORT}" --obelisk-api "$E2E_API_URL" \
    > "$E2E_TMP/browser.log" 2>&1 &
E2E_BROWSER_PID=$!
cleanup() {
    kill "$E2E_BROWSER_PID" 2>/dev/null || true
    e2e_cleanup
}
trap cleanup EXIT
browser_listening() { curl --silent --output /dev/null "$BROWSER_URL/v1/sessions"; }
e2e_wait_until browser_listening || { echo "browser service did not start: $(cat "$E2E_TMP/browser.log")" >&2; exit 1; }

e2e_start_server

RUN_FFQN="obelisk-agent:workflow/workflow.run-cancellable"
UI_BASE="http://127.0.0.1:${UI_PORT}"
run_detail() {
    curl --fail --silent --show-error "$UI_BASE/api/runs/$1" 2>&1
}
projection_check() {
    local session_id="$1"
    shift
    PROJECTION="$(run_detail "$session_id")" \
        && node test/e2e-json.js "$@" <<<"$PROJECTION" >/dev/null 2>&1
}

SESSION_ID="$("$OBELISK" generate execution-id)"
"$OBELISK" execution submit --api-url "$E2E_API_URL" -e "$SESSION_ID" "$RUN_FFQN" \
    '["", null, null, null, null, null]'
INJECTION_ID="$(e2e_take_offer "$SESSION_ID")"

SCRIPT="$(cat <<EOF
debug=\$(browser session create --debug --ttl 120)
browser steps "\$debug" <<'JSON'
{"steps":[{"op":"goto","url":"$DEBUG_URL"}]}
JSON
browser session drop "\$debug" >/dev/null
browser session create --ttl 120 2>&1 || echo normal-refused
EOF
)"
curl --fail --silent --show-error \
    -H 'content-type: application/json' \
    -d "$(node test/e2e-json.js shell-input "$INJECTION_ID" shell-browser "$SCRIPT")" \
    "$UI_BASE/api/input/$SESSION_ID" >/dev/null

e2e_wait_until projection_check "$SESSION_ID" check-shell-event-done shell-browser || {
    echo "browser script did not finish: $PROJECTION" >&2
    echo "browser service log:" >&2
    cat "$E2E_TMP/browser.log" >&2
    exit 1
}
OUT="$(node test/e2e-json.js shell-event-stdout shell-browser <<<"$PROJECTION")"
expect_out() {
    [[ "$OUT" == *"$1"* ]] || {
        echo "expected '$1' in the browser script output:" >&2
        echo "$OUT" >&2
        echo "stderr:" >&2
        node test/e2e-json.js shell-event-stderr shell-browser <<<"$PROJECTION" >&2
        echo "browser service log:" >&2
        cat "$E2E_TMP/browser.log" >&2
        exit 1
    }
}
expect_out '"title": "obelisk-agent"'
expect_out "No allowed_host entry for normal sessions"
expect_out normal-refused
echo ">>> browser E2E PASS: debug session loaded the agent UI, normal sessions are refused without allowed_host"

"$OBELISK" execution cancel --api-url "$E2E_API_URL" "$SESSION_ID" >/dev/null || true
echo ">>> browser E2E SUITE PASS"
