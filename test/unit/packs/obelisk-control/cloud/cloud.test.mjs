import { serverInfo } from "../../../shared/obelisk-api-fixtures.js";
import assert from "node:assert/strict";
import test from "node:test";

const { default: run, sinceNanos } = await import("../../../../../src/packs/obelisk-control/cloud/cli.js");
const { default: tenant } = await import("../../../../../src/packs/obelisk-control/cloud/tenant.js");
const { default: tenantRead } = await import("../../../../../src/packs/obelisk-control/cloud/tenant-read.js");
const { default: command } = await import("../../../../../src/packs/obelisk-control/cloud/command.js");
const { default: create } = await import("../../../../../src/packs/obelisk-control/cloud/create.js");
const { default: upload } = await import("../../../../../src/packs/obelisk-control/cloud/upload.js");
const { default: openDraft } = await import("../../../../../src/packs/obelisk-control/cloud/draft-open.js");
const { default: draftRequest } = await import("../../../../../src/packs/obelisk-control/cloud/draft-request.js");
const { default: read } = await import("../../../../../src/packs/obelisk-control/cloud/read.js");
const { appConfig, validateCloudAppName } = await import("../../../../../src/packs/obelisk-control/cloud/policy.js");

const POLICY = `app_name = "demo"
[secrets]
API_KEY = {}
EXTRA = { optional = true }
[public_env]
MODE = {}
SELF_API = { type = "internal", source = "api-url" }
BROWSER_UI = { type = "internal", source = "webui-url" }
`;
// POLICY without the required secret, which only the user sets.
const ENV_POLICY = POLICY.replace("API_KEY = {}\n", "");

test("app policy preserves internal environment sources and rejects optional", () => {
    assert.deepEqual(appConfig(POLICY).policy.public_env, [
        { name: "BROWSER_UI", type: "internal", source: "webui-url" },
        "MODE",
        { name: "SELF_API", type: "internal", source: "api-url" },
    ]);
    for (const optional of [true, false]) {
        assert.throws(() => appConfig(POLICY.replace('source = "api-url"', `source = "api-url", optional = ${optional}`)), /unknown field/);
    }
    assert.throws(() => appConfig(POLICY.replace('source = "api-url"', 'source = "unknown"')), /source must be/);
});

test("cloud memory takes its unit as the key", () => {
    assert.deepEqual(appConfig('app_name = "demo"\n[cloud]\nmemory.gib = 1\n').cloud, { memory: { gib: 1 } });
    for (const memory of ["memory_mb = 512", "memory = 512", "memory = { mb = 512 }", "memory = { mib = 512, gib = 1 }", "memory.mib = 0"]) {
        assert.throws(() => appConfig(`app_name = "demo"\n[cloud]\n${memory}\n`), /memory/, memory);
    }
});

test("app policy accepts url_prefix rules in the server's stored shape", () => {
    const hosts = `app_name = "demo"
[[outbound_http.allowed_host]]
url_prefix = "https://example.com/api/"
url_regex_suffix = "/v1/x$"
methods = ["GET"]
[[outbound_http.allowed_host]]
url_prefix = "https://example.org"
[[outbound_http.allowed_host]]
pattern = "https://*.example.net"
request_url_regex = "^GET https://a\\\\.example\\\\.net/"
`;
    assert.deepEqual(appConfig(hosts).policy.outbound_http, [
        { url_prefix: "https://example.com/api/", url_regex_suffix: "/v1/x$", methods: ["GET"], request_url_regex: null, secrets: [], replace_in: [] },
        { url_prefix: "https://example.org", methods: null, request_url_regex: null, secrets: [], replace_in: [] },
        { pattern: "https://*.example.net", methods: null, request_url_regex: "^GET https://a\\.example\\.net/", secrets: [], replace_in: [] },
    ]);
    assert.throws(() => appConfig(`app_name = "demo"\n[[outbound_http.allowed_host]]\nurl_prefix = "https://a.b"\npattern = "https://a.b"\n`), /cannot be combined/);
    assert.throws(() => appConfig(`app_name = "demo"\n[[outbound_http.allowed_host]]\npattern = "https://a.b"\nurl_regex_suffix = "/x"\n`), /requires url_prefix/);
});

const APP_API = "https://api--demo.obelisk.works";

