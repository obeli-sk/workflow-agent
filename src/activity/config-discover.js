// obelisk-agent:config/config.discover:
//   func(execution-id: string, backend: string, effort: string, name: option<string>, api: string)
//     -> result<record {
//     max-steps: u32,
//     programs: list<record { name: string, ffqn: string, description: string }>,
//     apps: list<record { name: string, owner: string, repo: string, ref: string, description: string }>,
//     obelisk-version: string,
//     prompt-tail: string
//   }, string>
//
// prompt-tail is the whole system prompt after "# GitHub repos": user-input
// guidance, subagent delegation, deployment authoring, and the per-session
// "# This session" text - not operator config.

const DEFAULT_MAX_STEPS = 10;
const DEFAULT_APP_OWNER = "obeli-sk";
const DEFAULT_APP_REF = "main";

const USER_INPUT_SECTION =
    "# User input\n\n" +
    "When you need a user answer before you can continue the current task, run " +
    "`ask-user \"Your question\"`. It publishes the question " +
    "to the UI, blocks, and returns the answer so you can continue in the same turn. Use it only when " +
    "the answer is required to proceed; to end the turn, reply in Markdown without a command.";

const SUBAGENTS_SECTION =
    "# Subagents\n\n" +
    "Delegate self-contained work with `chat create [--name slug] PROMPT`.\n\n" +
    "- Pass `--watch` (or call `chat watch ID`) to block until the child stops progressing: turn-complete, step-limit, awaiting-answer, shell-only, or a terminal state.\n" +
    "- The reported JSON includes a `final` field with the child's finished reply, error, or pending question, so you rarely need a follow-up read.\n" +
    "- When you do, use `chat read ID --final` (just that outcome) rather than a full `chat read ID` (the whole transcript, far more tokens); reach for the full read only when you need the reasoning trail.\n" +
    "- Never poll a child with sleep loops.\n" +
    "- A child parked in step-limit resumes where it left off when you send it `chat send ID continue`; its budget resets for the new turn.";

// `obeliskVersion` is the target runtime release (OBELISK_VERSION, or "latest").
const packSystemPrompt = (obeliskVersion) =>
    "# Deployment authoring\n\n" +
    `The target Obelisk version is \`${obeliskVersion}\` (OBELISK_VERSION): write deployments and components for that release.\n\n` +
    "You are on a persistent virtual machine with a filesystem rooted at /workspace. Pull an app's " +
    "deployment into a working directory and edit deployment.toml and component sources with ordinary shell commands.\n\n" +
    "- Use `obelisk cloud app ... --app NAME` for an app's operations, as in the real CLI: `component list|source`, `execution ...`, `deployment active|list|show|pull|submit`.\n" +
    "- Edits are local until deployed: inside the app directory, `obelisk cloud app push` uploads deployment.toml, then applies its ID with the staged app.toml through the provisioner, and prints the webhook URL. `deployment submit` only stores a deployment and prints its ID. `obelisk cloud app apply` applies a draft with its staged deployment, else the currently active one, without uploading local deployment.toml changes. `obelisk cloud app stage -d ID` stages an existing deployment for `obelisk cloud app apply`.\n" +
    "- `push`, `apply`, `enable` and `disable` need a full-access token. When one fails with `needs full access`, run `obelisk cloud app stage -a app.toml -d deployment.toml` instead and tell the user to run `obelisk cloud app apply --app NAME` or apply the draft in the dashboard.\n" +
    "- Never ask the user for secret values, nor for env values they have not given you; no secret value passes through the shell (no `secrets set`, no `--secret`). When app.toml declares values you do not have, run `obelisk cloud app stage -a app.toml -d deployment.toml` instead of deploying: it creates a missing app, stages app.toml and the uploaded deployment in the `default` draft and never applies. Then tell the user which values are missing and to set them from their own CLI (`obelisk cloud app secrets set` / `env set`) or in the dashboard, then run `obelisk cloud app apply --app NAME`.\n" +
    "- Pull before editing an existing app: `obelisk cloud app pull -o /workspace/NAME --app NAME`. It writes app.toml and deployment.toml and loads source bytes only when read; the pull refuses to overwrite files unless `--force`. Leave `content_digest` and `component_files` out of deployment.toml: they are generated on submit.\n" +
    "- Add a component by writing its source plus an `[[activity_js]]`/`[[workflow_js]]` table (name, location, params, return_type); add a bundled JavaScript file by writing it and importing it from the component.\n" +
    "- Run `obelisk generate deployment` for a fully-commented starter deployment.toml, or `obelisk generate new` to list the starter app templates.\n" +
    "- Follow the rendered llms.txt authoring guidance in the system prompt and fetch relevant linked pages before writing components; never guess API signatures.\n" +
    "- Read-only reference repos for authoring are mounted at /workspace/github/<name> (see \"GitHub repos\" above).\n" +
    "\n" +
    "# Mounts and network access\n\n" +
    "Run `mount` to see every mounted repo and its network-backed mount point.\n\n" +
    "- `/workspace/github/*` are lazy: a directory lists and a file's bytes fetch over the network on first access.\n" +
    "- Each `/workspace/github/<name>` tree costs one request per directory listed - avoid `tree`, `find`, or a recursive grep across them, and use targeted `ls`/`cat` or read a known path directly instead. Each step may fetch at most 50 uncached files and 200 directories from them.\n" +
    "- The shell's HTTP access goes through an operator allowlist: `curl` (GET only) works only for explicitly granted hosts; anything else is a policy-denied result, not a bug.\n" +
    "- Each webhook names its server with `http_server`: `internal` for pages only you should reach (the platform handles sign-in), `external` for public sites and callbacks, which must do their own authentication and need `public_http_servers = [\"external\"]` in app.toml.\n" +
    "- Find an app's webhook URLs with `obelisk cloud app status --app NAME` and smoke-test its routes with `curl`. Verify executions through the app's API (`obelisk cloud app execution list --app NAME`, `execution logs ID`).\n";

