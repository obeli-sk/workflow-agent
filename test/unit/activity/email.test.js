import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import email from "../../../src/activity/email.js";

test("email posts a Resend message and reports errors", async (t) => {
    const requests = [];
    let reply = { status: 200, body: { id: "m-1" } };
    const server = createServer(async (req, res) => {
        let text = "";
        for await (const chunk of req) text += chunk;
        requests.push({ path: req.url, method: req.method, headers: req.headers, body: JSON.parse(text) });
        res.setHeader("content-type", "application/json");
        res.writeHead(reply.status).end(JSON.stringify(reply.body));
    });
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    t.after(() => new Promise((resolve) => server.close(resolve)));
    const original = process.env.EMAIL_URL;
    t.after(() => {
        if (original === undefined) delete process.env.EMAIL_URL;
        else process.env.EMAIL_URL = original;
    });
    process.env.EMAIL_URL = `http://127.0.0.1:${server.address().port}/`;

    assert.deepEqual(await email("", ["--subject", "Done", "All tests pass."]), { stdout: "m-1\n", stderr: "", exit_code: 0 });
    assert.equal(requests[0].path, "/emails");
    assert.equal(requests[0].method, "POST");
    assert.deepEqual(requests[0].body, { subject: "Done", text: "All tests pass." });

    await email("<p>Hi</p>", ["-s", "Report", "--html"]);
    assert.deepEqual(requests[1].body, { subject: "Report", html: "<p>Hi</p>" });

    reply = { status: 422, body: { statusCode: 422, name: "validation_error", message: "subject is required" } };
    const failed = await email("body", ["--subject=x"]);
    assert.equal(failed.exit_code, 1);
    assert.match(failed.stderr, /HTTP 422: subject is required \(validation_error\)/);

    // Transient failures throw so the activity is retried; the cloud dedups the retry.
    for (const transient of [
        { status: 409, body: { statusCode: 409, name: "concurrent_idempotent_requests", message: "in progress" } },
        { status: 429, body: { statusCode: 429, name: "rate_limit_exceeded", message: "slow down" } },
        { status: 502, body: { statusCode: 502, name: "application_error", message: "unreachable" } },
    ]) {
        reply = transient;
        await assert.rejects(email("body", ["--subject=x"]), new RegExp(`HTTP ${transient.status}`));
    }
    reply = { status: 409, body: { statusCode: 409, name: "invalid_idempotent_request", message: "changed" } };
    assert.equal((await email("body", ["--subject=x"])).exit_code, 1);
    assert.equal(requests.length, 7);
});

test("email usage errors and disabled integration", async () => {
    assert.equal((await email("", ["--help"])).exit_code, 0);
    assert.equal((await email("body", [])).exit_code, 2);
    assert.equal((await email("", ["--subject", "x"])).exit_code, 2);
    assert.equal((await email("", ["--subject", "x", "a", "b"])).exit_code, 2);
    assert.equal((await email("", ["--bcc", "x"])).exit_code, 2);
    const original = process.env.EMAIL_URL;
    delete process.env.EMAIL_URL;
    try {
        const disabled = await email("body", ["--subject", "x"]);
        assert.equal(disabled.exit_code, 1);
        assert.match(disabled.stderr, /disabled/);
    } finally {
        if (original !== undefined) process.env.EMAIL_URL = original;
    }
});