// A fake provisioner: `routes` maps "METHOD /path" to a response body, or a function of the request.
function provisioner(routes) {
    // The provisioner API lives under `/api` behind app-proxy.
    process.env.OBELISK_CLOUD_API_URL = "https://cloud.test/api/";
    process.env.WORKFLOW_AGENT_CLOUD_TOKEN = "cloud-token";
    const requests = [];
    globalThis.fetch = async (url, init = {}) => {
        const { origin, search } = new URL(url);
        let { pathname } = new URL(url);
        if (origin === "https://cloud.test") {
            assert.ok(pathname.startsWith("/api/"), pathname);
            pathname = pathname.slice("/api".length);
        }
        const request = { url, origin, path: pathname + search, method: init.method ?? "GET", headers: init.headers ?? {}, body: init.body };
        requests.push(request);
        const key = `${request.method} ${origin === "https://cloud.test" ? "" : origin}${pathname}`;
        const route = routes[key];
        if (route === undefined) return new Response(JSON.stringify({ error: `no route ${key}` }), { status: 404 });
        const value = typeof route === "function" ? route(request) : route;
        if (value instanceof Response) return value;
        return new Response(JSON.stringify(value), { status: 200 });
    };
    return requests;
}

function appRow(overrides = {}) {
    const config = appConfig(POLICY);
    return {
        app_name: "demo",
        status: "running",
        revision: 1,
        applied_revision: 1,
        hostname: "demo.obelisk.works",
        endpoints: { api: `${APP_API}/`, webui: "https://webui--demo.obelisk.works", internal: "https://internal--demo.obelisk.works" },
        policy: config.policy,
        cloud: config.cloud,
        ...overrides,
    };
}

// A draft view as the provisioner returns it: by default `default`, revision 2 over applied revision 1, app.toml changed.
function draftView(overrides = {}) {
    const config = appConfig(POLICY);
    const empty = { added: [], removed: [], changed: [] };
    return {
        key: "default", draft_id: 1, parent_revision: 1, revision: 2, applied_revision: 1, stale: false,
        app_toml: POLICY, policy: config.policy, cloud: config.cloud,
        env: { MODE: "prod" }, secrets: ["API_KEY"],
        summary: { changed: true, app_toml: true, policy: false, cloud: false, env: empty, secrets: empty },
        values: { missing_env: [], missing_secrets: [], unused_env: [], unused_secrets: [] },
        ...overrides,
    };
}

const COMMAND = "E_01M7A0M1P2P2F1VNCPZ9S26DFJ";
const calls = (requests) => requests.map((request) => `${request.method} ${request.path}`);

test("command sends one request with the shell's Idempotency-Key; only failures are errors", async () => {
    const requests = provisioner({
        "POST /v1/apps/demo/apply": () => new Response(JSON.stringify({ error: "draft is stale" }), { status: 409 }),
        "DELETE /v1/apps/demo": appRow(),
        "POST /v1/apps/demo/enable": () => new Response("upstream down", { status: 502 }),
    });
    const id = "E_01M7A0M1P2P2F1VNCPZ9S26DFJ";
    assert.deepEqual(await command("demo", "POST", ["apply"], '{"force":false}', id), { status: 409, body: '{"error":"draft is stale"}' });
    assert.equal(requests[0].headers["idempotency-key"], id);
    assert.equal(requests[0].headers["content-type"], "application/json");
    assert.equal(requests[0].body, '{"force":false}');
    assert.equal((await command("demo", "DELETE", [], null, id)).status, 200);
    assert.equal(requests[1].headers["content-type"], undefined);
    await assert.rejects(command("demo", "POST", ["enable"], null, id), /Cloud API returned 502: upstream down/);
    await assert.rejects(command("demo", "PUT", ["env"], null, id), /unsupported command method PUT/);
    await assert.rejects(command("Demo!", "POST", ["enable"], null, id));
});

test("draft opening is one PUT that recovers a lost response and rejects another parent", async () => {
    let saved = null;
    const requests = provisioner({
        "PUT /v1/apps/demo/drafts/push-x": (request) => {
            const body = JSON.parse(request.body);
            assert.deepEqual(Object.keys(body), ["parent_revision"]);
            if (saved === null) {
                saved = draftView({ key: "push-x", draft_id: 42, parent_revision: body.parent_revision });
                throw new Error("open response lost");
            }
            if (saved.parent_revision !== body.parent_revision) return new Response('{"error":"Draft was opened on a different revision"}', { status: 412 });
            return saved;
        },
    });
    await assert.rejects(openDraft("demo", "push-x", 7), /Cloud request failed/);
    assert.equal(JSON.parse((await openDraft("demo", "push-x", 7)).body).draft_id, 42);
    assert.equal((await openDraft("demo", "push-x", 8)).status, 412);
    assert.ok(requests.every((request) => request.method === "PUT"));
});