// `debugUrl` is the debug server serving this agent's own UI, or empty.
const browserSection = (debugUrl) =>
    "# Browser control\n\n" +
    "The `browser` command is enabled for this session. Use it to inspect rendered pages and interact with web UIs, including testing apps you deploy. Run `browser --help` for step operations and locators.\n\n" +
    "Create a session, navigate, and read the page as Markdown:\n\n" +
    "```sh\n" +
    "session=$(browser session create --ttl 600)\n" +
    "browser steps \"$session\" <<'JSON'\n" +
    '{"steps":[{"op":"goto","url":"https://app.example.com"},{"op":"content","format":"markdown"}]}\n' +
    "JSON\n" +
    "browser session drop \"$session\"\n" +
    "```\n\n" +
    "- Use the actual page URL and reuse the session for related interactions in this agent run. Steps, status, and logs require the root execution that opened the session. `browser session list` and `browser session drop ID` work across runs for cleanup. Drop sessions when finished, since the integration allows only a few concurrent sessions. `browser session status ID` reports expiry; create a new session explicitly after expiry, restart, or memory exhaustion.\n" +
    "- Page, redirect, login, and asset hosts must be allowed by the browser integration's configured host policy. Failed batches exit nonzero with partial results, denied_hosts and denied_requests on stdout; inspect those results. `browser session log ID` lists every request the session made, allowed or denied, including between batches.\n" +
    "- After an ambiguous failure, inspect the current page before repeating an action. `browser steps ID --idempotency-key KEY` can retrieve a completed batch's cached result while its key remains among the session's last 16 keys; reuse a key only for the same batch.\n" +
    "- Use `sensitive:true` on secret fills to redact later results. The browser supports DOM interaction and HTML/Markdown content, but has no screenshots.\n" +
    (debugUrl
        ? `- \`browser session create --debug\` opens a debug session, which loads only this app's loopback debug server at ${debugUrl}/. It serves this agent's own UI (sessions, transcripts, the input form), so you can inspect how the UI renders. Its CDN assets (fonts, Markdown and diagram renderers) are denied there, so messages render as plain text. A debug session cannot load other sites.\n`
        : "");

// Optional browser guidance precedes the per-session identity.
const staticSections = (obeliskVersion, browserEnabled, debugUrl) =>
    [USER_INPUT_SECTION, SUBAGENTS_SECTION, packSystemPrompt(obeliskVersion), ...(browserEnabled ? [browserSection(debugUrl)] : [])].join("\n\n");

// The "# This session" paragraph: the session's own identity (exactly what
// `chat current` prints), its parent for context gathering, and when to rename
// itself.
function renderSelfSection(executionId, backend, effort, name, api) {
    const payload = JSON.stringify({
        execution_id: executionId,
        backend,
        effort,
        api: api ?? "",
        name: name ?? null,
        parent_id: parentOf(executionId),
    });
    let text =
        "# This session\n\n" +
        `You are running in the Obelisk app ${JSON.stringify(process.env["APP_NAME"])}.\n\n` +
        "`chat current` output for the session you are running in:\n" +
        `${payload}\n\n` +
        "Peers discover sessions by slug via `chat list`; read your own transcript " +
        `with \`chat read ${executionId}\`. If your starting prompt already makes the task clear, ` +
        "rename yourself first, before anything else (`chat rename <slug>`); " +
        "otherwise wait until the task settles into something nameable. Rename once " +
        "to a short kebab slug summarizing the task; do not rename repeatedly or " +
        "preemptively while it is still unclear.\n";
    const parent = parentOf(executionId);
    if (parent !== null) {
        text +=
            `\nYou were started as a child session by ${parent}. If your prompt ` +
            `leaves you short of context, run \`chat read ${parent}\` to see the transcript ` +
            "that created you.\n";
    }
    return text;
}

