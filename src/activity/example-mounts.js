// obelisk-agent:mounts/apps.request:
//   func(method: string, params-json: string) -> result<string, string>
//
// The transport behind every lazily-mounted example repo in the session VFS
// (see src/vendor/just-bash/src/obelisk-web.js). The website publishes the
// text files of each example repo once per commit, and names the commit each
// Obelisk version uses (EXAMPLES_URL defaults to https://obeli.sk, a local mock
// in e2e; OBELISK_VERSION to `latest`):
//
//   ${EXAMPLES_URL}/docs/${OBELISK_VERSION}/examples.json  [{name, repo, ref, commit}]
//   ${EXAMPLES_URL}/examples/<name>/<commit>.json          [{path, size} | {path, link}]
//   ${EXAMPLES_URL}/examples/<name>/<commit>/<path>        the file
//
// Two methods:
//
//   tree  params { name }               -> JSON { commit, entries } (the listing above)
//   read  params { name, commit, path } -> the file's text; `path` names a published
//                                          file, symlinks already resolved by the caller
//
// URLs under a commit never change, so a session that pinned a commit keeps
// reading the same tree even after the website moves to a newer one.
// Any HTTP or transport failure becomes the err arm (a throw).

const NAME = /^[a-z0-9][a-z0-9._-]*$/;
const COMMIT = /^[0-9a-f]{40}$/;

export default async function exampleMounts(method, paramsJson) {
    const m = typeof method === "string" ? method.trim() : "";
    if (m !== "tree" && m !== "read") throw `unknown method '${m}'`;
    const params = parseParams(paramsJson);
    const name = requiredParam(params, "name");
    if (!NAME.test(name)) throw `invalid example name '${name}'`;
    if (m === "tree") {
        const commit = commitOf(await fetchJson(`${siteUrl()}/docs/${version()}/examples.json`), name);
        const entries = await fetchJson(`${siteUrl()}/examples/${name}/${commit}.json`);
        if (!Array.isArray(entries)) throw `the listing of ${name} is not a JSON array`;
        return JSON.stringify({ commit, entries });
    }
    const commit = requiredParam(params, "commit");
    if (!COMMIT.test(commit)) throw `invalid commit '${commit}'`;
    const path = requiredParam(params, "path");
    const segments = path.split("/");
    if (segments.some((s) => s === "" || s === "." || s === "..")) throw `invalid path '${path}'`;
    const url = `${siteUrl()}/examples/${name}/${commit}/${segments.map(encodeURIComponent).join("/")}`;
    return new TextDecoder().decode(await fetchBytes(url));
}

function siteUrl() {
    return (process.env["EXAMPLES_URL"] ?? "").trim().replace(/\/+$/, "") || "https://obeli.sk";
}

function version() {
    const v = (process.env["OBELISK_VERSION"] ?? "").trim() || "latest";
    if (!/^[A-Za-z0-9._-]+$/.test(v)) throw `invalid OBELISK_VERSION '${v}'`;
    return v;
}

function commitOf(index, name) {
    if (!Array.isArray(index)) throw "examples.json is not a JSON array";
    const entry = index.find((e) => e?.name === name);
    if (!entry) {
        const names = index.map((e) => e?.name).filter((n) => typeof n === "string");
        throw `Obelisk ${version()} publishes no example '${name}' (available: ${names.join(", ") || "none"})`;
    }
    if (typeof entry.commit !== "string" || !COMMIT.test(entry.commit)) throw `examples.json has no commit for '${name}'`;
    return entry.commit;
}

async function fetchJson(url) {
    const text = new TextDecoder().decode(await fetchBytes(url));
    try {
        return JSON.parse(text);
    } catch (e) {
        throw `GET ${url}: not JSON: ${String(e)}`;
    }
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
