import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { gzipSync } from "node:zlib";
import exampleMounts from "../../../src/activity/example-mounts.js";

const COMMIT = "0123456789abcdef0123456789abcdef01234567";

// A minimal GNU tar writer: enough header fields for the activity's reader.
function tar(entries) {
    const blocks = [];
    const header = (name, type, size, link = "") => {
        const h = Buffer.alloc(512);
        h.write(name, 0, 100);
        h.write(size.toString(8).padStart(11, "0"), 124);
        h.write(type, 156);
        h.write(link, 157, 100);
        h.write("ustar  \0", 257);
        return h;
    };
    const data = (bytes) => {
        blocks.push(bytes, Buffer.alloc((512 - (bytes.length % 512)) % 512));
    };
    for (const entry of entries) {
        if (entry.name.length > 100) {
            const name = Buffer.from(`${entry.name}\0`);
            blocks.push(header("././@LongLink", "L", name.length));
            data(name);
        }
        if (entry.dir) blocks.push(header(entry.name, "5", 0));
        else if (entry.link !== undefined) blocks.push(header(entry.name, "2", 0, entry.link));
        else {
            const body = Buffer.from(entry.body);
            blocks.push(header(entry.name, "0", body.length));
            data(body);
        }
    }
    blocks.push(Buffer.alloc(1024));
    return gzipSync(Buffer.concat(blocks));
}

const LONG = `deep/${"x".repeat(120)}.txt`;
const ARCHIVE = tar([
    { name: "./", dir: true },
    { name: "./README.md", body: "# Demo\n" },
    { name: "./src/", dir: true },
    { name: "./src/lib/", dir: true },
    { name: "./src/lib/util.js", body: "export const x = 1;\n" },
    { name: "./wit/deps/lib", link: "../../src/lib" },
    { name: "./util.js", link: "src/lib/util.js" },
    { name: "./escape", link: "../../etc" },
    { name: `./${LONG}`, body: "long\n" },
]);

let requests;
let index;
let savedFetch;
let savedEnv;

beforeEach(() => {
    requests = [];
    index = [{ name: "demo", repo: "obeli-sk/demo", ref: "main", commit: COMMIT }];
    savedFetch = globalThis.fetch;
    savedEnv = { EXAMPLES_URL: process.env.EXAMPLES_URL, OBELISK_VERSION: process.env.OBELISK_VERSION };
    process.env.EXAMPLES_URL = "https://docs.test/docs/";
    process.env.OBELISK_VERSION = "v1.2.3";
    globalThis.fetch = async (url) => {
        requests.push(url);
        const body =
            url === "https://docs.test/docs/v1.2.3/examples.json"
                ? Buffer.from(JSON.stringify(index))
                : url === "https://docs.test/docs/v1.2.3/demo.tar.gz"
                  ? ARCHIVE
                  : null;
        if (body === null) return { ok: false, status: 404 };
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

test("resolve returns the published commit", async () => {
    assert.equal(await call("resolve", { name: "demo" }), COMMIT);
    assert.deepEqual(requests, ["https://docs.test/docs/v1.2.3/examples.json"]);
    await assert.rejects(call("resolve", { name: "other" }), /publishes no example 'other' \(available: demo\)/);
});

test("list follows directory and file links and drops links leaving the archive", async () => {
    const root = JSON.parse(await call("list", { name: "demo", commit: COMMIT, path: "" }));
    assert.deepEqual(root, [
        { name: "README.md", type: "file", sha: `${COMMIT}:README.md`, size: 7 },
        { name: "deep", type: "dir", size: 0 },
        { name: "src", type: "dir", size: 0 },
        { name: "util.js", type: "file", sha: `${COMMIT}:src/lib/util.js`, size: 20 },
        { name: "wit", type: "dir", size: 0 },
    ]);
    const linked = JSON.parse(await call("list", { name: "demo", commit: COMMIT, path: "wit/deps/lib" }));
    assert.deepEqual(linked, [{ name: "util.js", type: "file", sha: `${COMMIT}:src/lib/util.js`, size: 20 }]);
    await assert.rejects(call("list", { name: "demo", commit: COMMIT, path: "README.md" }), /not a directory/);
    await assert.rejects(call("list", { name: "demo", commit: COMMIT, path: "missing" }), /missing not found/);
});

test("read returns file text through links and long names", async () => {
    assert.equal(await call("read", { name: "demo", commit: COMMIT, path: "README.md" }), "# Demo\n");
    assert.equal(await call("read", { name: "demo", commit: COMMIT, path: "wit/deps/lib/util.js" }), "export const x = 1;\n");
    assert.equal(await call("read", { name: "demo", commit: COMMIT, path: "util.js" }), "export const x = 1;\n");
    assert.equal(await call("read", { name: "demo", commit: COMMIT, path: LONG }), "long\n");
    await assert.rejects(call("read", { name: "demo", commit: COMMIT, path: "src" }), /is a directory/);
    await assert.rejects(call("read", { name: "demo", commit: COMMIT, path: "escape/passwd" }), /not found/);
    await assert.rejects(call("read", { name: "demo", commit: COMMIT, path: "../x" }), /escapes the archive root/);
});

test("list and read refuse a republished example", async () => {
    index[0].commit = "f".repeat(40);
    await assert.rejects(call("read", { name: "demo", commit: COMMIT, path: "README.md" }), /demo was republished/);
});

test("bad methods, names, and HTTP failures are errors", async () => {
    await assert.rejects(call("delete", { name: "demo" }), /unknown method/);
    await assert.rejects(call("resolve", { name: "../demo" }), /invalid example name/);
    await assert.rejects(call("list", { name: "demo", path: "" }), /missing 'commit' param/);
    process.env.OBELISK_VERSION = "v9.9.9";
    await assert.rejects(call("resolve", { name: "demo" }), /GET https:\/\/docs.test\/docs\/v9.9.9\/examples.json: HTTP 404/);
});