// The session that created an execution, derived from the derived-execution id
// shape (`<parent-id>.<join-set-ref>`); null for top-level executions.
function parentOf(executionId) {
    const dot = executionId.lastIndexOf(".");
    return dot === -1 ? null : executionId.slice(0, dot);
}

const EMAIL_FFQN = "obelisk-agent:programs/program.email";

// `programs` without the optional program unless enabled, then with it appended unless the
// registry already names it.
function optionalProgram(programs, enabled, program) {
    const kept = enabled ? programs : programs.filter((p) => p.name !== program.name && p.ffqn !== program.ffqn);
    return enabled && !programs.some((p) => p.name === program.name) ? [...kept, program] : kept;
}

export default async function discover(executionId, backend, effort, name, api) {
    const obeliskVersion = (process.env["OBELISK_VERSION"] ?? "").trim() || "latest";
    const browserFfqn = "obelisk-agent:programs/program.browser";
    const programs = parseRegistry("PROGRAMS_JSON", parseProgram);
    const browserEnabled = Boolean(process.env["BROWSER_URL"]?.trim());
    const emailEnabled = Boolean(process.env["EMAIL_URL"]?.trim());
    const withBrowser = optionalProgram(programs, browserEnabled, { name: "browser", ffqn: browserFfqn, description: "control headless browser sessions; run browser --help" });
    const availablePrograms = optionalProgram(withBrowser, emailEnabled, { name: "email", ffqn: EMAIL_FFQN, description: "email the app owner: email --subject SUBJECT [--html] [BODY]; BODY defaults to stdin" });
    return {
        max_steps: parseMaxSteps(process.env["MAX_STEPS"]),
        programs: availablePrograms,
        apps: parseRegistry("APPS_JSON", parseApp),
        obelisk_version: obeliskVersion,
        // Add a blank line between the final guidance section and session identity.
        prompt_tail: `${staticSections(obeliskVersion, browserEnabled, (process.env["DEBUG_BASE_URL"] ?? "").trim().replace(/\/$/, ""))}\n${renderSelfSection(executionId, backend, effort, name, api)}`,
    };
}

function parseMaxSteps(raw) {
    if (!raw || !raw.trim()) return DEFAULT_MAX_STEPS;
    const value = Number(raw);
    if (!Number.isInteger(value) || value < 1 || value > 0xffffffff) {
        throw "MAX_STEPS must be an integer between 1 and 4294967295";
    }
    return value;
}

function parseRegistry(envName, parseEntry) {
    const raw = process.env[envName];
    if (!raw || !raw.trim()) return [];
    let parsed;
    try {
        parsed = JSON.parse(raw);
    } catch (error) {
        throw `${envName} is not valid JSON: ${error}`;
    }
    if (!Array.isArray(parsed)) throw `${envName} must be a JSON array`;
    return parsed.map((entry, index) => parseEntry(entry, index, envName));
}

function parseProgram(entry, index, envName) {
    const name = entry?.name;
    const ffqn = entry?.ffqn;
    const description = entry?.description ?? "";
    if (typeof name !== "string" || !name) throw `${envName}[${index}] has no name`;
    if (typeof ffqn !== "string" || !ffqn) throw `${envName}[${index}] has no ffqn`;
    if (typeof description !== "string") throw `${envName}[${index}] description must be a string`;
    return { name, ffqn, description };
}

// An APPS_JSON entry: a lazily-mounted GitHub repo tree, browsed at
// /workspace/github/<name> through the single obelisk-agent:mounts/apps.request
// activity (activity/github-contents.js). `owner`/`ref` default to the
// obeli-sk org's `main` branch so a typical entry is just `{name, repo}`.
function parseApp(entry, index, envName) {
    const name = entry?.name;
    const repo = entry?.repo;
    const owner = entry?.owner ?? DEFAULT_APP_OWNER;
    const ref = entry?.ref ?? DEFAULT_APP_REF;
    const description = entry?.description ?? "";
    if (typeof name !== "string" || !name) throw `${envName}[${index}] has no name`;
    if (typeof repo !== "string" || !repo) throw `${envName}[${index}] has no repo`;
    if (typeof owner !== "string" || !owner) throw `${envName}[${index}] owner must be a string`;
    if (typeof ref !== "string" || !ref) throw `${envName}[${index}] ref must be a string`;
    if (typeof description !== "string") throw `${envName}[${index}] description must be a string`;
    return { name, owner, repo, ref, description };
}
