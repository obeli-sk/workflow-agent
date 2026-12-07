import { test } from "node:test";
import assert from "node:assert/strict";
import { Vfs } from "../../../../../src/vendor/just-bash/src/fs.js";
import { mount } from "../../../../../src/vendor/just-bash/src/obelisk-web.js";

// A fake `apps.request` serving fixtures keyed by `[method, paramsJson]`.
function fakeRequest(fixtures) {
    const calls = [];
    const request = (method, paramsJson) => {
        const key = JSON.stringify([method, paramsJson]);
        calls.push(key);
        if (!(key in fixtures)) throw `no fixture for ${key}`;
        return fixtures[key];
    };
    return { calls, request };
}

const COMMIT = "0123456789abcdef0123456789abcdef01234567";

function resolveArgs() {
    return JSON.stringify(["resolve", JSON.stringify({ name: "demo" })]);
}

function args(method, path) {
    return JSON.stringify([method, JSON.stringify({ name: "demo", commit: COMMIT, path })]);
}

test("lists and reads through the transport, lazily, pinning the commit on first use", () => {
    const remote = fakeRequest({
        [resolveArgs()]: COMMIT,
        [args("list", "")]: JSON.stringify([
            { name: "src", type: "dir" },
            { name: "README.md", type: "file", sha: `${COMMIT}:README.md`, size: 5 },
        ]),
        // Deliberately not valid JSON to guard the regression where the
        // transport re-parsed the body.
        [args("read", "README.md")]: "# Demo\nnot json {",
    });
    const fs = new Vfs();
    // A fresh object per test: `mount` writes `commit` onto it in place.
    const app = { name: "demo" };
    mount(fs, remote.request, "/workspace/examples/demo", app);

    assert.equal(remote.calls.length, 0, "mounting itself makes no network call");
    assert.equal(app.commit, undefined, "mounting itself must not resolve the commit");

    assert.deepEqual(fs.readdir("/workspace/examples/demo"), ["README.md", "src"]);
    assert.equal(app.commit, COMMIT, "the commit pins onto the shared app object");
    assert.deepEqual(fs.lazyFileRef("/workspace/examples/demo/README.md"), {
        digest: `${COMMIT}:README.md`,
        size: 5,
    });
    assert.equal(fs.readFile("/workspace/examples/demo/README.md"), "# Demo\nnot json {");

    // The commit resolves exactly once, even across the list and the read.
    assert.equal(remote.calls.filter((key) => key.startsWith('["resolve"')).length, 1);
});

test("an unknown entry type fails the listing silently, like any other list() error", () => {
    // fs.js's _ensureExpanded swallows a throwing provider.list() (marks the
    // directory expanded with no children, never retries) rather than
    // propagating. The directory lists empty rather than raising through readdir.
    const remote = fakeRequest({
        [resolveArgs()]: COMMIT,
        [args("list", "")]: JSON.stringify([{ name: "weird", type: "symlink" }]),
    });
    const fs = new Vfs();
    mount(fs, remote.request, "/workspace/examples/demo", { name: "demo" });
    assert.deepEqual(fs.readdir("/workspace/examples/demo"), []);
});
