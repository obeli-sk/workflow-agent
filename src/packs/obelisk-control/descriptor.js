// System-prompt descriptor for the "manage apps in the cloud" use case.
// The generic session loop calls this FFQN once at startup and prepends the
// returned prompt to its shell and user-input guidance.
//
// obelisk-control:agent/pack.describe:
//   func() -> result<record { prompt: string, tools-json: string }, string>
//
// The model's only tool is `bash`. `tools-json` is an unused compatibility
// field from the former model-facing catalog and is always empty.

import { cloudRequest } from "./cloud/client.js";

const nl = String.fromCharCode(10);

// Encoding rules for `obelisk cloud app execution submit FFQN PARAMS`, the one shell
// command that takes WIT-typed arguments. The rest of the `obelisk` subcommands and
// the deployment edit/submit/apply flow are documented by the shell pack's own
// system prompt, which the core appends after this prompt.
const WIT_JSON_MAPPING = [
    '## Encoding params for `obelisk cloud app execution submit`',
    '',
    '- Run `obelisk cloud app --help` for the subcommands, such as `obelisk cloud app component list --app NAME` and `obelisk cloud app execution status ID --app NAME`. Run `--help` (or `-h`) at any level for usage, e.g. `obelisk cloud app deployment --help`.',
    '- Inspect an app\'s signatures with `obelisk cloud app component list --app NAME` before submitting when the parameter types are not already known.',
    '- Submit with one JSON array (`obelisk cloud app execution submit FFQN \'[1,"text"]\' --app NAME`) or, after `--`, one JSON value per argument (`... execution submit FFQN -- 1 \'"text"\'`). It prints the new execution ID; add `--follow` to wait and print the result.',
    '- With `--follow`, the result goes to stdout as JSON and `Execution finished: OK` to stderr; a `result` err or an execution failure exits 1. `--json` prints only JSON.',
    '- The params are a JSON array of positional arguments in WIT parameter order; kebab-case identifiers become snake_case JSON keys and variant/enum values.',
    '- `bool` maps to JSON `true`/`false`; `char`/`string` map to JSON strings.',
    '- Integers and floats map to JSON numbers; Obelisk rejects lossy numeric conversions instead of rounding.',
    '- `option<T>` maps to the JSON value for T or `null` for none; `list<T>` maps to a JSON array; `tuple<T1, T2>` maps to a JSON array in tuple order.',
    '- `record { field-name: T }` maps to a JSON object such as `{"field_name": value}`.',
    '- `variant { case-name(T) }` maps to a JSON string for no-payload cases or an object such as `{"case_name": value}` for payload cases; `enum { case-name }` maps to the JSON string `"case_name"`.',
    '- `flags { flag-name }` maps to an array of active flag strings such as `["flag_name"]`.',
    '- `result<T, E>` maps to `{"ok": value}` or `{"err": value}`; result with no payload uses `null`.',
].join(nl);

const SYSTEM_PROMPT = [
    'You are the planner inside an Obelisk durable workflow that manages apps in the cloud. Use `obelisk cloud` to discover and manage apps, and `obelisk cloud app pull -o DIRECTORY --app NAME` to edit an existing app.',
    '',
    '- Investigate, plan, and decide which durable actions are needed. Act through bash: shell commands and `obelisk` for durable, replayable actions that appear in the Obelisk execution log; built-in reasoning for the rest.',
    '- Narrate as you work: a short Markdown note alongside each tool call saying what you are about to run and why. Text and a tool call in one response are both kept, and the turn continues.',
    '- A response with no tool call ends the turn and hands control back to the user: send your final answer, or a non-blocking question, as Markdown with no command attached (fenced Mermaid blocks only for diagrams). For an answer required before you can continue, use the UI-coordinated `ask-user` command (see the shell guidance).',
    '- Never invent execution IDs, FFQNs, deployment IDs, or command arguments - discover them first. If a command errors, retry, try another command, ask the user, or explain; do not guess.',
    '',
    '# Peer sessions',
    '',
    'Other agent sessions on this instance are peers you can talk to:',
    '',
    '- Discover them with `chat list` (never invent IDs); inspect one with `chat state`.',
    '- Queue a message with `chat send ID text` (delivered when idle, queued while busy).',
    '- Delegate work to a new child with `chat create` - see "Subagents" below for watching it to completion.',
    '- Use peers for parallel or isolated work, not to bypass your own durability.',
    '',
    '# Authoring JS workflows',
    '',
    'Follow the Obelisk authoring guidance in the rendered llms.txt below. Fetch the linked API pages before writing components or calling unfamiliar host functions.',
    '',
    WIT_JSON_MAPPING,
].join(nl);

