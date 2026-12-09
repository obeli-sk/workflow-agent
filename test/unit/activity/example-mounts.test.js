import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import exampleMounts from "../../../src/activity/example-mounts.js";

const COMMIT = "0123456789abcdef0123456789abcdef01234567";
const ENTRIES = [{ path: "README.md", size: 7 }, { path: "a b/c.js", size: 3 }, { path: "x", link: "a b/c.js" }];

let requests;
let routes;
let savedFetch;
let savedEnv;

beforeEach(() => {
    requests = [];
    routes = {
        "https://docs.test/docs/v1.2.3/examples.json": JSON.stringify([{ name: "demo", repo: "obeli-sk/demo", ref: "main", commit: COMMIT }]),
        [`https://docs.test/examples/demo/${COMMIT}.json`]: JSON.stringify(ENTRIES),
        [`https://docs.test/examples/demo/${COMMIT}/README.md`]: "# Demo\n",
        [`https://docs.test/examples/demo/${COMMIT}/a%20b/c.js`]: "1;\n",
    };
    savedFetch = globalThis.fetch;
    savedEnv = { EXAMPLES_URL: process.env.EXAMPLES_URL, OBELISK_VERSION: process.env.OBELISK_VERSION };
    process.env.EXAMPLES_URL = "https://docs.test/";
    process.env.OBELISK_VERSION = "v1.2.3";
    globalThis.fetch = async (url) => {
        requests.push(url);
        if (!(url in routes)) return { ok: false, status: 404 };
        const body = Buffer.from(routes[url]);
        return { ok: true, status: 200, arrayBuffer: async () => body.buffer.slice(body.byteOffset, body.byteOffset + body.length) };
    };
});

afterEach(() => {
    globalThis.fetch = savedFetch;
    for (const [key, value] of Object.entries(savedEnv)) {
        if (value === undefined) delete process.env[key];
        else process.env[key] = value;
    }
});

const call = (method, params) => exampleMounts(method, JSON.stringify(params));

test("tree returns the version's commit and its listing", async () => {
    assert.deepEqual(JSON.parse(await call("tree", { name: "demo" })), { commit: COMMIT, entries: ENTRIES });
    assert.deepEqual(requests, ["https://docs.test/docs/v1.2.3/examples.json", `https://docs.test/examples/demo/${COMMIT}.json`]);
    await assert.rejects(call("tree", { name: "other" }), /Obelisk v1.2.3 publishes no example 'other' \(available: demo\)/);
});

test("read fetches one file under the pinned commit, encoding each segment", async () => {
    assert.equal(await call("read", { name: "demo", commit: COMMIT, path: "README.md" }), "# Demo\n");
    assert.equal(await call("read", { name: "demo", commit: COMMIT, path: "a b/c.js" }), "1;\n");
    assert.equal(requests.length, 2, "read never consults examples.json");
    await assert.rejects(call("read", { name: "demo", commit: COMMIT, path: "nope" }), /HTTP 404/);
});

test("bad methods, names, commits, and paths are errors", async () => {
    await assert.rejects(call("list", { name: "demo" }), /unknown method/);
    await assert.rejects(call("tree", { name: "../demo" }), /invalid example name/);
    await assert.rejects(call("read", { name: "demo", path: "README.md" }), /missing 'commit' param/);
    await assert.rejects(call("read", { name: "demo", commit: "main", path: "README.md" }), /invalid commit/);
    for (const path of ["../x", "a//b", "./a", "/a"]) {
        await assert.rejects(call("read", { name: "demo", commit: COMMIT, path }), /invalid path/, path);
    }
    assert.deepEqual(requests, []);
    process.env.OBELISK_VERSION = "v9.9.9";
    await assert.rejects(call("tree", { name: "demo" }), /GET https:\/\/docs.test\/docs\/v9.9.9\/examples.json: HTTP 404/);
});
