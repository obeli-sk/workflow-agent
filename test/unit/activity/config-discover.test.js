import { test } from "node:test";
import assert from "node:assert/strict";
import discover from "../../../src/activity/config-discover.js";

// Isolate each test from whatever the real environment (or a prior test)
// left behind; config-discover.js reads these lazily on every call.
const ENV_KEYS = ["MAX_STEPS", "PROGRAMS_JSON", "APPS_JSON", "OBELISK_VERSION", "APP_NAME", "BROWSER_URL", "EMAIL_URL", "DEBUG_BASE_URL"];

function withEnv(overrides, fn) {
    const saved = Object.fromEntries(ENV_KEYS.map((k) => [k, process.env[k]]));
    for (const key of ENV_KEYS) delete process.env[key];
    Object.assign(process.env, overrides);
    try {
        return fn();
    } finally {
        for (const key of ENV_KEYS) {
            if (saved[key] === undefined) delete process.env[key];
            else process.env[key] = saved[key];
        }
    }
}

test("discover defaults MAX_STEPS and the built-in registries when unset", async () => {
    const config = await withEnv({}, () => discover("E_01XYZ", "", "", null));
    assert.equal(config.max_steps, 10);
    assert.deepEqual(config.programs, []);
    assert.deepEqual(config.apps, []);
});

test("discover parses PROGRAMS_JSON/APPS_JSON", async () => {
    const config = await withEnv(
        {
            PROGRAMS_JSON: JSON.stringify([{ name: "curl", ffqn: "ns:programs/program.curl", description: "fetch" }]),
            APPS_JSON: JSON.stringify([{ name: "demo-agent" }, { name: "demo-tutorial", description: "JS: tutorial" }]),
        },
        () => discover("E_01XYZ", "", "", null),
    );
    assert.deepEqual(config.programs, [{ name: "curl", ffqn: "ns:programs/program.curl", description: "fetch" }]);
    assert.deepEqual(config.apps, [
        { name: "demo-agent", description: "" },
        { name: "demo-tutorial", description: "JS: tutorial" },
    ]);
});

test("browser registration follows BROWSER_URL, including registry overrides", async () => {
    const browser = { name: "browser", ffqn: "obelisk-agent:programs/program.browser", description: "browser" };
    const alias = { ...browser, name: "browser-alias" };
    const curl = { name: "curl", ffqn: "ns:programs/program.curl", description: "fetch" };
    const disabled = await withEnv({ PROGRAMS_JSON: JSON.stringify([curl, browser, alias]) }, () => discover("E_1", "", "", null));
    assert.deepEqual(disabled.programs, [curl]);
    assert.ok(!disabled.prompt_tail.includes("# Browser control"));
    const enabled = await withEnv({ BROWSER_URL: "http://127.0.0.1:9195", PROGRAMS_JSON: JSON.stringify([curl]) }, () => discover("E_1", "", "", null));
    assert.deepEqual(enabled.programs.map((program) => program.name), ["curl", "browser"]);
    assert.ok(enabled.prompt_tail.includes("# Browser control"));
    assert.ok(enabled.prompt_tail.indexOf("# Browser control") < enabled.prompt_tail.indexOf("# This session"));
    const explicit = await withEnv({ BROWSER_URL: "http://127.0.0.1:9195", PROGRAMS_JSON: JSON.stringify([browser]) }, () => discover("E_1", "", "", null));
    assert.deepEqual(explicit.programs, [browser]);
    assert.ok(explicit.prompt_tail.includes("# Browser control"));
    assert.ok(!explicit.prompt_tail.includes("--debug"));
    const debug = await withEnv({ BROWSER_URL: "http://127.0.0.1:9195", DEBUG_BASE_URL: "http://127.0.0.1:9092/" }, () => discover("E_1", "", "", null));
    assert.ok(debug.prompt_tail.includes("debug server at http://127.0.0.1:9092/."));
});

