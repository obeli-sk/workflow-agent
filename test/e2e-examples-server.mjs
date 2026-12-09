// Local stand-in for the example repos the website publishes, read by
// activity/example-mounts.js. Usage: node e2e-examples-server.mjs name=DIR...
// Serves each DIR's files (symlinks listed as links) under a fixed fake commit:
//   GET /docs/:version/examples.json      -> [{name, repo, ref, commit}]
//   GET /examples/:name/:commit.json      -> [{path, size} | {path, link}]
//   GET /examples/:name/:commit/:path...  -> the file
// Listens on a free port and prints it.

import { createHash } from "node:crypto";
import { lstatSync, readdirSync, readFileSync, readlinkSync } from "node:fs";
import { createServer } from "node:http";
import { join } from "node:path";

function listing(root, rel = "", out = []) {
    for (const name of readdirSync(join(root, rel)).sort()) {
        const path = rel ? `${rel}/${name}` : name;
        const stat = lstatSync(join(root, path));
        if (stat.isDirectory()) listing(root, path, out);
        else if (stat.isSymbolicLink()) out.push({ path, link: readlinkSync(join(root, path)) });
        else if (stat.isFile()) out.push({ path, size: stat.size });
    }
    return out;
}

const repos = new Map(
    process.argv.slice(2).map((spec) => {
        const at = spec.indexOf("=");
        const name = spec.slice(0, at);
        const dir = spec.slice(at + 1);
        return [name, { dir, commit: createHash("sha1").update(name).digest("hex"), entries: listing(dir) }];
    }),
);
const index = JSON.stringify(
    [...repos].map(([name, { commit }]) => ({ name, repo: `obeli-sk/${name}`, ref: "main", commit })),
);

function send(res, status, body, type = "text/plain; charset=utf-8") {
    res.writeHead(status, { "content-type": type });
    res.end(body);
}

const server = createServer((req, res) => {
    const path = decodeURIComponent(new URL(req.url, "http://x").pathname);
    if (req.method !== "GET") return send(res, 405, "GET only");
    if (/^\/docs\/[^/]+\/examples\.json$/.test(path)) return send(res, 200, index, "application/json");
    const match = /^\/examples\/([^/]+)\/([0-9a-f]{40})(\.json|\/(.+))$/.exec(path);
    const repo = match && repos.get(match[1]);
    if (!repo || repo.commit !== match[2]) return send(res, 404, "not found");
    if (match[3] === ".json") return send(res, 200, JSON.stringify(repo.entries), "application/json");
    const file = repo.entries.find((entry) => entry.path === match[4] && entry.size !== undefined);
    if (!file) return send(res, 404, "not found");
    send(res, 200, readFileSync(join(repo.dir, file.path)));
});
server.listen(0, "127.0.0.1", () => console.log(`fake examples listening on ${server.address().port}`));
