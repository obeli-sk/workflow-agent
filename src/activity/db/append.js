// obelisk-agent:db/sessions.append
//   func(session-id: string, first-seq: u64, events: list<session-event>,
//        first-history-index: u32, history: list<history-entry>) -> result<_, string>
//
// Appends a session's events and accepted LLM exchanges in one transaction.
// Every row is keyed by its position, so a retry after a lost response
// inserts nothing twice. A session-renamed event also sets the session's name.

import { transaction } from "../../shared/hrana.js";

const NOW = "strftime('%Y-%m-%dT%H:%M:%fZ', 'now')";

export default async function append(sessionId, firstSeq, events, firstHistoryIndex, history) {
    await transaction(appendStatements(sessionId, Number(firstSeq), events, firstHistoryIndex, history));
}

export function appendStatements(sessionId, firstSeq, events, firstHistoryIndex, history) {
    const statements = [[`INSERT OR IGNORE INTO sessions (id, created_at) VALUES (:id, ${NOW})`, { id: sessionId }]];
    events.forEach((event, i) => {
        const kind = eventKind(event);
        statements.push([
            `INSERT OR IGNORE INTO events (session_id, seq, kind, payload, created_at) VALUES (:id, :seq, :kind, :payload, ${NOW})`,
            { id: sessionId, seq: firstSeq + i, kind, payload: JSON.stringify(event, bigints) },
        ]);
        // Replaying a batch sets the name it set the first time; a later
        // rename is in a later batch, so the newest name wins.
        if (kind === "session_renamed") {
            statements.push(["UPDATE sessions SET name = :name WHERE id = :id", { id: sessionId, name: event.session_renamed.name }]);
        }
    });
    history.forEach((entry, i) => {
        statements.push([
            "INSERT OR IGNORE INTO llm_history (session_id, idx, delta_json, content_json) VALUES (:id, :idx, :delta, :content)",
            { id: sessionId, idx: firstHistoryIndex + i, delta: entry.delta_json, content: entry.content_json },
        ]);
    });
    return statements;
}

// A WIT variant crosses as an object with exactly one key, the case name.
function eventKind(event) {
    const keys = event && typeof event === "object" ? Object.keys(event) : [];
    if (keys.length !== 1) throw `session event must have exactly one case: ${JSON.stringify(event, bigints)}`;
    return keys[0];
}

// u64 fields may cross as BigInt; they always fit a JSON number here.
function bigints(_key, value) {
    return typeof value === "bigint" ? Number(value) : value;
}
