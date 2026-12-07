// obelisk-agent:mounts/apps.request:
//   func(method: string, params-json: string) -> result<string, string>
//
// The transport behind every lazily-mounted example repo in the session VFS
// (see src/vendor/just-bash/src/obelisk-web.js). The website publishes each
// example repo as a text-only tarball next to the docs of every Obelisk
// version: `${EXAMPLES_URL}/${OBELISK_VERSION}/<name>.tar.gz`, with
// `examples.json` beside them naming the commit each was cut from
// (`[{name, repo, ref, commit}]`). EXAMPLES_URL defaults to
// https://obeli.sk/docs (a local mock in e2e), OBELISK_VERSION to `latest`.
// Three methods:
//
//   resolve  params { name }               -> the commit the tarball was cut from
//   list     params { name, commit, path } -> JSON array of { name, type: "file"|"dir", sha, size }
//   read     params { name, commit, path } -> the file's text
//
// `list`/`read` fetch the index alongside the tarball and fail if the commit
// moved, so a session keeps seeing the tree it first listed. Each call
// downloads and unpacks the whole tarball: they are a few hundred KB.
//
// Symlinks inside the archive are followed (a link to a directory lists as
// "dir", to a file as "file"); a link leaving the archive is broken.
// Any HTTP or transport failure becomes the err arm (a throw).

import { gunzip } from "../shared/inflate.js";

const NAME = /^[a-z0-9][a-z0-9._-]*$/;
const COMMIT = /^[0-9a-f]{40}$/;
const MAX_LINK_HOPS = 10;

export default async function exampleMounts(method, paramsJson) {
    const m = typeof method === "string" ? method.trim() : "";
    if (m !== "list" && m !== "read" && m !== "resolve") throw `unknown method '${m}'`;
    const params = parseParams(paramsJson);
    const name = requiredParam(params, "name");
    if (!NAME.test(name)) throw `invalid example name '${name}'`;
    if (m === "resolve") return commitOf(await fetchIndex(), name);
    const commit = requiredParam(params, "commit");
    const [index, archive] = await Promise.all([fetchIndex(), fetchBytes(`${baseUrl()}/${name}.tar.gz`)]);
    const current = commitOf(index, name);
    if (current !== commit) throw `${name} was republished (${commit} -> ${current}); start a new session to read it`;
    const tree = parseTar(gunzip(archive));
    const path = typeof params.path === "string" ? normalize(params.path) : "";
    if (m === "list") return JSON.stringify(list(tree, commit, path));
    return read(tree, path);
}

function baseUrl() {
    const docs = (process.env["EXAMPLES_URL"] ?? "").trim().replace(/\/+$/, "") || "https://obeli.sk/docs";
    const version = (process.env["OBELISK_VERSION"] ?? "").trim() || "latest";
    if (!/^[A-Za-z0-9._-]+$/.test(version)) throw `invalid OBELISK_VERSION '${version}'`;
    return `${docs}/${version}`;
}

async function fetchIndex() {
    const bytes = await fetchBytes(`${baseUrl()}/examples.json`);
    let index;
    try {
        index = JSON.parse(new TextDecoder().decode(bytes));
    } catch (e) {
        throw `examples.json is not JSON: ${String(e)}`;
    }
    if (!Array.isArray(index)) throw "examples.json is not a JSON array";
    return index;
}

function commitOf(index, name) {
    const entry = index.find((e) => e?.name === name);
    if (!entry) {
        const names = index.map((e) => e?.name).filter((n) => typeof n === "string");
        throw `${baseUrl()} publishes no example '${name}' (available: ${names.join(", ") || "none"})`;
    }
    if (typeof entry.commit !== "string" || !COMMIT.test(entry.commit)) throw `examples.json has no commit for '${name}'`;
    return entry.commit;
}

async function fetchBytes(url) {
    let res;
    try {
        res = await fetch(url);
    } catch (e) {
        throw `GET ${url}: ${String(e)}`;
    }
    if (!res.ok) throw `GET ${url}: HTTP ${res.status}`;
    return new Uint8Array(await res.arrayBuffer());
}

// ----- tar -----

