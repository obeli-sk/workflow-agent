// The conversation an LLM call continues: the session's accepted exchanges from
// the `llm_history` table (appended by the workflow through
// obelisk-agent:db/sessions.append), followed by this call's new messages.

import { query } from "../shared/hrana.js";
import { withTimeout } from "../shared/with-timeout.js";

const HISTORY_TIMEOUT_MS = 60_000;

export async function loadMessages(sessionId, historyLength, deltaJson, queryImpl = timedQuery) {
    const delta = parseMessages(deltaJson, "delta-json");
    if (historyLength === 0) return delta;

    const rows = await queryImpl(
        "SELECT idx, delta_json, content_json FROM llm_history WHERE session_id = :id AND idx < :length ORDER BY idx",
        { id: sessionId, length: historyLength },
    );
    if (rows.length !== historyLength) {
        throw `LLM history of ${sessionId} has ${rows.length} of ${historyLength} entries`;
    }
    const messages = [];
    for (const row of rows) {
        messages.push(...parseMessages(row.delta_json, `delta ${row.idx} of ${sessionId}`));
        messages.push({ role: "assistant", content: parseMessages(row.content_json, `reply ${row.idx} of ${sessionId}`) });
    }
    messages.push(...delta);
    return messages;
}

function timedQuery(sql, args) {
    return withTimeout(HISTORY_TIMEOUT_MS, (signal) => query(sql, args, (url, init) => fetch(url, { ...init, signal })));
}

function parseMessages(json, label) {
    let value;
    try { value = JSON.parse(json); }
    catch (e) { throw `${label} is not valid JSON: ${String(e)}`; }
    if (!Array.isArray(value)) throw `${label} must be an array`;
    return value;
}