test("env edits open a missing draft on the applied revision", async () => {
    const requests = provisioner({
        "GET /v1/apps/demo": appRow({ applied_revision: 4 }),
        "PUT /v1/apps/demo/drafts/default": (request) => {
            assert.deepEqual(JSON.parse(request.body), { parent_revision: 4 });
            return draftView({ draft_id: 9 });
        },
        "PUT /v1/apps/demo/drafts/default/env/MODE": { ...draftView({ draft_id: 9, revision: 5 }), changed: true },
    });
    const result = await run(["app", "env", "set", "MODE", "prod"], "", POLICY);
    assert.equal(result.exit_code, 0, result.stderr);
    assert.deepEqual(requests.map((request) => `${request.method} ${request.path}`), [
        "GET /v1/apps/demo/drafts/default",
        "GET /v1/apps/demo",
        "PUT /v1/apps/demo/drafts/default",
        "PUT /v1/apps/demo/drafts/default/env/MODE",
    ]);
    assert.equal(requests[3].headers["if-match"], '"draft-9"');
});

test("draft edit retries preserve If-Match and cannot modify a replacement", async () => {
    let identity = 42;
    let value = "initial";
    let lost = false;
    const requests = provisioner({ "PUT /v1/apps/demo/drafts/default/env/MODE": (request) => {
        if (request.headers["if-match"] !== `"draft-${identity}"`) return new Response("replaced", { status: 412 });
        value = JSON.parse(request.body).value;
        if (!lost) {
            lost = true;
            throw new Error("edit response lost");
        }
        return draftView({ draft_id: identity, env: { MODE: value } });
    } });
    const args = ["demo", "default", 42, "PUT", ["env", "MODE"], "application/json", '{"value":"prod"}'];
    await assert.rejects(draftRequest(...args), /Cloud request failed/);
    assert.equal((await draftRequest(...args)).status, 200);
    identity = 43;
    value = "replacement";
    assert.equal((await draftRequest(...args)).status, 412);
    assert.equal(value, "replacement");
    assert.ok(requests.every((request) => request.headers["if-match"] === '"draft-42"'));
    assert.ok(requests.every((request) => !request.path.includes("create_or_reuse")));
});

test("read returns provisioner responses, including 404", async () => {
    const requests = provisioner({ "GET /v1/commands/E_1": appRow() });
    assert.equal((await read(["v1", "commands", "E_1"])).status, 200);
    assert.equal((await read(["v1", "apps", "demo", "drafts", "ci"])).status, 404);
    assert.equal(requests[0].headers["idempotency-key"], undefined);
    await assert.rejects(read(["internal", "x"]), /invalid provisioner path/);
});

test("creation retries a lost response with the same body and command ID", async () => {
    let accepted = false;
    let creations = 0;
    const requests = provisioner({ "POST /v1/apps": () => {
        if (!accepted) {
            accepted = true;
            creations++;
            throw new Error("connection lost after acceptance");
        }
        return appRow();
    } });
    const body = JSON.stringify({ app_toml: ENV_POLICY, env: { MODE: "prod" }, secrets: {} });
    await assert.rejects(create(body, COMMAND), /Cloud request failed/);
    const recovered = await create(body, COMMAND);
    assert.equal(recovered.status, 200);
    assert.equal(JSON.parse(recovered.body).app_name, "demo");
    assert.equal(creations, 1);
    assert.equal(requests.length, 2);
    assert.deepEqual(requests.map((request) => [request.body, request.headers["idempotency-key"]]), [[body, COMMAND], [body, COMMAND]]);

    provisioner({ "POST /v1/apps": () => new Response('{"error":"busy"}', { status: 409 }) });
    assert.equal((await create(body, COMMAND)).status, 409);
    provisioner({ "POST /v1/apps": () => new Response("unavailable", { status: 503 }) });
    await assert.rejects(create(body, COMMAND), /503/);
});