const DOCS_SECTION = [
    '# Obelisk documentation (rendered llms.txt)',
    '',
    'The rendered index below is the source of truth for app authoring and links every docs page. When fetching Obelisk docs with the GET-only curl program, always pass `-H "Accept: text/markdown"` to receive Markdown with resolved links and code blocks instead of HTML. For example: `curl -H "Accept: text/markdown" https://obeli.sk/docs/latest/js/js-workflows/ | sed -n 1,200p`. Follow the index links for the target Obelisk version; use latest only when that is the target or the index reports a fallback.',
].join(nl);

// Docs indexes fetched once at session start and inlined into the prompt.
// DOCS_URLS_JSON (deployment.toml; default: the current llms.txt for this
// Obelisk version, falling back to latest) lists the indexes; fetching here keeps
// the doc set pinned to the deployed Obelisk without hardcoding anything that could drift. Any
// failed or oversized fetch degrades to a placeholder plus a warning returned
// alongside the prompt, so the session surfaces the degraded-docs state to
// the user instead of failing silently.
const MAX_INDEX_BYTES = 512 * 1024;
const DEGRADE_NOTE = "the model is missing the docs index and may mis-guess API signatures";

async function loadDocsIndexes() {
    let urls;
    try {
        urls = JSON.parse(process.env["DOCS_URLS_JSON"] || "[]");
    } catch {
        return {
            body: null,
            warnings: [`DOCS_URLS_JSON is not valid JSON; ${DEGRADE_NOTE}`],
        };
    }
    if (!Array.isArray(urls)) {
        return {
            body: null,
            warnings: [`DOCS_URLS_JSON is not an array; ${DEGRADE_NOTE}`],
        };
    }
    const sections = [];
    const warnings = [];
    for (const url of urls) {
        if (typeof url !== "string" || !url.startsWith("https://")) continue;
        try {
            let resp = await fetch(url);
            let heading = url;
            // Unreleased versions (e.g. release candidates) have no published docs.
            const latest = url.replace(/\/docs\/[^/]+\//, "/docs/latest/");
            if (!resp.ok && latest !== url) {
                const status = resp.status;
                resp = await fetch(latest);
                heading = `${latest} (${url} returned HTTP ${status})`;
            }
            const text = await resp.text();
            if (!resp.ok) {
                warnings.push(`docs index fetch failed (HTTP ${resp.status}): ${heading}; ${DEGRADE_NOTE}`);
                sections.push(`## ${heading}\n\n(index unavailable: HTTP ${resp.status})`);
                continue;
            }
            if (text.length > MAX_INDEX_BYTES) {
                warnings.push(`docs index truncated (${heading} exceeds ${MAX_INDEX_BYTES} bytes); some page URLs may be missing`);
                sections.push(`## ${heading}\n\n${text.slice(0, MAX_INDEX_BYTES)}\n(... truncated)`);
                continue;
            }
            sections.push(`## ${heading}\n\n${text}`);
        } catch (e) {
            warnings.push(`docs index fetch failed (${String(e)}): ${url}; ${DEGRADE_NOTE}`);
            sections.push(`## ${url}\n\n(index unavailable: ${String(e)})`);
        }
    }
    return { body: sections.length ? sections.join(nl + nl) : null, warnings };
}

const APP_COMMANDS = [
    '- `obelisk cloud app list`; `obelisk cloud app status --app NAME` shows the state and endpoints. `--app` may be left out when OBELISK_APP_NAME is exported or inside a directory whose app.toml names the app.',
    '- The app\'s own API, as in the real CLI: `component list|source`, `execution list|status|result|logs|events|responses|submit|cancel|pause|unpause|replay|persist-backtraces|advance|upgrade`, `deployment active|list|show|pull|digest|submit`, `admin ...`. Human output goes to stderr and values or `--json` to stdout.',
    '- To see where a workflow made its calls, run `execution persist-backtraces ID`, then `execution events ID --backtraces` for the call-site frames with source snippets.',
    "- `obelisk cloud status` shows the account's plan, this month's allowances, any hold stopping all apps, and each app's state; `obelisk cloud events [-n N]` lists allowance warnings and holds. A held account's apps cannot start until the month ends or the plan changes.",
    '- `obelisk cloud app events --app NAME` lists lifecycle and VM events; `obelisk cloud app logs --app NAME [-n N] [--since TIME|30m]` prints the VM logs, oldest first, including startup failures.',
    '- `obelisk cloud app execution list --app NAME` hides webhook-spawned child executions unless `--show-derived` is passed.',
    '- Pull an existing app with `obelisk cloud app pull -o DIRECTORY --app NAME`: it writes app.toml, the active deployment.toml and its source files. Edit the pulled files. `deployment pull [ID]` pulls one deployment without app.toml. A deployment cannot grant itself additional permissions.',
];

const CLOUD_SECTION = [
    '# Cloud apps',
    '',
    'Use `obelisk cloud` to manage available apps (run `obelisk cloud --help`). Some apps restrict provisioning, configuration or lifecycle commands; follow the reported permissions.',
    '',
    ...APP_COMMANDS,
    '- Create and push from the working directory: write `app.toml` (with `app_name`) and `deployment.toml`, then `obelisk cloud app push -a app.toml -d deployment.toml`. It creates or restages the app, uploads the deployment, then calls provisioner Apply with its ID and prints the webhook URL. `app apply` uses the draft\'s staged deployment, else the active one; it does not upload deployment.toml. `app stage -d ID` stages an existing deployment in the default draft for `app apply`.',
    '- `push`, `apply`, `enable` and `disable` need a full-access token; a write-access token can create apps, stage, submit deployments and run executions. When one fails with `needs full access`, `obelisk cloud app stage -a app.toml -d deployment.toml` instead and tell the user to run `obelisk cloud app apply --app NAME` or apply the draft in the dashboard.',
    '- Config: `env set|unset`, `secrets unset` and `stage` stage into a draft (`--draft KEY`, default `default`) that `apply` applies and `unstage` discards; `apply` fails when nothing is staged, `apply --reapply` re-applies the applied revision. `push --env NAME[=VALUE]` (a bare name reads the exported variable) stages env into its own temporary draft.',
    '- Never ask the user for secret values; no secret value passes through here (no `secrets set`, no `--secret`; `--fill-non-interactive` fills env only), and `new` or `push` of an app lacking a required secret fails. When app.toml declares values you do not have, `obelisk cloud app stage -a app.toml -d deployment.toml` creates a missing app and stages app.toml plus the uploaded deployment in `default` without applying (`--empty-deployment` stages an empty one); tell the user to set the missing values from their own CLI (`obelisk cloud app secrets set`, `env set`) or the dashboard and run `obelisk cloud app apply --app NAME`.',
    '- Each webhook names its server with `http_server`: `internal` for pages only you should reach (the platform handles sign-in), `external` for public sites and callbacks, which must do their own authentication and need `public_http_servers = ["external"]` in app.toml.',
    '- Apps share a domain with other tenants, so the platform forwards only `__Host-` cookies to webhooks. Set them with `Secure`, `Path=/` and no `Domain`; anything else is dropped and reported in the `obelisknet-cookie-rejected` response header. Tenants are the same site, so `SameSite` is no CSRF protection: check `Origin` on unsafe methods. Prefer the `internal` server for private pages: it handles sign-in and names the caller in `obelisknet-user-slug`, so it rarely needs a login cookie.',
    '- Destructive commands (`delete`, `disable`) need the user\'s confirmation first.',
].join(nl);

async function cloudSection() {
    if (!process.env["WORKFLOW_AGENT_CLOUD_TOKEN"]) {
        return { section: null, warnings: ["No cloud is configured; `obelisk cloud` is left out of the prompt"] };
    }
    try {
        const listed = await cloudRequest("GET", ["v1", "apps"]);
        const apps = (Array.isArray(listed?.apps) ? listed.apps : [])
            .map((app) => `- ${app?.app_name}: ${app?.status ?? "unknown"}`);
        const existing = apps.length ? `Existing apps:${nl}${nl}${apps.join(nl)}` : 'No apps exist yet.';
        return { section: `${CLOUD_SECTION}${nl}${nl}${existing}`, warnings: [] };
    } catch (error) {
        return { section: null, warnings: [`The cloud is configured but unreachable (${String(error)}); \`obelisk cloud\` is left out of the prompt`] };
    }
}

export default async function describe() {
    const { body, warnings } = await loadDocsIndexes();
    const cloud = await cloudSection();
    const docsBlock = body ? `${DOCS_SECTION}${nl}${nl}${body}` : DOCS_SECTION;
    const sections = [SYSTEM_PROMPT, cloud.section, docsBlock].filter((section) => section !== null);
    return { prompt: sections.join(`${nl}${nl}`), tools_json: '[]', warnings: [...warnings, ...cloud.warnings] };
}
