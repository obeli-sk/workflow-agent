// Local stand-in for the example tarballs the website publishes, read by
// activity/example-mounts.js. Usage: node e2e-examples-server.mjs name=DIR...
// Packs each DIR with tar and serves, for every docs version,
//   GET /docs/:version/examples.json  -> [{name, repo, ref, commit}]
//   GET /docs/:version/:name.tar.gz   -> the packed DIR
// Listens on a free port and prints it.

import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { createServer } from "node:http";

const archives = new Map(
    process.argv.slice(2).map((spec) => {
        const at = spec.indexOf("=");
        const name = spec.slice(0, at);
        const dir = spec.slice(at + 1);
        return [name, execFileSync("tar", ["-czf", "-", "-C", dir, "."], { maxBuffer: 64 << 20 })];
    }),
);
const index = JSON.stringify(
    [...archives.keys()].map((name) => ({
        name,
        repo: `obeli-sk/${name}`,
        ref: "main",
        commit: createHash("sha1").update(name).digest("hex"),
    })),
);

const server = createServer((req, res) => {
    const match = /^\/docs\/[^/]+\/([^/]+)$/.exec(new URL(req.url, "http://x").pathname);
    const file = match?.[1];
    if (req.method === "GET" && file === "examples.json") {
        res.writeHead(200, { "content-type": "application/json" });
        res.end(index);
    } else if (req.method === "GET" && file?.endsWith(".tar.gz") && archives.has(file.slice(0, -7))) {
        res.writeHead(200, { "content-type": "application/gzip" });
        res.end(archives.get(file.slice(0, -7)));
    } else {
        res.writeHead(404);
        res.end("not found");
    }
});
server.listen(0, "127.0.0.1", () => console.log(`fake examples listening on ${server.address().port}`));
