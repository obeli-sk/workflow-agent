// Hrana over HTTP client for the app's SQL integration at DATABASE_URL.
// One stateless request per call: `/v2/pipeline` with one batch and a close.

// Runs the statements in one request. Several statements run in an immediate
// transaction, each only if the previous one succeeded. A statement is
// `[sql, namedArgs]`; values may be strings, integers, booleans or null.
// Returns each statement's result as `{cols, rows}` of plain JS values.
export async function transaction(statements, fetchImpl = fetch) {
    const location = process.env.DATABASE_URL;
    if (!location) throw "DATABASE_URL must be set as an environment variable";
    const ok = (step) => ({ type: "ok", step });
    const explicit = statements.length > 1;
    const steps = explicit ? [{ stmt: { sql: "BEGIN IMMEDIATE" } }] : [];
    const first = steps.length;
    for (const [sql, args = {}] of statements) {
        steps.push({
            condition: steps.length > 0 ? ok(steps.length - 1) : undefined,
            stmt: {
                sql,
                named_args: Object.entries(args).map(([name, value]) => ({ name, value: encode(value) })),
            },
        });
    }
    if (explicit) {
        steps.push({ condition: ok(steps.length - 1), stmt: { sql: "COMMIT" } });
        steps.push({ condition: { type: "not", cond: ok(steps.length - 1) }, stmt: { sql: "ROLLBACK" } });
    }
    const body = JSON.stringify({ requests: [{ type: "batch", batch: { steps } }, { type: "close" }] });
    const response = await fetchImpl(`${location.replace(/\/$/, "")}/v2/pipeline`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body,
    });
    const text = await response.text();
    if (response.status !== 200) throw `database: HTTP ${response.status}: ${text}`;
    const [batch, close] = JSON.parse(text).results;
    if (batch?.type !== "ok" || batch.response?.type !== "batch") throw `database batch error: ${JSON.stringify(batch?.error ?? batch)}`;
    if (close?.type !== "ok") throw `database close error: ${JSON.stringify(close?.error ?? close)}`;
    const { step_results: results, step_errors: errors } = batch.response.result;
    const error = errors.find((e) => e);
    if (error) throw `database statement error: ${JSON.stringify(error)}`;
    // Without errors, a missing COMMIT result means the transaction did not commit.
    if (explicit && !results[steps.length - 2]) throw "database transaction was not committed";
    return results.slice(first, first + statements.length).map(decodeResult);
}

// Runs one statement and returns its rows as objects keyed by column name.
export async function query(sql, args = {}, fetchImpl = fetch) {
    const [result] = await transaction([[sql, args]], fetchImpl);
    return result.rows.map((row) => Object.fromEntries(result.cols.map((col, i) => [col, row[i]])));
}

function encode(value) {
    if (value === null || value === undefined) return { type: "null" };
    if (typeof value === "boolean") return { type: "integer", value: value ? "1" : "0" };
    if (typeof value === "bigint" || Number.isInteger(value)) return { type: "integer", value: String(value) };
    if (typeof value === "number") return { type: "float", value };
    return { type: "text", value: String(value) };
}

function decodeResult(result) {
    return {
        cols: (result.cols || []).map((col) => col.name),
        rows: (result.rows || []).map((row) => row.map(decodeValue)),
    };
}

function decodeValue(value) {
    switch (value?.type) {
        case "null": return null;
        case "integer": return Number(value.value);
        case "float": return value.value;
        case "text": return value.value;
        default: throw `database: unsupported value ${JSON.stringify(value)}`;
    }
}
