// Unit tests for the UI's session reads (webhook/lib/transcript.js) against an
// in-memory session database.

import { test } from "node:test";
import assert from "node:assert/strict";
import { listSessions, loadTranscript } from "../../../../src/webhook/lib/transcript.js";
import { sessionDatabase } from "../../shared/sql-fixture.js";

async function withDatabase(db, fn) {
    const previousFetch = globalThis.fetch;
    const previousUrl = process.env.DATABASE_URL;
    process.env.DATABASE_URL = "http://db.test";
    globalThis.fetch = async (url, init) => {
        assert.equal(url, "http://db.test/v2/pipeline");
        const text = db.pipeline(init.body);
        return { status: 200, text: async () => text };
    };
    try {
        return await fn();
    } finally {
        globalThis.fetch = previousFetch;
        if (previousUrl === undefined) delete process.env.DATABASE_URL;
        else process.env.DATABASE_URL = previousUrl;
    }
}

const user = (text, turn) => ({ user_message: { id: `u${turn}`, text, turn_index: turn } });

test("a poll from the cursor returns only new events but keeps the latest window's state", async () => {
    const db = sessionDatabase();
    db.append("E_1", [
        { session_started: { protocol_version: 13, prompt: "p", backend: "fake", effort: "", system_prompt: "s" } },
        { session_renamed: { name: "fixer" } },
        user("hello", 0),
        { agent_status: { working: true, turn_index: 0 } },
    ], "2026-08-25T01:00:00.000Z");
    await withDatabase(db, async () => {
        const full = await loadTranscript("E_1");
        assert.equal(full.exists, true);
        assert.equal(full.sessionName, "fixer");
        assert.equal(full.sessionCreatedAt, "2026-08-25T01:00:00.000Z");
        assert.equal(full.userMessages.length, 1);
        assert.ok(full.sessionStarted);
        assert.equal(full.working, true);
        assert.equal(full.cursor, 4);

        // Nothing new: no events folded, the working flag still read.
        const empty = await loadTranscript("E_1", full.cursor);
        assert.equal(empty.userMessages.length, 0);
        assert.equal(empty.sessionStarted, undefined);
        assert.equal(empty.working, true);
        assert.equal(empty.cursor, 4);

        db.append("E_1", [user("more", 1), { agent_status: { working: false, turn_index: 1 } }]);
        const next = await loadTranscript("E_1", full.cursor);
        assert.deepEqual(next.userMessages.map((m) => m.text), ["more"]);
        assert.equal(next.working, false);
        assert.equal(next.cursor, 6);
    });
});

test("an unknown session does not exist", async () => {
    await withDatabase(sessionDatabase(), async () => {
        const walk = await loadTranscript("E_missing");
        assert.equal(walk.exists, false);
        assert.equal(walk.cursor, 0);
    });
});

test("sessions list newest first with name and working flag", async () => {
    const db = sessionDatabase();
    db.append("E_old", [{ agent_status: { working: true, turn_index: 0 } }], "2026-08-25T01:00:00.000Z");
    db.append("E_new", [{ session_renamed: { name: "newer" } }], "2026-08-25T02:00:00.000Z");
    await withDatabase(db, async () => {
        const sessions = await listSessions(10);
        assert.deepEqual(sessions.map(({ id, name, working }) => ({ id, name, working })), [
            { id: "E_new", name: "newer", working: false },
            { id: "E_old", name: null, working: true },
        ]);
        assert.equal((await listSessions(1)).length, 1);
    });
});
