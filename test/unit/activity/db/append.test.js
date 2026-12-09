import { test } from "node:test";
import assert from "node:assert/strict";
import { appendStatements } from "../../../../src/activity/db/append.js";

test("events and history are keyed by position, idempotently", () => {
    const statements = appendStatements("E_1", 4, [{ agent_status: { working: true, turn_index: 5n } }, { input_offered: { execution_id: "E_1.o", turn_index: 0 } }], 2, [{ delta_json: "[1]", content_json: "[2]" }]);
    assert.equal(statements.length, 4);
    assert.ok(statements.every(([sql]) => sql.startsWith("INSERT OR IGNORE")));
    assert.deepEqual(statements[1][1], { id: "E_1", seq: 4, kind: "agent_status", payload: '{"agent_status":{"working":true,"turn_index":5}}' });
    assert.deepEqual(statements[2][1].seq, 5);
    assert.deepEqual(statements[3][1], { id: "E_1", idx: 2, delta: "[1]", content: "[2]" });
});

test("a rename is recorded and sets the session's name", () => {
    const statements = appendStatements("E_1", 0, [{ session_renamed: { name: "fixer" } }], 0, []);
    assert.equal(statements.length, 3);
    assert.match(statements[2][0], /^UPDATE sessions SET name/);
    assert.deepEqual(statements[2][1], { id: "E_1", name: "fixer" });
});

test("a malformed event is rejected", () => {
    assert.throws(() => appendStatements("E_1", 0, [{}], 0, []));
});
