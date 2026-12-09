// Fold a session's events from the database into the transcript and live UI state.

import { query } from "../../shared/hrana.js";
import {
    projectLatestWindow,
    sessionEventEndsTurn,
} from "../../shared/session-state.js";

// Events per session the sidebar scans for the working flag and terminal markers.
const LATEST_WINDOW = 50;

// The session's events from `fromSeq` on, folded into transcript deltas the
// SPA merges; `cursor` is where the next read starts. The same read also
// covers the latest window of events, so the working flag and terminal
// markers are right even when the delta is empty. `exists` is false when the
// session has no row (not started yet, or an unknown id).
export async function loadTranscript(sessionId, fromSeq = 0) {
    const rows = await query(
        `SELECT s.name, s.created_at AS session_created_at, e.seq, e.payload, e.created_at
        FROM sessions s LEFT JOIN events e ON e.session_id = s.id AND e.seq >= min(:from,
            (SELECT coalesce(max(seq), 0) FROM events WHERE session_id = :id) - :window + 1)
        WHERE s.id = :id ORDER BY e.seq`,
        { id: sessionId, from: fromSeq, window: LATEST_WINDOW },
    );
    const target = {
        replies: [],
        toolResults: [],
        userMessages: [],
        shellEvents: [],
        turnStarts: [],
        shellStarts: [],
        humanInputEvents: [],
        agentErrors: [],
        sessionStarted: undefined,
        inputOffer: undefined,
        agentWorking: undefined,
    };
    const window = [];
    let cursor = fromSeq;
    for (const row of rows) {
        if (row.payload === null) continue;
        const event = JSON.parse(row.payload);
        window.push(event);
        const seq = Number(row.seq);
        if (seq < fromSeq) continue;
        appendSessionEvent(target, event, row.created_at);
        cursor = Math.max(cursor, seq + 1);
    }
    const scan = projectLatestWindow(window.slice(-LATEST_WINDOW));
    return {
        ...target,
        exists: rows.length > 0,
        sessionName: rows[0]?.name ?? null,
        sessionCreatedAt: rows[0]?.session_created_at ?? "",
        working: scan.working === true,
        markers: scan.markers,
        cursor,
    };
}

// The newest sessions with name, working flag and terminal markers of each,
// from the latest window of its events. The window covers recent history
// only: exact for parked sessions (a parked session's last turn-ending event
// is always near the stream head) and good enough for the sidebar otherwise.
export async function listSessions(limit) {
    const rows = await query(
        `WITH recent AS (SELECT id, name, created_at FROM sessions ORDER BY created_at DESC, id DESC LIMIT :limit)
        SELECT recent.id, recent.name, recent.created_at, latest.payload FROM recent
        LEFT JOIN (
            SELECT e.session_id, e.seq, e.payload,
                row_number() OVER (PARTITION BY e.session_id ORDER BY e.seq DESC) AS n
            FROM events e JOIN recent r ON e.session_id = r.id
        ) latest ON latest.session_id = recent.id AND latest.n <= :window
        ORDER BY recent.created_at DESC, recent.id DESC, latest.seq`,
        { limit, window: LATEST_WINDOW },
    );
    const sessions = new Map();
    for (const row of rows) {
        if (!sessions.has(row.id)) {
            sessions.set(row.id, { id: row.id, name: row.name ?? null, created_at: row.created_at, events: [] });
        }
        if (row.payload !== null) sessions.get(row.id).events.push(JSON.parse(row.payload));
    }
    return [...sessions.values()].map(({ id, name, created_at, events }) => {
        const scan = projectLatestWindow(events);
        return { id, name, created_at, working: scan.working === true, markers: scan.markers };
    });
}