// Map of archive path (no leading `./`, no trailing `/`) to
// { type: "file", data } | { type: "dir" } | { type: "link", target },
// plus `children`: directory path -> Set of entry names ("" is the root).
function parseTar(bytes) {
    const entries = new Map();
    const children = new Map([["", new Set()]]);
    const addDir = (path) => {
        if (path === "" || children.has(path)) return;
        const parent = dirname(path);
        addDir(parent);
        children.get(parent).add(basename(path));
        children.set(path, new Set());
        entries.set(path, { type: "dir" });
    };
    const add = (path, entry) => {
        if (entry.type === "dir") return addDir(path);
        const parent = dirname(path);
        addDir(parent);
        children.get(parent).add(basename(path));
        entries.set(path, entry);
    };
    let pos = 0;
    let longName = null;
    let longLink = null;
    let pax = {};
    while (pos + 512 <= bytes.length) {
        const header = bytes.subarray(pos, pos + 512);
        if (header.every((b) => b === 0)) break;
        const size = octal(header, 124, 12);
        const type = String.fromCharCode(header[156] || 48);
        const data = bytes.subarray(pos + 512, pos + 512 + size);
        if (data.length < size) throw "tar: truncated entry";
        pos += 512 + Math.ceil(size / 512) * 512;
        if (type === "L") {
            longName = cString(data, 0, data.length);
            continue;
        }
        if (type === "K") {
            longLink = cString(data, 0, data.length);
            continue;
        }
        if (type === "x") {
            pax = parsePax(data);
            continue;
        }
        if (type === "g") continue;
        let name = pax.path ?? longName ?? cString(header, 0, 100);
        if (pax.path === undefined && longName === null && header[257] === 0x75 /* ustar */) {
            const prefix = cString(header, 345, 155);
            if (prefix) name = `${prefix}/${name}`;
        }
        const linkName = pax.linkpath ?? longLink ?? cString(header, 157, 100);
        longName = longLink = null;
        pax = {};
        const path = normalize(name);
        if (path === "") continue;
        if (type === "5") add(path, { type: "dir" });
        else if (type === "2") add(path, { type: "link", target: linkName });
        else if (type === "1") {
            const target = entries.get(normalize(linkName));
            if (target?.type === "file") add(path, target);
        } else if (type === "0" || type === "7") add(path, { type: "file", data });
    }
    return { entries, children };
}

function octal(buf, offset, length) {
    const text = cString(buf, offset, length).trim();
    const value = text ? parseInt(text, 8) : 0;
    if (!Number.isFinite(value) || value < 0) throw "tar: bad size field";
    return value;
}

function cString(buf, offset, length) {
    const slice = buf.subarray(offset, offset + length);
    const end = slice.indexOf(0);
    return new TextDecoder().decode(end === -1 ? slice : slice.subarray(0, end));
}

// pax extended header: records of "<len> <key>=<value>\n".
function parsePax(data) {
    const text = new TextDecoder().decode(data);
    const out = {};
    for (const line of text.split("\n")) {
        const match = /^\d+ ([^=]+)=(.*)$/.exec(line);
        if (match) out[match[1]] = match[2];
    }
    return out;
}

// ----- tree lookups -----

// The real (link-free) path of `path`, or null when nothing exists there.
function resolve(tree, path, hops = 0) {
    if (hops > MAX_LINK_HOPS) throw `${path || "/"}: too many symlink hops`;
    let base = "";
    for (const segment of path.split("/")) {
        if (!segment) continue;
        const candidate = base ? `${base}/${segment}` : segment;
        const entry = tree.entries.get(candidate);
        if (!entry) return null;
        if (entry.type === "link") {
            let target;
            try {
                target = joinFrom(base, entry.target);
            } catch {
                return null;
            }
            const real = resolve(tree, target, hops + 1);
            if (real === null) return null;
            base = real;
        } else base = candidate;
    }
    return base;
}

function digest(commit, realPath) {
    return `${commit}:${realPath}`;
}

function list(tree, commit, path) {
    const dir = resolve(tree, path);
    if (dir === null) throw `${path || "/"} not found`;
    const names = tree.children.get(dir);
    if (!names) throw `${path} is not a directory`;
    const out = [];
    for (const name of [...names].sort()) {
        const childPath = dir ? `${dir}/${name}` : name;
        const real = resolve(tree, childPath);
        if (real === null) continue; // broken link
        if (tree.children.has(real)) out.push({ name, type: "dir", size: 0 });
        else out.push({ name, type: "file", sha: digest(commit, real), size: tree.entries.get(real).data.length });
    }
    return out;
}

function read(tree, path) {
    if (!path) throw "read requires a file path";
    const real = resolve(tree, path);
    if (real === null) throw `${path} not found`;
    const entry = tree.entries.get(real);
    if (entry?.type !== "file") throw `${path} is a directory`;
    return new TextDecoder().decode(entry.data);
}

// ----- paths -----

function normalize(path) {
    const out = [];
    for (const segment of String(path).split("/")) {
        if (!segment || segment === ".") continue;
        if (segment === "..") {
            if (out.length === 0) throw `${path}: escapes the archive root`;
            out.pop();
        } else out.push(segment);
    }
    return out.join("/");
}

function joinFrom(base, target) {
    if (target.startsWith("/")) throw `${target}: absolute link`;
    return normalize(base ? `${base}/${target}` : target);
}

function dirname(path) {
    const i = path.lastIndexOf("/");
    return i === -1 ? "" : path.slice(0, i);
}

function basename(path) {
    return path.slice(path.lastIndexOf("/") + 1);
}

function parseParams(paramsJson) {
    try {
        const parsed = JSON.parse(typeof paramsJson === "string" ? paramsJson : "{}");
        return parsed && typeof parsed === "object" ? parsed : {};
    } catch (e) {
        throw `params-json is not JSON: ${String(e)}`;
    }
}

function requiredParam(params, key) {
    const value = params[key];
    if (typeof value !== "string" || !value) throw `missing '${key}' param`;
    return value;
}