test("cloud.run no longer creates apps", async () => {
    const requests = provisioner({});
    const result = await run(["app", "new", "--app", "demo"], "", ENV_POLICY, []);
    assert.equal(result.exit_code, 2);
    assert.equal(requests.length, 0);
});

test("app status, unstage, env and secrets work on drafts", async () => {
    const stale = draftView({ key: "old", stale: true });
    const requests = provisioner({
        "GET /v1/apps/demo/status": { app: appRow({ revision: 3, applied_revision: 2 }), api_ready: true },
        "GET /v1/apps/demo": appRow({ revision: 3, applied_revision: 2 }),
        "GET /v1/apps/demo/drafts/default": draftView(),
        "GET /v1/apps/demo/drafts/ci": draftView({key:"ci"}),
        "GET /v1/apps/demo/drafts": { drafts: [draftView({ values: { missing_secrets: ["API_KEY"], unused_env: ["OLD"] } }), stale], applied_revision: 2 },
        "POST /v1/apps/demo/config/compare": { changes: ["/cloud/memory_mb"], revision: 3 },
        "PUT /v1/apps/demo/drafts/default/config": { ...draftView({ revision: 3 }), changed: false },
        "PUT /v1/apps/demo/drafts/ci/env/MODE": { ...draftView({ key: "ci", revision: 6 }), changed: true },
        "DELETE /v1/apps/demo/drafts/default/secrets/API_KEY": { ...draftView({ revision: 7 }), changed: true },
        "DELETE /v1/apps/demo/drafts/ci": { discarded: true },
    });
    const status = await run(["app", "status"], "", POLICY);
    assert.equal(status.exit_code, 0, status.stderr);
    assert.match(status.stderr, /Configuration: applied revision 2\nDraft `default`: revision 2: app\.toml\. Run `obelisk cloud app apply --app demo` to apply it\.\nMissing values: secret API_KEY\nNot declared in app\.toml: env OLD\nDraft `old`: opened on revision 1, superseded\n/);
    const env = await run(["app", "env", "set", "MODE", "prod", "--draft", "ci"], "", POLICY);
    assert.equal(env.stderr, "Environment staged. Staged revision 6; run `obelisk cloud app apply --draft ci` to apply changes.\n");
    // Secret values come from the user, never through the agent.
    const before = requests.length;
    const set = await run(["app", "secrets", "set", "API_KEY"], "", POLICY);
    assert.equal(set.exit_code, 1);
    assert.match(set.stderr, /^Error: `secrets set` is not available here, secret values come only from the user: ask the user to set them with their own `obelisk cloud app secrets set` or in the dashboard/);
    assert.equal(requests.length, before);
    const secret = await run(["app", "secrets", "unset", "API_KEY"], "", POLICY);
    assert.equal(secret.exit_code, 0, secret.stderr);
    assert.ok(requests.filter((request) => ["PUT", "DELETE"].includes(request.method)).every((request) => request.headers["if-match"] === '"draft-1"'));
    assert.equal((await run(["app", "unstage", "--draft", "ci"], "", POLICY)).exit_code, 0);

});

test("app status shows an idle-suspended app as resuming on request", async () => {
    const status = async (machine_state, api_ready) => {
        provisioner({ "GET /v1/apps/demo/status": { app: appRow(), machine_state, api_ready }, "GET /v1/apps/demo/drafts": { drafts: [] } });
        const result = await run(["app", "status"], "", POLICY);
        assert.equal(result.exit_code, 0, result.stderr);
        return result.stderr;
    };
    const suspended = await status("suspended", null);
    assert.match(suspended, /^demo: running \(suspended\)\n/);
    assert.match(suspended, /\nAPI: \S+ \(resumes on request\)\n/);
    assert.doesNotMatch(suspended, /reconcile/);
    const stopped = await status("stopped", false);
    assert.match(stopped, /^demo: running\n/);
    assert.match(stopped, /VM is stopped although the app is running\./);
    assert.match(stopped, /\nAPI: \S+ \(unavailable\)\n/);
});

