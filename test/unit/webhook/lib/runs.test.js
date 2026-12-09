// Unit tests for the UI's run list and detail (webhook/lib/runs.js): session
// rows from an in-memory database, statuses and upgrade failures from a fake
// Obelisk API.
import { test } from "node:test";
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { sessionDatabase } from "../../shared/sql-fixture.js";

registerHooks({
    resolve(specifier, context, nextResolve) {
        return specifier === "obelisk-agent:tools/webapi"
            ? { url: "data:text/javascript,export {};", shortCircuit: true }
            : nextResolve(specifier, context);
    },
});
process.env.OBELISK_API_URL = "http://api.test";
process.env.OBELISK_API_TOKEN = "token";
process.env.DATABASE_URL = "http://db.test";
const { detailRun, listRuns } = await import("../../../../src/webhook/lib/runs.js");

const BLOCKED_ON_USER = { status: "blocked_by_join_set", join_set_id: "n:user" };

// `stuck` lists the executions the `upgrade_failed` filter returns.
async function withApi(db, { statuses, stuck }, fn) {
    const previousFetch = globalThis.fetch;
    const listed = [];
    globalThis.fetch = async (url, init = {}) => {
        const text = (body) => ({ ok: true, status: 200, text: async () => body });
        if (url === "http://db.test/v2/pipeline") return text(db.pipeline(init.body));
        if (url === "http://api.test/v1/executions/status/batch") {
            const ids = JSON.parse(init.body).execution_ids;
            return text(JSON.stringify(ids.filter((id) => statuses[id]).map((id) => ({
                execution_id: id,
                pending_state: statuses[id],
            }))));
        }
        const parsed = new URL(url);
        if (parsed.pathname === "/v1/executions") {
            listed.push(parsed.search);
            assert.equal(parsed.searchParams.get("upgrade_failed"), "true");
            const prefix = parsed.searchParams.get("execution_id_prefix") || "";
            return text(JSON.stringify(stuck
                .filter((id) => id.startsWith(prefix))
                .map((id) => ({ cursor: id, execution_id: id, pending_state: statuses[id] }))));
        }
        throw new Error(`unexpected fetch ${url}`);
    };
    try {
        return await fn(listed);
    } finally {
        globalThis.fetch = previousFetch;
    }
}

function database() {
    const db = sessionDatabase();
    db.append("E_ok", [{ session_started: { protocol_version: 13, prompt: "a" } }], "2026-12-01T00:00:00.000Z");
    db.append("E_stuck", [{ session_started: { protocol_version: 13, prompt: "b" } }], "2026-12-02T00:00:00.000Z");
    return db;
}

test("the run list marks sessions whose upgrade failed and counts every stuck execution", async () => {
    const statuses = { E_ok: BLOCKED_ON_USER, E_stuck: BLOCKED_ON_USER, E_hook: { status: "locked" } };
    await withApi(database(), { statuses, stuck: ["E_stuck", "E_hook"] }, async () => {
        const { runs, upgrade_failed } = await listRuns();
        const byId = Object.fromEntries(runs.map((run) => [run.id, run]));
        assert.equal(byId.E_stuck.state, "upgrade-failed");
        assert.equal(byId.E_stuck.label, "upgrade failed");
        assert.equal(byId.E_stuck.upgrade_failed, true);
        assert.equal(byId.E_ok.state, "awaiting-user");
        assert.equal(byId.E_ok.upgrade_failed, false);
        assert.deepEqual(upgrade_failed, { count: 2, more: false });
    });
});

test("the detail matches its own id, not a stuck child sharing the prefix", async () => {
    const statuses = { E_ok: BLOCKED_ON_USER, "E_ok.child": BLOCKED_ON_USER, E_stuck: BLOCKED_ON_USER };
    await withApi(database(), { statuses, stuck: ["E_ok.child", "E_stuck"] }, async (listed) => {
        const ok = await detailRun("E_ok", { workflowId: "", eventCursor: 0 });
        assert.equal(ok.upgrade_failed, false);
        assert.equal(ok.state, "awaiting-user");
        assert.match(listed.at(-1), /execution_id_prefix=E_ok/);

        const stuck = await detailRun("E_stuck", { workflowId: "", eventCursor: 0 });
        assert.equal(stuck.upgrade_failed, true);
        assert.equal(stuck.state, "upgrade-failed");
    });
});
