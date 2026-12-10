#!/usr/bin/env bash

# Upper bound for any single wait; only reached when something is actually broken.
E2E_WAIT_SECONDS="${E2E_WAIT_SECONDS:-180}"
E2E_POLL_SECONDS="${E2E_POLL_SECONDS:-0.5}"

# Retries a command until it succeeds or E2E_WAIT_SECONDS pass (status 1).
e2e_wait_until() {
    local deadline=$((SECONDS + E2E_WAIT_SECONDS))
    until "$@"; do
        (( SECONDS < deadline )) || return 1
        sleep "$E2E_POLL_SECONDS"
    done
}

# Wait check: SESSION shows an input offer not yet taken; sets PROJECTION and E2E_OFFER.
e2e_fresh_offer() {
    PROJECTION="$(run_detail "$1")" || return 1
    E2E_OFFER="$(node "$ROOT/test/e2e-json.js" input-offer-id <<<"$PROJECTION" 2>/dev/null)" || return 1
    [[ -n "$E2E_OFFER" ]] && ! grep -qxF -- "$E2E_OFFER" "$E2E_TMP/used-offers" 2>/dev/null
}

e2e_wait_offer() {
    e2e_wait_until e2e_fresh_offer "$1" \
        || { echo "no fresh input offer for $1: $PROJECTION" >&2; return 1; }
}

# Prints SESSION's next fresh offer and records it as used on disk.
e2e_take_offer() {
    e2e_wait_offer "$1" || return 1
    printf '%s\n' "$E2E_OFFER" >> "$E2E_TMP/used-offers"
    printf '%s\n' "$E2E_OFFER"
}

# Wait check: SESSION's opening shell script (shell-opened-0) finished; sets PROJECTION.
e2e_opened_shell_done() {
    PROJECTION="$(curl --fail --silent "$1/api/runs/$2")" \
        && node "$ROOT/test/e2e-json.js" check-shell-event-done shell-opened-0 <<<"$PROJECTION" 2>/dev/null
}

e2e_init() {
    local suite="$1"
    local api_port="$2"
    local ui_port="$3"
    local token="$4"

    OBELISK="${OBELISK:-obelisk}"
    E2E_TMP="$(mktemp -d -t "${suite}-XXXXXX")"
    E2E_API_URL="http://127.0.0.1:${api_port}"
    E2E_SERVER_PID=""
    E2E_EXAMPLES_PID=""
    E2E_DEPLOYMENTS=()

    export OBELISK_API_TOKEN="$token"
    # No provisioner, so `obelisk cloud` stays out of the prompt.
    unset WORKFLOW_AGENT_CLOUD_TOKEN
    # The app name comes from app.toml, not from the developer's shell.
    unset OBELISK_APP_NAME
    export OBELISK__API__LISTENING_ADDR="127.0.0.1:${api_port}"
    export OBELISK__HTTP_SERVER__INTERNAL__LISTENING_ADDR="127.0.0.1:${ui_port}"
    # OBELISK_UI_URL is a required internal webui-url source, so the Web UI must listen.
    export OBELISK__WEBUI__LISTENING_ADDR="127.0.0.1:$((api_port + 200))"
    export OBELISK__DATABASE__SQLITE__DIRECTORY="${E2E_TMP}/obelisk-sqlite"
    # obelisknet-local on this suite's ports with a fresh session database
    # (scripts/with-integrations.sh, which sets DATABASE_URL, LLM_BASE_URL and BROWSER_URL).
    unset DATABASE_URL LLM_BASE_URL BROWSER_URL LOCAL_INTEGRATIONS
    export OBELISKNET_LOCAL_SQL_LISTEN="127.0.0.1:$((api_port + 600))"
    export OBELISKNET_LOCAL_SQL_DB="${E2E_TMP}/sessions.db"
    export OBELISKNET_LOCAL_LLM_LISTEN="127.0.0.1:$((api_port + 800))"
    export OBELISKNET_LOCAL_BROWSER_LISTEN="127.0.0.1:$((api_port + 1000))"
    # Keep default E2E startup hermetic and tokenless; a dedicated suite overrides this.
    export APPS_JSON="[]"
    # The LLM integration forwards to a closed port, so no suite reaches a real LLM; suites that
    # talk to a model start test/e2e-llm-server.mjs and point it there.
    export OBELISKNET_LOCAL_LLM_BASE_URL="http://127.0.0.1:9/v1"
    unset OBELISKNET_LOCAL_LLM_API_KEY OBELISKNET_LOCAL_LLM_DEFAULT_MODEL OBELISKNET_LOCAL_LLM_API_RULES
    # Closed port, so no suite reaches obeli.sk for example mounts; mount suites start their own mock.
    export EXAMPLES_URL="http://127.0.0.1:9"
    # The release under test; the examples mock serves any version.
    export OBELISK_VERSION="v0.43.0"
    # No live docs fetch at session start; the system prompt keeps its placeholder.
    export DOCS_URLS_JSON="[]"

    trap e2e_cleanup EXIT
    # A runner timeout or Ctrl-C must still stop the isolated servers.
    trap 'exit 130' INT TERM
}