test("app status shows health and a failing wake-up", async () => {
    provisioner({ "GET /v1/apps/demo/status": {
        app: appRow({ reconciliation: { attempts: 2, next_attempt_at: "2025-11-03T14:28:40.000Z" } }),
        machine_state: "started", api_ready: false,
        health: { status: "critical", critical_since: "2025-11-03T14:26:40.000Z" },
        wake_failure: { wake_at: "2025-11-03T14:26:40.000Z", attempts: 3, retry_after: "2025-11-03T15:27:40+01:00", error: "host unavailable" },
    }, "GET /v1/apps/demo/drafts": { drafts: [] } });
    const result = await run(["app", "status"], "", POLICY);
    assert.equal(result.exit_code, 0, result.stderr);
    assert.match(result.stderr, /\nAPI: \S+ \(unavailable\)\nWeb UI: https:\/\/webui--demo\.obelisk\.works\nInternal webhooks: https:\/\/internal--demo\.obelisk\.works\n/);
    assert.doesNotMatch(result.stderr, /External webhooks|URL:/);
    assert.match(result.stderr, /\nReconciling: attempt 2, next at 2025-11-03 14:28:40 UTC\n/);
    assert.match(result.stderr, /\nHealth: critical since 2025-11-03 14:26:40 UTC\n/);
    assert.match(result.stderr, /\nWake-up failing: 3 attempts since 2025-11-03 14:26:40 UTC, next retry at 2025-11-03 14:27:40 UTC\nWake-up error: host unavailable\n/);
    provisioner({ "GET /v1/apps/demo/status": { app: appRow(), machine_state: "suspended", api_ready: null, health: null, wake_failure: null }, "GET /v1/apps/demo/drafts": { drafts: [] } });
    const idle = await run(["app", "status"], "", POLICY);
    assert.doesNotMatch(idle.stderr, /Health|Wake-up/);
});

test("app events lists recent events newest first", async () => {
    const requests = provisioner({ "GET /v1/apps/demo/events": { events: [
        { event_id: 2, created_at: "2025-11-03T14:27:40.000Z", level: "info", code: "machine.health.recovered", message: "Health check recovered after 60 s", details: null },
        { event_id: 1, created_at: "2025-11-03T14:26:40.000Z", level: "warn", code: "machine.health.critical", message: "Health check is critical", details: {} },
    ] } });
    const result = await run(["app", "events", "--limit", "7"], "", POLICY);
    assert.equal(result.exit_code, 0, result.stderr);
    assert.equal(result.stderr,
        "2025-11-03 14:27:40 UTC  info   Health check recovered after 60 s  (machine.health.recovered)\n"
        + "2025-11-03 14:26:40 UTC  warn   Health check is critical  (machine.health.critical)\n");
    assert.equal(requests[0].path, "/v1/apps/demo/events?limit=7");
    await run(["app", "events"], "", POLICY);
    assert.equal(requests[1].path, "/v1/apps/demo/events?limit=5");
    assert.equal((await run(["app", "events", "-n", "51"], "", POLICY)).exit_code, 2);
    provisioner({ "GET /v1/apps/demo/events": { events: [] } });
    assert.equal((await run(["app", "events"], "", POLICY)).stderr, "No events.\n");
});

test("cloud status shows the account's plan, hold, apps and allowances", async () => {
    const requests = provisioner({ "GET /v1/account": {
        plan: { name: "Hobby", price_usd: 15 }, apps_allowed: 4,
        hold: { reason: "budget.storage_class_a", message: "Writes and lists used up.", created_at: "2025-11-03T14:26:40.000Z" },
        from: "2025-11-01T00:00:00.000Z", to: "2025-12-01T00:00:00.000Z",
        budgets: [
            { kind: "storage_class_a", allowance: 400000, used: 400100, state: "exhausted" },
            { kind: "llm", allowance: 4.5, used: 1.2, state: "ok" },
            { kind: "stored_bytes", allowance: 5368709120, used: 104857600, state: "ok" },
        ],
        apps: [{ app_name: "demo", status: "stopped", enabled: true }, { app_name: "old", status: "stopped", enabled: false }],
        events: [{ event_id: 1, created_at: "2025-11-03T14:26:40.000Z", level: "info", code: "account.hold.applied", message: "Apps stopped" }],
    } });
    const result = await run(["status"], "", POLICY);
    assert.equal(result.exit_code, 0, result.stderr);
    assert.equal(result.stderr, "Hobby plan\n"
        + "Apps stopped: Writes and lists used up.\n"
        + "\nApps (2 of 4):\n  demo: stopped\n  old: disabled\n"
        + "\nAllowances this month:\n"
        + "  Writes and lists 400100 of 400000 (100%, exhausted)\n"
        + "  LLM              $1.20 of $4.50 (27%)\n"
        + "  Stored data      100.0 MiB of 5.00 GiB (2%)\n"
        + "\nRecent events:\n"
        + "  2025-11-03 14:26:40 UTC  info   Apps stopped\n");
    assert.equal(requests[0].path, "/v1/account");
    assert.equal((await run(["status", "extra"], "", POLICY)).exit_code, 2);
});