function appendSessionEvent(target, event, createdAt) {
    if (!event || typeof event !== "object") return;
    if (sessionEventEndsTurn(event)) target.inputOffer = null;
    if (event.session_started) {
        const started = event.session_started;
        target.sessionStarted = {
            protocol_version: started.protocol_version,
            prompt: typeof started.prompt === "string" ? started.prompt : "",
            backend: typeof started.backend === "string" ? started.backend : "",
            effort: typeof started.effort === "string" ? started.effort : "",
            api: typeof started.api === "string" ? started.api : "",
            system_prompt: typeof started.system_prompt === "string" ? started.system_prompt : "",
            created_at: createdAt,
        };
    } else if (event.input_offered) {
        const offer = event.input_offered;
        target.inputOffer = {
            id: typeof offer.execution_id === "string" ? offer.execution_id : "",
            turn_index: Number.isInteger(offer.turn_index) ? offer.turn_index : null,
        };
    } else if (event.agent_status) {
        target.agentWorking = event.agent_status.working === true;
    } else if (event.shell_started) {
        // A bash script just started; its interrupt offer is live until the
        // matching shell_output / tool_result lands.
        const started = event.shell_started;
        target.shellStarts.push({
            id: typeof started.id === "string" ? started.id : "",
            offer_id: typeof started.offer_id === "string" ? started.offer_id : "",
            turn_index: Number.isInteger(started.turn_index) ? started.turn_index : null,
        });
    } else if (event.human_input_requested) {
        const requested = event.human_input_requested;
        target.humanInputEvents.push({
            kind: "requested",
            id: typeof requested.execution_id === "string" ? requested.execution_id : "",
            question: typeof requested.question === "string" ? requested.question : "",
            turn_index: Number.isInteger(requested.turn_index) ? requested.turn_index : null,
            created_at: createdAt,
        });
    } else if (event.human_input_resolved) {
        const resolved = event.human_input_resolved;
        target.humanInputEvents.push({
            kind: "resolved",
            id: typeof resolved.execution_id === "string" ? resolved.execution_id : "",
            turn_index: Number.isInteger(resolved.turn_index) ? resolved.turn_index : null,
            answer: typeof resolved.answer === "string" ? resolved.answer : null,
            created_at: createdAt,
        });
    } else if (event.user_message) {
        const message = event.user_message;
        target.turnStarts.push({
            id: message.id || "",
            kind: "prompt",
            created_at: createdAt,
        });
        target.userMessages.push({
            id: message.id || "",
            text: message.text || "",
            sender: message.sender || null,
            created_at: createdAt,
            turn_index: Number.isInteger(message.turn_index) ? message.turn_index : null,
        });
    } else if (event.assistant_reply) {
        const reply = event.assistant_reply;
        appendAssistantReply(target.replies, reply, createdAt);
    } else if (event.agent_error) {
        const error = event.agent_error;
        target.agentErrors.push({
            id: typeof error.id === "string" ? error.id : "",
            text: typeof error.text === "string" ? error.text : "",
            created_at: createdAt,
            turn_index: Number.isInteger(error.turn_index) ? error.turn_index : null,
        });
        target.replies.push({
            reply: { error: error.text },
            created_at: createdAt,
            turn_index: Number.isInteger(error.turn_index) ? error.turn_index : null,
            turn_complete: true,
        });
    } else if (event.tool_result) {
        target.toolResults.push(normalizeSessionToolResult(event.tool_result, createdAt));
    } else if (event.shell_output) {
        const output = event.shell_output;
        target.turnStarts.push({
            id: output.id || "",
            kind: "shell",
            created_at: subtractMilliseconds(createdAt, output.duration_milliseconds),
        });
        target.shellEvents.push({
            kind: "shell_output",
            id: output.id || "",
            script: output.script || "",
            result: output.result || {},
            created_at: createdAt,
            turn_index: Number.isInteger(output.turn_index) ? output.turn_index : null,
            duration_milliseconds: output.duration_milliseconds,
            turn_complete: output.turn_complete === true,
        });
    }
}

function subtractMilliseconds(timestamp, duration) {
    let end = Date.parse(timestamp);
    if (!Number.isFinite(end) && typeof timestamp === "string") {
        end = Date.parse(timestamp.replace(/(\.\d{3})\d+(?=Z$|[+-]\d{2}:\d{2}$)/, "$1"));
    }
    if (!Number.isFinite(end) || !Number.isFinite(duration)) return timestamp;
    return new Date(end - Math.max(0, duration)).toISOString();
}

function appendAssistantReply(replies, rep, createdAt) {
    if (!rep || typeof rep.content_json !== "string") return;
    let blocks = [];
    try { blocks = JSON.parse(rep.content_json); } catch (_) { blocks = []; }
    if (!Array.isArray(blocks)) blocks = [];
    const toolUses = blocks.filter((b) => b && b.type === "tool_use");
    const text = blocks.filter((b) => b && b.type === "text").map((b) => b.text || "").join("");
    const reply = toolUses.length > 0
        ? { tool_calls: toolUses.map((b) => ({
            id: typeof b.id === "string" ? b.id : "",
            name: b.name,
            args: b.input || {},
        })) }
        : { response: text };
    replies.push({
        reply,
        narration: toolUses.length > 0 ? text : "",
        created_at: createdAt,
        turn_index: Number.isInteger(rep.turn_index) ? rep.turn_index : null,
        step: Number.isInteger(rep.step) ? rep.step : null,
        duration_milliseconds: rep.duration_milliseconds,
        turn_complete: rep.turn_complete === true,
    });
}

function normalizeSessionToolResult(result, createdAt) {
    const out = { id: String(result.id || ""), created_at: createdAt };
    if (result.output && "ok" in result.output) out.ok = result.output.ok;
    else if (result.output && "error" in result.output) out.err = result.output.error;
    out.duration_milliseconds = result.duration_milliseconds;
    if (Number.isInteger(result.turn_index)) out.turn_index = result.turn_index;
    if (Number.isInteger(result.step)) out.step = result.step;
    return out;
}

export function parseJoinName(joinSetId) {
    // One-off join sets use "o:<ordinal>-<name>"; explicitly named join sets
    // use "n:<name>".
    if (typeof joinSetId !== "string") return "";
    const name = rawJoinName(joinSetId);
    return /^user-\d+$/.test(name) ? "user" : name;
}

function rawJoinName(joinSetId) {
    if (typeof joinSetId !== "string") return "";
    if (joinSetId.startsWith("n:")) return joinSetId.substring(2);
    const dash = joinSetId.indexOf("-");
    return dash === -1 ? "" : joinSetId.substring(dash + 1);
}