e2e_examples_listening() {
    E2E_EXAMPLES_PORT="$(sed -n 's/^fake examples listening on //p' "$E2E_TMP/examples.log")"
    [[ -n "$E2E_EXAMPLES_PORT" ]]
}

# Serves each name=DIR through test/e2e-examples-server.mjs and points the mount activity at it.
e2e_start_examples_mock() {
    node "$ROOT/test/e2e-examples-server.mjs" "$@" > "$E2E_TMP/examples.log" 2>&1 &
    E2E_EXAMPLES_PID=$!
    e2e_wait_until e2e_examples_listening || { echo "fake examples did not start: $(cat "$E2E_TMP/examples.log")" >&2; return 1; }
    export EXAMPLES_URL="http://127.0.0.1:${E2E_EXAMPLES_PORT}"
}

e2e_cleanup() {
    [[ -z "$E2E_EXAMPLES_PID" ]] || kill "$E2E_EXAMPLES_PID" 2>/dev/null || true
    if [[ -n "$E2E_SERVER_PID" ]]; then
        echo ">>> stopping isolated obelisk server (pid $E2E_SERVER_PID)"
        # TERM, not INT: with-integrations.sh runs in the background of a non-interactive
        # shell, so it ignores SIGINT; the SIGKILL fallback would orphan obelisk
        # and obelisknet-local, which then hold the ports for the next run.
        kill -SIGTERM "$E2E_SERVER_PID" 2>/dev/null || true
        local waited=0
        while kill -0 "$E2E_SERVER_PID" 2>/dev/null; do
            if [[ $waited -ge 5 ]]; then
                kill -SIGKILL "$E2E_SERVER_PID" 2>/dev/null || true
                break
            fi
            sleep 1
            ((waited += 1)) || true
        done
    fi
    if ((${#E2E_DEPLOYMENTS[@]})); then
        rm -f -- "${E2E_DEPLOYMENTS[@]}"
    fi
    echo ">>> preserved isolated sqlite state at ${E2E_TMP}/obelisk-sqlite and ${OBELISKNET_LOCAL_SQL_DB}"
}

# Done waiting once the API answers or the server process has exited.
e2e_server_settled() {
    "$OBELISK" component list --api-url "$1" >/dev/null 2>&1 || ! kill -0 "$2" 2>/dev/null
}

e2e_start_server() {
    local deployment="${1:-$ROOT/deployment.toml}"
    export OBELISK__LIMITS__MAX_PERSISTED_VALUE_SIZE__MIB="${OBELISK__LIMITS__MAX_PERSISTED_VALUE_SIZE__MIB:-2}"

    echo ">>> starting ISOLATED obelisk server on ${E2E_API_URL} (sqlite: ${E2E_TMP}/obelisk-sqlite, sessions: ${OBELISKNET_LOCAL_SQL_DB})"
    # --dev starts the `internal` server, which serves the UI, without credentials.
    APP_CONFIG="${E2E_APP_CONFIG:-$ROOT/app.toml}" SERVER_CONFIG="${E2E_SERVER_CONFIG:-$ROOT/server.toml}" \
        "$ROOT/scripts/with-integrations.sh" "$OBELISK" server run --dev \
        --server-config "${E2E_SERVER_CONFIG:-$ROOT/server.toml}" \
        --app-config "${E2E_APP_CONFIG:-$ROOT/app.toml}" \
        --deployment "$deployment" \
        > "$E2E_TMP/server.log" 2>&1 &
    E2E_SERVER_PID=$!

    echo ">>> waiting for the server to become ready"
    if ! e2e_wait_until e2e_server_settled "$E2E_API_URL" "$E2E_SERVER_PID" || ! kill -0 "$E2E_SERVER_PID" 2>/dev/null; then
        echo "server did not become ready; log:" >&2
        cat "$E2E_TMP/server.log" >&2
        return 1
    fi
}
