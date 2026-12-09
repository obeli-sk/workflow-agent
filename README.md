# workflow-agent

A coding agent that runs as a durable [Obelisk](https://obeli.sk) workflow. Each
chat session has a persistent virtual filesystem and a single tool, `bash`, through
which the agent explores, builds and deploys Obelisk apps. You can use the same
shell yourself by prefixing a message with `$ `, e.g. `$ ls /workspace`.

Sessions survive restarts. A session waiting for you or for the model costs
nothing but a database row, and it resumes exactly where it left off.

Durable execution and the app's SQL database split the work. The session
workflow drives the conversation; everything it publishes (the transcript, its
name, and the accepted LLM exchanges each model call rebuilds its request from)
is appended to the SQL integration by the `db_append` activity, keyed by
position so a retried append writes nothing twice. The web UI and `chat` read
sessions from the database, so a transcript outlives its execution: once
retention removes the execution, the session stays listed as archived. The
schema is in [`migrations/`](migrations).

## Deploying to Obelisk Cloud

### 1. Clone and name the app

Install the Obelisk CLI and `jq`.

```sh
git clone https://github.com/obeli-sk/workflow-agent.git
cd workflow-agent
```

Pick a unique app name once for each new app. Either write it to `app.toml`:

```sh
OBELISK_APP_NAME=$(obelisk generate app-name --update-app-config)
```

or leave `app.toml` unchanged and export the name instead:

```sh
export OBELISK_APP_NAME=$(obelisk generate app-name)
```

An exported `OBELISK_APP_NAME` takes precedence over `app_name` in `app.toml`.
Keep it exported, or pass `--app NAME`, for every later `obelisk cloud` command,
including future pushes from a new shell.

### 2. Create a cloud token and push the app

Create a dedicated account-wide token so Workflow Agent can manage cloud apps.
It has write access: the agent can create apps, stage drafts, upload deployments
and run executions, but cannot apply, enable, disable or delete apps, stage
secrets, or manage tokens. You apply what it stages. The token inherits the
expiry of your saved default cloud login. Pass the token to the app as a secret.
The Obelisk CLI uses your saved account to authenticate the push.

```sh
CLOUD_ACCOUNT=$(obelisk cloud auth status --json | jq -ec '.accounts[] | select(.default)')
TOKEN_DIR=$(mktemp -d)
TOKEN_FILE="$TOKEN_DIR/token"
obelisk cloud token new --name "$OBELISK_APP_NAME" --output "$TOKEN_FILE" \
  --access write --allow create-apps
```

To let the agent push and apply on its own, create the token with
`--access full` instead. Add `--allow create-apps,delete-apps` if it should
also delete apps.

On public Obelisk Cloud, the TOML configs supply the default API URL
(`https://cloud.obeli.sk/api`) and apps domain (`obelisk.works`). Push with
just the token.

```sh
WORKFLOW_AGENT_CLOUD_TOKEN="$(cat "$TOKEN_FILE")" obelisk cloud app push \
  --secret WORKFLOW_AGENT_CLOUD_TOKEN
```

For a custom cloud, use the saved account's API URL and apps domain when pushing.
Pass both values through to the deployed app.

```sh
CLOUD_API_URL=$(printf '%s\n' "$CLOUD_ACCOUNT" | jq -er '.api_url')
CLOUD_APPS_DOMAIN=$(printf '%s\n' "$CLOUD_ACCOUNT" | jq -er '.apps_domain')
WORKFLOW_AGENT_CLOUD_TOKEN="$(cat "$TOKEN_FILE")" obelisk cloud app push \
  --env "OBELISK_CLOUD_API_URL=$CLOUD_API_URL" \
  --env "OBELISK_CLOUD_APPS_DOMAIN=$CLOUD_APPS_DOMAIN" \
  --secret WORKFLOW_AGENT_CLOUD_TOKEN
```

This uploads `app.toml`, `deployment.toml`, and the JavaScript sources, then
activates the deployment after applying the database migrations. The app uses
your account's LLM integration for model access and its own SQL database, which
supplies `DATABASE_URL`, for sessions.

After the push succeeds, remove the temporary credential file.

```sh
rm "$TOKEN_FILE" && rmdir "$TOKEN_DIR"
```

For later updates, run `obelisk cloud app push` to reuse the saved app settings.
If your deployment used the old `OBELISK_CLOUD_API_TOKEN` app secret, create a
token with a fresh name and pass it as `WORKFLOW_AGENT_CLOUD_TOKEN` on the next push.
To change the agent's access later, do the same with the new `--access`, then
revoke the old token with `obelisk cloud token revoke ID`. No code change is
needed: the agent falls back to staging when an operation needs full access.

### 3. Open the agent

```sh
obelisk cloud app status
```

Open the **Internal webhooks** URL from the output and sign in. Choose a model
and send a prompt to start a session. Send `$ ls /workspace` to try the shell
directly.

![workflow-agent web UI](docs/workflow-agent.png)

## Running locally

With Obelisk and `just` installed, start the server from the checkout.

```sh
export LLM_BASE_URL=http://127.0.0.1:9190/v1  # any OpenAI- or Anthropic-compatible endpoint
just serve
```

Open http://localhost:9091. `just serve` uses `obelisk server run --dev` to
start the private `internal` server on localhost without credentials, and the
local browser service when available (see [Browser control](#browser-control)).

It also runs `obelisknet-local sql` (from
[obelisknet-local](https://github.com/obeli-sk/obelisknet-local), provided by
the dev shell) to serve the session database on
`DATABASE_URL=http://127.0.0.1:9198`, applying the migrations declared in
`app.toml`. The file is where `obelisk cloud app db pull --sql` restores the
cloud database, so a pulled copy can be browsed locally. To use another Hrana
server, set `LOCAL_SQL=false` and `DATABASE_URL`.

You can send messages while the agent is working. A message is queued for the
agent's next step, and a `$ ` command runs right away. A session with no input
for 7 days ends on its own.

`just serve` uses a 2 MiB persisted-value limit for deployment manifests and
source attachments. Obelisk writes logs to the console.

## Configuration

Runtime settings use environment variables read at server start. Self API and
Web UI addresses are internal public-env sources declared in `app.toml`:

| Variable | Source | Purpose |
| --- | --- | --- |
| `OBELISK_API_URL` | API listener URL | The agent's own instance for UI polling and session control. |
| `OBELISK_UI_URL` | Web UI listener URL | Browser links; ObeliskNet sets the public URL. |
| `DATABASE_URL` | `obelisknet-local` locally; supplied by cloud | The session database's Hrana URL. |

### LLM

| Variable | Default | Purpose |
| --- | --- | --- |
| `LLM_BASE_URL` | required locally; supplied by cloud | API base URL including its version path, as OpenAI SDKs expect, e.g. `https://openrouter.ai/api/v1`. Models are discovered from `GET <LLM_BASE_URL>/models`. |
| `LLM_API_KEY` | unset | Bearer token, if the endpoint needs one. |
| `AGENT_MODELS` | unset | Fallback model catalog (JSON), used when discovery is unavailable. |

A session can pick the API explicitly (the UI's api selector, `chat create --api`):
`openai-chat-completions`, `openai-responses` or `anthropic-messages`. When
none is picked, the model's `AGENT_MODELS` `api_type` applies, then the first
supported API the Obelisk LLM gateway advertises in the model list's
`obelisk_apis`, else chat completions. Child sessions inherit their parent's choice.

For local development, set `LLM_BASE_URL` explicitly. Cloud deployment uses the
account's `llm` integration declared in `app.toml`, overriding local values.
A local endpoint option is
[agent-backed-llm-server](https://github.com/obeli-sk/agent-backed-llm-server),
which serves Claude and Codex subscriptions locally. Two ready-made catalogs ship
for other endpoints, used as `AGENT_MODELS="$(cat models.openrouter.json)"`:

- `models.openrouter.json`: [OpenRouter](https://openrouter.ai), with
  `LLM_BASE_URL=https://openrouter.ai/api/v1` and `LLM_API_KEY`.
  OpenRouter's discovery works too, so the catalog is optional there.
- `models.exe-integration.json`: the keyless exe.dev LLM integration at
  `https://llm.int.exe.xyz`. From outside exe.dev, use the reverse proxy in
  [`examples/exe-llm-proxy.conf`](examples/exe-llm-proxy.conf) over an SSH tunnel.

### Manage cloud apps from the agent

The agent controls apps through `obelisk cloud ...`, which talks to a cloud
provisioner with the same API as ObeliskNet. Without a token, `obelisk cloud`
is left out of the system prompt. The cloud deployment steps configure access for
the hosted agent. For a local agent, export the token before starting the server.

```sh
export WORKFLOW_AGENT_CLOUD_TOKEN=...
```

The agent is then told about your apps and can run, for example:

```sh
obelisk cloud app list
obelisk cloud app stage                     # create or update the app from ./app.toml, stage deployment.toml
obelisk cloud app execution list --app NAME
```

With a write-access token the agent stages changes and asks you to apply them
with `obelisk cloud app apply --app NAME` or from the dashboard. A full-access
token also lets it run `obelisk cloud app push` and `apply` itself.

The default cloud API is `https://cloud.obeli.sk/api`. For a custom cloud,
pass `OBELISK_CLOUD_API_URL` and `OBELISK_CLOUD_APPS_DOMAIN` to `just serve`.
The domain sets the allowed app host pattern
`https://*.<domain>`. The webhook grant is GET-only and carries no API token.
`obelisk cloud app status --app NAME` lists the app's API, Web UI and webhook URLs.

Interactive commands (`--fill`) are not
available from the session; `--fill-non-interactive` reads exported shell variables. See [`docs/obelisk-cloud.md`](docs/obelisk-cloud.md).

### Docs and example apps

The agent reads the Obelisk documentation from https://obeli.sk.
`OBELISK_VERSION` pins it to a release (default `latest`) and is stated in the
system prompt; `DOCS_URLS_JSON` replaces the URL list.

The system prompt tells agents to request Markdown when fetching Obelisk docs:

```sh
curl -H 'Accept: text/markdown' https://obeli.sk/docs/latest/js/js-workflows/
```

Agents follow the index links for the target version, preserving resolved links,
code blocks and tables without the HTML navigation.

JS example apps from the [app catalog](https://obeli.sk/docs/latest/apps/) are
mounted read-only under `/workspace/examples/<name>`. The website publishes each
repo's text files per commit under `$EXAMPLES_URL/examples/<name>/<commit>/`, and
`$EXAMPLES_URL/docs/$OBELISK_VERSION/examples.json` names the commit each version
uses (defaults `https://obeli.sk` and `latest`). The first access fetches the
repo's file listing and pins its commit; files are then fetched one at a time and
cached. Override the list with `APPS_JSON`:

```sh
export APPS_JSON='[{"name":"demo-tutorial","description":"JS: the tutorial app"}]'
```

`obelisk generate new --template <TEMPLATE>` writes the templates vendored from
obelisk's `examples/templates` by `scripts/update-obelisk-api.sh`, without
network access.

## The shell

`help` lists the commands, which cover the usual file, text and search tools.
Besides those, the shell provides:

- `obelisk cloud app deployment pull ID -o DIRECTORY --app NAME`: an editable
  snapshot of a deployment; source files load when first read.
- `obelisk cloud ...`: the apps in the cloud (see above).
- `curl`: GET-only, limited to the Obelisk docs and the apps' webhooks.
- `browser`: headless browser sessions (see below).
- `email`: optional email to the app owner (see below).
- `chat`: other sessions (see below).
- `mount`: what is mounted where.

- `ask-user QUESTION`: stops and asks you something mid-task; the question
  appears in the UI as a form. Enter submits the answer; Shift+Enter inserts a
  newline. The question and answer stay in the timeline after submission.

Background jobs (`&`, `jobs`, `wait`) are not supported.

## Email

The `email` integration in `app.toml` gives sessions an `email` command that
mails the app owner, e.g. to report a finished long task. The cloud supplies
`EMAIL_URL`; the sender is `<app_name>@obelisk.works` and the recipient is the
account's email. The cloud dedups a retried send, so transient failures are
retried automatically. Locally, point `EMAIL_URL` at any Resend-compatible
`POST /emails` endpoint, or leave it unset to hide the command.

```sh
email --subject "Nightly build" "All 412 tests pass."
just test 2>&1 | email --subject "Test log"
```

## Browser control

The `browser` integration in `app.toml` gives sessions a `browser` command for
headless browser sessions (Lightpanda). The cloud supplies `BROWSER_URL`; up to
two 128 MB sessions run at once on the 512 MB Machine.

Out of the box, only debug sessions work. They load the app's loopback `debug`
server, which serves the agent's own UI, so the agent can inspect how it
renders. The UI's CDN assets are denied there, so messages render as plain
text. To browse other sites, add a `[[cloud.integrations.browser.allowed_host]]`
entry for each page, login and asset host you need (with `methods`, and
optionally `request_url_regex`), and apply the app configuration. When enabled,
the system prompt includes browser usage, session lifecycle, host policy and
failure recovery guidance.

```sh
browser session list                          # open sessions and the executions that created them
session=$(browser session create --ttl 600)   # --debug for the agent's own UI
browser steps "$session" <<'JSON'
{"steps":[
  {"op":"goto","url":"https://app.example.com"},
  {"op":"content","format":"markdown"}
]}
JSON
browser session status "$session"  # JSON, including expires_at
browser session log "$session"     # every request, allowed or denied, and each batch
browser session drop "$session"
```

`browser --help` describes the step operations and locators. Creation prints
only the session ID; the other commands print JSON. Failed steps return a
nonzero exit code with partial results and denied hosts still on stdout.
Requests are not automatically retried: inspect the page after an ambiguous
failure before repeating an action. `browser steps ID --idempotency-key KEY`
can retrieve a completed batch's cached result while its key remains in the
session's last 16 keys. A key must identify the same batch.

Steps, status, and logs require the root execution that opened the browser session.
Later activities in the same agent run can use it. Listing and dropping sessions work across
runs so an agent can clean up sessions left open by an earlier execution.

Sessions end on expiry, restart, crash or memory exhaustion. Create a new one
explicitly when needed. Lightpanda supports DOM interaction, HTML and Markdown,
but has no screenshots. The agent operates within the configured host policy.

Locally, `just serve` starts
[obelisknet-local](https://github.com/obeli-sk/obelisknet-local), the cloud's
browser service with the same Lightpanda release, when it is on `PATH` (the dev
shell provides it on x86_64 Linux) and `BROWSER_URL` is unset. Bubblewrap needs
unprivileged user namespaces. `server.toml`
serves the `debug` server on `127.0.0.1:9092`, which the service reads as the
only destination of debug sessions, and adds the calling execution's ID to
requests to the service. Export the same `OBELISK_API_TOKEN` to the server
and the service to see denied requests as system events.

## Sessions talking to each other: `chat`

```sh
chat models                          # available models
chat list                            # sessions, newest first
chat read E_...                      # transcript (--tail N, --turn N, --json)
chat state E_...                     # whether a session is working or waiting
chat send E_... please re-check X    # message another session
chat create --model claude "prompt"  # start a child session, prints its id
chat create '$ ls -la'               # start a child session in the shell
chat create --name research "..."    # named child session
chat create --top-level "..."        # independent session
chat current                         # this session's id and name
chat rename my-session               # rename this session
```

Child sessions start with an empty history, so put everything they need in
the prompt. They are cancelled together with their parent and are listed under
it in the sidebar.

## Development

Application sources live in `src/`, which holds only files a `deployment.toml` component imports:
`obelisk cloud app pull` restores nothing else. Unit tests live in
`test/unit/`, mirroring the `src/` layout; end-to-end suites and fixtures live in `test/`.

```sh
just test-js
just test        # including end-to-end tests
```

The Obelisk API client is generated from a separately pinned contract. Refresh it
with `scripts/update-obelisk-api.sh`; see
[`assets/schemas/README-obelisk-api.md`](assets/schemas/README-obelisk-api.md).

Design notes live in [`docs/`](docs/).

## License

Apache-2.0. The vendored just-bash port (`src/vendor/just-bash`) keeps its own LICENSE/NOTICE under
`licenses/just-bash`, outside `src/`, which holds only deployed files.
