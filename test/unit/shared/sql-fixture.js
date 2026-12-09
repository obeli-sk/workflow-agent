// An in-memory session database behind a fake Hrana `/v2/pipeline`, so code
// that reads DATABASE_URL runs its real SQL against the real migrations.
// Rows are written through db/append.js's statements, as the session does.

import { readFileSync, readdirSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { appendStatements } from "../../../src/activity/db/append.js";

const MIGRATIONS = new URL("../../../migrations/", import.meta.url);

export function sessionDatabase() {
    const db = new DatabaseSync(":memory:");
    for (const file of readdirSync(MIGRATIONS).filter((f) => f.endsWith(".sql")).sort()) {
        db.exec(readFileSync(new URL(file, MIGRATIONS), "utf8"));
    }
    const nextSeq = new Map();
    return {
        db,
        // Appends `events` (session-event values) to a session, creating it;
        // `createdAt` pins the session's and the events' timestamps.
        append(sessionId, events, createdAt = "2026-08-25T00:00:00.000Z") {
            const first = nextSeq.get(sessionId) ?? 0;
            for (const [sql, args] of appendStatements(sessionId, first, events, 0, [])) {
                const pinned = sql.replaceAll(/strftime\([^)]*\)/g, ":created_at");
                db.prepare(pinned).run(pinned === sql ? args : { ...args, created_at: createdAt });
            }
            nextSeq.set(sessionId, first + events.length);
        },
        // The Hrana pipeline response to a request body, as JSON text.
        pipeline(body) {
            const [batch] = JSON.parse(body).requests;
            const results = [];
            const errors = [];
            for (const step of batch.batch.steps) {
                if (!holds(step.condition, results)) {
                    results.push(null);
                    errors.push(null);
                    continue;
                }
                try {
                    results.push(execute(db, step.stmt));
                    errors.push(null);
                } catch (error) {
                    results.push(null);
                    errors.push({ message: String(error.message ?? error) });
                }
            }
            return JSON.stringify({
                results: [
                    { type: "ok", response: { type: "batch", result: { step_results: results, step_errors: errors } } },
                    { type: "ok", response: { type: "close" } },
                ],
            });
        },
    };
}

function holds(condition, results) {
    if (!condition) return true;
    if (condition.type === "ok") return results[condition.step] != null;
    if (condition.type === "not") return !holds(condition.cond, results);
    throw new Error(`unsupported condition ${JSON.stringify(condition)}`);
}

function execute(db, stmt) {
    const statement = db.prepare(stmt.sql);
    const args = Object.fromEntries((stmt.named_args ?? []).map(({ name, value }) => [name.replace(/^[:@$]/, ""), decode(value)]));
    const cols = statement.columns().map((col) => ({ name: col.name }));
    if (!cols.length) {
        statement.run(args);
        return { cols: [], rows: [] };
    }
    const rows = statement.all(args).map((row) => cols.map(({ name }) => encode(row[name])));
    return { cols, rows };
}

function decode(value) {
    switch (value.type) {
        case "null": return null;
        case "integer": return BigInt(value.value);
        case "float": return value.value;
        default: return value.value;
    }
}

function encode(value) {
    if (value === null || value === undefined) return { type: "null" };
    if (typeof value === "bigint" || Number.isInteger(value)) return { type: "integer", value: String(value) };
    if (typeof value === "number") return { type: "float", value };
    return { type: "text", value: String(value) };
}