test("email registration follows EMAIL_URL", async () => {
    const curl = { name: "curl", ffqn: "ns:programs/program.curl", description: "fetch" };
    const email = { name: "email", ffqn: "obelisk-agent:programs/program.email", description: "mail" };
    const disabled = await withEnv({ PROGRAMS_JSON: JSON.stringify([curl, email]) }, () => discover("E_1", "", "", null));
    assert.deepEqual(disabled.programs, [curl]);
    const enabled = await withEnv({ EMAIL_URL: "http://127.0.0.1:9191", PROGRAMS_JSON: JSON.stringify([curl]) }, () => discover("E_1", "", "", null));
    assert.deepEqual(enabled.programs.map((program) => program.name), ["curl", "email"]);
    const explicit = await withEnv({ EMAIL_URL: "http://127.0.0.1:9191", PROGRAMS_JSON: JSON.stringify([email]) }, () => discover("E_1", "", "", null));
    assert.deepEqual(explicit.programs, [email]);
});

test("discover's prompt_tail renders the static sections then This session, with identity and parent", async () => {
    const config = await withEnv({ APP_NAME: "my-workflow" }, () => discover("E_01ABC.n:research_1", "claude", "low", "research"));
    const tail = config.prompt_tail;

    // Static sections come first, in order, followed by the per-session one.
    const userInputAt = tail.indexOf("# User input");
    const subagentsAt = tail.indexOf("# Subagents");
    const deployAt = tail.indexOf("# Deployment authoring");
    const mountsAt = tail.indexOf("# Mounts and network access");
    const sessionAt = tail.indexOf("# This session");
    assert.ok(
        userInputAt !== -1 && userInputAt < subagentsAt && subagentsAt < deployAt &&
        deployAt < mountsAt && mountsAt < sessionAt,
        tail,
    );

    assert.ok(tail.includes('"execution_id":"E_01ABC.n:research_1"'));
    assert.ok(tail.includes('You are running in the Obelisk app "my-workflow".'));
    assert.ok(tail.includes('"backend":"claude"'));
    assert.ok(tail.includes('"effort":"low"'));
    assert.ok(tail.includes('"name":"research"'));
    assert.ok(tail.includes('"parent_id":"E_01ABC"'));
    assert.ok(tail.includes("chat read E_01ABC.n:research_1"));
    assert.ok(tail.includes("chat read E_01ABC"));
});

test("discover reports OBELISK_VERSION in the prompt tail", async () => {
    const config = await withEnv({ OBELISK_VERSION: " v0.43.0 " }, () => discover("E_01XYZ", "", "", null));
    assert.equal(config.obelisk_version, "v0.43.0");
    assert.ok(config.prompt_tail.includes("The target Obelisk version is `v0.43.0`"), config.prompt_tail);
});

test("discover's prompt_tail carries no parent section for a top-level session", async () => {
    const config = await withEnv({}, () => discover("E_01XYZ", "", "", null));
    const tail = config.prompt_tail;
    assert.ok(tail.includes('"name":null'));
    assert.ok(tail.includes('"parent_id":null'));
    assert.ok(!tail.includes("child session by"));
});

test("discover rejects invalid MAX_STEPS", async () => {
    await assert.rejects(withEnv({ MAX_STEPS: "0" }, () => discover("E_01XYZ", "", "", null)));
    await assert.rejects(withEnv({ MAX_STEPS: "not-a-number" }, () => discover("E_01XYZ", "", "", null)));
});

test("discover rejects malformed registries", async () => {
    await assert.rejects(withEnv({ PROGRAMS_JSON: "not json" }, () => discover("E_01XYZ", "", "", null)));
    await assert.rejects(withEnv({ APPS_JSON: JSON.stringify([{ owner: "o" }]) }, () => discover("E_01XYZ", "", "", null)));
    await assert.rejects(withEnv({ APPS_JSON: JSON.stringify([{ name: "../x" }]) }, () => discover("E_01XYZ", "", "", null)));
});