test("cloud events lists account events", async () => {
    const requests = provisioner({ "GET /v1/account/events": { events: [
        { event_id: 1, created_at: "2025-11-03T14:26:40.000Z", level: "warn", code: "account.budget.nearing", message: "80% of reads used" },
    ], next: null } });
    const result = await run(["events", "-n", "3"], "", POLICY);
    assert.equal(result.exit_code, 0, result.stderr);
    assert.equal(result.stderr, "2025-11-03 14:26:40 UTC  warn   80% of reads used  (account.budget.nearing)\n");
    assert.equal(requests[0].path, "/v1/account/events?limit=3");
    assert.equal((await run(["events", "-n", "0"], "", POLICY)).exit_code, 2);
});

test("app logs prints the newest lines or pages forward from --since", async () => {
    const logs = { logs: [
        { timestamp: "2026-11-22T15:28:01.468044322Z", level: "info", message: "Machine started in 778ms", machine_id: "84ed09eb490928", region: "ams", source: "runner" },
        { timestamp: "2026-11-22T15:28:01.548908094Z", level: "info", message: "Server started", machine_id: "84ed09eb490928", region: "ams", source: "app" },
    ], next: "1795361281548908094" };
    const lines = "2026-11-22T15:28:01.468044322Z  info   84ed09eb490928  runner  Machine started in 778ms\n"
        + "2026-11-22T15:28:01.548908094Z  info   84ed09eb490928  app     Server started\n";
    const requests = provisioner({ "GET /v1/apps/demo/logs": logs });
    const newest = await run(["app", "logs"], "", POLICY);
    assert.equal(newest.exit_code, 0, newest.stderr);
    assert.equal(newest.stderr, lines);
    assert.equal(requests[0].path, "/v1/apps/demo/logs?limit=100");
    const forward = await run(["app", "logs", "-n", "2", "--since", "2026-11-22T15:28:00.5Z"], "", POLICY);
    assert.equal(forward.stderr, `${lines}More lines may follow; continue with \`--since 2026-11-22T15:28:01.548908094Z\`.\n`);
    assert.equal(requests[1].path, "/v1/apps/demo/logs?limit=2&after=1795361280500000000");
    assert.equal((await run(["app", "logs", "-n", "501"], "", POLICY)).exit_code, 2);
    assert.equal((await run(["app", "logs", "--since", "yesterday"], "", POLICY)).exit_code, 2);
    provisioner({ "GET /v1/apps/demo/logs": { logs: [], next: null } });
    assert.equal((await run(["app", "logs"], "", POLICY)).stderr, "No logs.\n");
});

test("--since takes a time or a duration ago", () => {
    assert.equal(sinceNanos("2026-11-22T16:28:01.548908094+01:00", 0), 1795361281548908094n);
    assert.equal(sinceNanos("1h30m", 6_000_000), 600_000_000_000n);
    assert.equal(sinceNanos("30m", 1_800_000), 0n);
});

test("app commands never use another app's config", async () => {
    const requests = provisioner({ "GET /v1/apps/demo/status": { app: appRow(), api_ready: true }, "GET /v1/apps/demo/drafts": { drafts: [] } });
    const other = POLICY.replace('app_name = "demo"', 'app_name = "other"');
    for (const command of ["status"]) {
        const result = await run(["app", command, "--app", "demo", "-a", "app.toml"], "", other);
        assert.equal(result.exit_code, 1, command);
        assert.match(result.stderr, /app\.toml is for app `other`, but the selected app is `demo`/, command);
    }
    assert.equal(requests.length, 0);
    const status = await run(["app", "status", "--app", "demo"], "", other);
    assert.equal(status.exit_code, 0, status.stderr);
    assert.doesNotMatch(status.stderr, /app\.toml/);
});

