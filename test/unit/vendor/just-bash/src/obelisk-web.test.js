import { test } from "node:test";
import assert from "node:assert/strict";
import { Vfs } from "../../../../../src/vendor/just-bash/src/fs.js";
import { mount } from "../../../../../src/vendor/just-bash/src/obelisk-web.js";

const COMMIT = "0123456789abcdef0123456789abcdef01234567";

// A fake `apps.request` serving one example: `tree` returns `entries`, `read` the matching `files` body.
function fakeRequest(entries, files) {
    const calls = [];
    const request = (method, paramsJson) => {
        const params = JSON.parse(paramsJson);
        calls.push(method === "tree" ? "tree" : `read ${params.path}`);
        assert.equal(params.name, "demo");
        if (method === "tree") return JSON.stringify({ commit: COMMIT, entries });
        assert.equal(method, "read");
        assert.equal(params.commit, COMMIT);
        if (!(params.path in files)) throw `${params.path}: HTTP 404`;
        return files[params.path];
    };
    return { calls, request };
}

const ENTRIES = [
    { path: "README.md", size: 17 },
    { path: "src/lib/util.js", size: 20 },
    { path: "util.js", link: "src/lib/util.js" },
    { path: "wit/deps/lib", link: "../../src/lib" },
    { path: "escape", link: "../../etc" },
    { path: "loop", link: "loop" },
];
const FILES = {
    // Deliberately not valid JSON: the body is returned as-is.
    "README.md": "# Demo\nnot json {",
    "src/lib/util.js": "export const x = 1;\n",
};

function mounted() {
    const remote = fakeRequest(ENTRIES, FILES);
    const fs = new Vfs();
    const app = { name: "demo", description: "" };
    mount(fs, remote.request, "/workspace/examples/demo", app);
    return { fs, app, remote };
}

test("fetches the tree once, lists locally, and reads each file once", () => {
    const { fs, app, remote } = mounted();
    assert.deepEqual(remote.calls, [], "mounting fetches nothing");
    assert.equal(app.commit, undefined);

    assert.deepEqual(fs.readdir("/workspace/examples/demo"), ["README.md", "src", "util.js", "wit"]);
    assert.equal(app.commit, COMMIT);
    assert.ok(fs.isDir("/workspace/examples/demo/src/lib"));
    assert.deepEqual(fs.readdir("/workspace/examples/demo/wit/deps/lib"), ["util.js"]);
    assert.deepEqual(remote.calls, ["tree"]);

    assert.equal(fs.readFile("/workspace/examples/demo/README.md"), "# Demo\nnot json {");
    assert.equal(fs.readFile("/workspace/examples/demo/README.md"), "# Demo\nnot json {");
    // Links resolve to the published file before the read.
    assert.equal(fs.readFile("/workspace/examples/demo/wit/deps/lib/util.js"), "export const x = 1;\n");
    assert.equal(fs.readFile("/workspace/examples/demo/util.js"), "export const x = 1;\n");
    assert.deepEqual(remote.calls, ["tree", "read README.md", "read src/lib/util.js", "read src/lib/util.js"]);
});

test("links leaving the repo or looping are dropped from listings", () => {
    const { fs } = mounted();
    assert.ok(!fs.exists("/workspace/examples/demo/escape"));
    assert.ok(!fs.exists("/workspace/examples/demo/loop"));
});

test("listings do not spend the fetch budget, reads do", () => {
    const { fs } = mounted();
    fs.setFetchBudget({ lists: 0, reads: 1 });
    assert.equal(fs.readdir("/workspace/examples/demo/src/lib").length, 1);
    assert.equal(fs.readFile("/workspace/examples/demo/README.md"), "# Demo\nnot json {");
    assert.throws(() => fs.readFile("/workspace/examples/demo/util.js"), /network mount limit reached/);
});

test("a failed tree leaves the mount empty and unpinned", () => {
    const fs = new Vfs();
    const app = { name: "demo" };
    mount(fs, () => { throw "GET https://obeli.sk/docs/latest/examples.json: HTTP 404"; }, "/workspace/examples/demo", app);
    assert.deepEqual(fs.readdir("/workspace/examples/demo"), []);
    assert.equal(app.commit, undefined);
});
