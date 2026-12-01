import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import email from "./email.js";

test("email posts a Postmark message and reports errors", async (t) => {
    const requests = [];
    let reply = { status: 200, body: { ErrorCode: 0, Message: "OK", MessageID: "m-1" } };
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
    assert.equal(requests[0].path, "/email");
    assert.equal(requests[0].method, "POST");
    assert.deepEqual(requests[0].body, { Subject: "Done", TextBody: "All tests pass." });

    await email("<p>Hi</p>", ["-s", "Report", "--html"]);
    assert.deepEqual(requests[1].body, { Subject: "Report", HtmlBody: "<p>Hi</p>" });

    reply = { status: 422, body: { ErrorCode: 406, Message: "Inactive recipient" } };
    const failed = await email("body", ["--subject=x"]);
    assert.equal(failed.exit_code, 1);
    assert.match(failed.stderr, /HTTP 422: Inactive recipient \(code 406\)/);
    assert.equal(requests.length, 3);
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