test("uploads preserve the digest or deployment ID and body after a lost response", async () => {
    const file = `/v1/files/sha256:${"a".repeat(64)}`;
    const deployment = `/v1/deployments/Dep_01M7A0M1P2P2F1VNCPZ9S26DFJ`;
    const accepted = new Map();
    const respond = (request) => {
        if (!accepted.has(request.path)) {
            accepted.set(request.path, request.body);
            throw new Error("response lost after storage");
        }
        assert.equal(request.body, accepted.get(request.path));
        return new Response(null, { status: 204 });
    };
    const requests = provisioner({
        [`PUT ${APP_API}${file}`]: respond,
        [`PUT ${APP_API}${deployment}`]: respond,
    });
    for (const [path, contentType, body] of [[file, "application/octet-stream", "source bytes"], [deployment, "application/json", '{"deployment_toml":""}']]) {
        await assert.rejects(upload("demo", path, contentType, body), /error sending request/);
        assert.equal((await upload("demo", path, contentType, body)).status, 204);
    }
    assert.equal(accepted.size, 2);
    assert.equal(requests.length, 4);
    await assert.rejects(upload("demo", `${deployment}/switch`, null, "{}"), /unsupported upload path/);
    assert.equal(requests.length, 4);

    provisioner({ [`PUT ${APP_API}${deployment}`]: () => new Response('{"missing_files":[]}', { status: 409 }) });
    assert.equal((await upload("demo", deployment, "application/json", "{}")).status, 409);
    provisioner({ [`PUT ${APP_API}${file}`]: () => new Response("busy", { status: 503 }) });
    await assert.rejects(upload("demo", file, null, "source"), /503/);
});

test("tenant sends a request to the app API with the cloud token and returns any status", async () => {
    const requests = provisioner({
        [`PUT ${APP_API}/v1/deployments/Dep_1`]: () => new Response(JSON.stringify({ missing_files: [] }), { status: 409 }),
    });
    const response = await tenant("demo", "PUT", "/v1/deployments/Dep_1", "application/json", "{}");
    assert.deepEqual(response, { status: 409, body: '{"missing_files":[]}' });
    assert.equal(requests[0].url, `${APP_API}/v1/deployments/Dep_1`);
    assert.deepEqual(requests[0].headers, { accept: "application/json", authorization: "Bearer cloud-token", "content-type": "application/json" });
    assert.equal(requests[0].body, "{}");
    await assert.rejects(tenant("demo", "GET", "/v1/info", null, null), /use cloud.tenant-read/);
    await assert.rejects(tenant("demo", "PUT", "v1/x", null, null), /invalid app API path/);
});

test("run rejects credential flags and leaves lifecycle commands to the shell", async () => {
    provisioner({});
    assert.equal((await run(["app", "disable", "--app", "demo"], "", null)).exit_code, 2);

    const flagged = await run(["app", "list", "--api-token", "x"], "", null);
    assert.equal(flagged.exit_code, 1);
    assert.match(flagged.stderr, /WORKFLOW_AGENT_CLOUD_TOKEN/);
});

test("the descriptor lists the cloud's apps, or leaves the cloud out without a token", async () => {
    const { default: describe } = await import("../../../../../src/packs/obelisk-control/descriptor.js");
    const savedDocs = process.env.DOCS_URLS_JSON;
    process.env.DOCS_URLS_JSON = "[]";
    try {
        provisioner({ "GET /v1/apps": { apps: [{ app_name: "demo", status: "running" }] } });
        const hosted = await describe();
        assert.match(hosted.prompt, /- demo: running/);
        assert.deepEqual(hosted.warnings, []);
        delete process.env.WORKFLOW_AGENT_CLOUD_TOKEN;
        const none = await describe();
        assert.ok(!none.prompt.includes("- demo: running"));
        assert.match(none.warnings[0], /No cloud is configured/);
    } finally {
        if (savedDocs === undefined) delete process.env.DOCS_URLS_JSON;
        else process.env.DOCS_URLS_JSON = savedDocs;
    }
});

test("get and endpoint are not app subcommands", async () => {
    provisioner({});
    for (const action of ["get", "endpoint"]) {
        const result = await run(["app", action, "--app", "demo"], "", null);
        assert.equal(result.exit_code, 2, result.stderr);
    }
});

