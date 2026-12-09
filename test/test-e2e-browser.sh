#!/usr/bin/env bash

# End-to-end coverage for the `browser` command against obelisknet-local's real browser service:
# a normal session can run DOM steps and rejects both loopback and an unlisted host.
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
UI_URL="http://127.0.0.1:${UI_PORT}/"

# server.toml on this suite's ports: obelisk sends the execution ID header only to its integration
# origins (not settable by env).
export E2E_SERVER_CONFIG="$E2E_TMP/server.toml"
sed -e "s|127.0.0.1:9195|127.0.0.1:${BROWSER_PORT}|" "$ROOT/server.toml" > "$E2E_SERVER_CONFIG"
# Enable the browser and allowlist the loopback UI to check that network policy still blocks it.
cp "$ROOT/app.toml" "$E2E_TMP/app.toml"
cat >> "$E2E_TMP/app.toml" <<EOF

[cloud.integrations.browser]
type = "browser"
env = "BROWSER_URL"
[[cloud.integrations.browser.allowed_host]]
url_prefix = "$UI_URL"
methods = ["GET"]
EOF
obelisknet-local browser --app "$E2E_TMP/app.toml" --server-config "$E2E_SERVER_CONFIG" \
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
session=\$(browser session create --ttl 120) || exit 1
browser steps "\$session" <<'JSON' || exit 1
{"steps":[{"op":"evaluate","expression":"document.createElement('p').tagName"}]}
JSON
browser steps "\$session" <<'JSON'
{"steps":[{"op":"goto","url":"$UI_URL"}]}
JSON
browser steps "\$session" <<'JSON' && exit 1
{"steps":[{"op":"goto","url":"http://example.invalid/"}]}
JSON
browser session drop "\$session" >/dev/null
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
if ! jq -es --arg ui_host "127.0.0.1:${UI_PORT}" '
    length == 3
    and .[0].results == [{op: "evaluate", value: "P"}]
    and (.[1].denied_hosts | index($ui_host)) != null
    and (.[2].denied_requests | index("GET http://example.invalid/")) != null
    and .[2].results[0].error != null
' <<<"$OUT" >/dev/null; then
    echo "unexpected browser script output:" >&2
    echo "$OUT" >&2
    echo "stderr:" >&2
    node test/e2e-json.js shell-event-stderr shell-browser <<<"$PROJECTION" >&2
    echo "browser service log:" >&2
    cat "$E2E_TMP/browser.log" >&2
    exit 1
fi
echo ">>> browser E2E PASS: the session ran a DOM step and both network destinations were blocked"

"$OBELISK" execution cancel --api-url "$E2E_API_URL" "$SESSION_ID" >/dev/null || true
echo ">>> browser E2E SUITE PASS"
