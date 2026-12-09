import { test } from "node:test";
import assert from "node:assert/strict";
import { loadMessages } from "../../../src/activity/llm-history.js";

const msg = (text) => ({ role: "user", content: [{ type: "text", text }] });
const reply = (text) => [{ type: "text", text }];
const row = (idx, delta, content) => ({ idx, delta_json: JSON.stringify(delta), content_json: JSON.stringify(content) });

test("prepends the accepted exchanges with one query", async () => {
    const calls = [];
    const queryImpl = async (sql, args) => {
        calls.push(args);
        return [row(0, [msg("first")], reply("one")), row(1, [msg("second")], reply("two"))];
    };
    const messages = await loadMessages("E_1", 2, JSON.stringify([msg("third")]), queryImpl);
    assert.deepEqual(messages, [
        msg("first"), { role: "assistant", content: reply("one") },
        msg("second"), { role: "assistant", content: reply("two") },
        msg("third"),
    ]);
    assert.deepEqual(calls, [{ id: "E_1", length: 2 }]);
});

test("first call uses only its delta", async () => {
    const messages = await loadMessages("E_1", 0, JSON.stringify([msg("hello")]), () => {
        throw new Error("unexpected query");
    });
    assert.deepEqual(messages, [msg("hello")]);
});

test("missing entries fail the call", async () => {
    await assert.rejects(
        loadMessages("E_1", 2, "[]", async () => [row(0, [], reply("one"))]),
        (e) => e === "LLM history of E_1 has 1 of 2 entries",
    );
});