test("an invalid app_name in the config points at generate app-name", () => {
    assert.throws(() => appConfig('app_name = "Bad Name"\n', "x/app.toml"), (error) => error.includes("obelisk generate app-name --update-app-config x/app.toml"));
});

test("cloud auth status reports the configured token's state", async () => {
    const fetched = globalThis.fetch;
    try {
        globalThis.fetch = async () => new Response("[]", { status: 200 });
        const active = await run(["auth", "status", "--json"], "", null, null);
        const [account] = JSON.parse(active.stdout).accounts;
        assert.deepEqual([account.default, account.token_state], [true, "active"]);
        globalThis.fetch = async () => new Response("{}", { status: 401 });
        const rejected = await run(["auth", "status"], "", null, null);
        assert.match(rejected.stderr, /token state: rejected/);
        const login = await run(["auth", "login"], "", null, null);
        assert.equal(login.exit_code, 1);
        assert.match(login.stderr, /not available in the sandbox/);
    } finally {
        globalThis.fetch = fetched;
    }
});

test("tenant-read GETs a path on the app API", async () => {
    provisioner({ [`GET ${APP_API}/v1/info`]: serverInfo({ deployment_id: "Dep_1" }) });
    assert.deepEqual(await tenantRead("demo", "/v1/info"), { status: 200, body: JSON.stringify(serverInfo({ deployment_id: "Dep_1" })) });
    assert.equal((await tenantRead("demo", "/v1/missing")).status, 404);
});

test("app status compares app.toml with its integration files as JSON", async () => {
    const requests = provisioner({
        "GET /v1/apps/demo/status": { app: appRow({ revision: 3, applied_revision: 3 }), api_ready: true },
        "GET /v1/apps/demo/drafts": { drafts: [], applied_revision: 3 },
        "POST /v1/apps/demo/config/compare": { changes: [], revision: 3 },
    });
    const files = [["db/V1__init.sql", "CREATE TABLE t(id);"]];
    assert.equal((await run(["app", "status"], "", POLICY, files)).exit_code, 0);
    const compare = requests.find((request) => request.path === "/v1/apps/demo/config/compare");
    assert.equal(compare.headers["content-type"], "application/json");
    assert.deepEqual(JSON.parse(compare.body), { app_toml: POLICY, files: Object.fromEntries(files) });
    await run(["app", "status"], "", POLICY, []);
    const plain = requests.filter((request) => request.path === "/v1/apps/demo/config/compare").at(-1);
    assert.equal(plain.headers["content-type"], "application/toml");
    assert.equal(plain.body, POLICY);
});

test("cloud app names allow 4-40 characters, as Obelisk 0.43.0-rc.26", () => {
    validateCloudAppName("demo-agent-with-the-longest-allowed-name");
    assert.throws(() => validateCloudAppName("demo-agent-with-the-longest-allowed-names"), /4-40/);
    assert.throws(() => validateCloudAppName("abc"), /4-40/);
    assert.throws(() => validateCloudAppName("my--app"), /single interior hyphens/);
});

test("rate-limited cloud requests are repeated after Retry-After", async () => {
    provisioner({});
    const fetched = globalThis.fetch;
    try {
        let calls = 0;
        const throttle = (waits, then) => async () => {
            calls += 1;
            const wait = waits.shift();
            if (wait === undefined) return then();
            return new Response('{"error":"Too many API requests; retry later"}', { status: 429, headers: { "retry-after": wait } });
        };
        globalThis.fetch = throttle(["0", "0"], () => new Response('{"draft_id":"d1"}', { status: 200 }));
        assert.deepEqual(await openDraft("demo", "default", 1), { status: 200, body: '{"draft_id":"d1"}' });
        assert.equal(calls, 3);
        // A wait past the activity's limit returns the 429 to the shell at once.
        calls = 0;
        globalThis.fetch = throttle(["60"], () => assert.fail("not repeated"));
        assert.equal((await openDraft("demo", "default", 1)).status, 429);
        assert.equal(calls, 1);
        // `cloudRequest` reports it as an error.
        calls = 0;
        globalThis.fetch = throttle(["0", "60"], () => assert.fail("not repeated"));
        const listed = await run(["app", "list"], "", null, null);
        assert.equal(listed.exit_code, 1);
        assert.match(listed.stderr, /Too many API requests; retry later \(HTTP 429\)/);
        assert.equal(calls, 2);
    } finally {
        globalThis.fetch = fetched;
    }
});
