// Lazily-mounted remote directory tree (an example repo published as a
// tarball next to the Obelisk docs), surfaced as an ordinary VFS folder via
// `fs.registerWebMount` (src/vendor/just-bash/src/fs.js). One deployed
// activity backs every mount (uniform stateless-transport signature):
//
//   func(method: string, params-json: string) -> result<string, string>
//
// Which example a given mount browses is carried in params-json (`app.name`),
// not baked into the activity, so a session can mount as many examples as its
// APPS_JSON registry lists:
//
//   "resolve" -> params {name}, result the commit the published tarball was
//             cut from (a plain string result).
//   "list" -> params {name, commit, path: remotePath}, result a JSON
//             array of {name, type: "file"|"dir", sha, size} entries.
//   "read" -> params {name, commit, path: remotePath}, result the file's
//             text (not JSON - a plain string result).
//
// The website can republish an example mid-session. The first `list`/`read`
// call resolves the commit and caches it onto `app.commit`; the activity
// refuses later calls once the published commit differs, so the session never
// mixes two versions of a tree. The `mount` listing reads the same object.
//
// `request(method, paramsJson) -> string` is the statically imported
// `obelisk-agent:mounts/apps.request` (throws a string on error).

// `app` is `{name}` (extra fields are ignored); mutated in place with
// `commit` once resolved, so callers holding the same object (e.g. the app
// registry backing the `mount` listing) see it too.
export function mount(fs, request, mountDir, app) {
    const provider = {
        list(remotePath) {
            const body = call(request, "list", remotePath, app);
            let entries;
            try {
                entries = JSON.parse(body);
            } catch (error) {
                throw `list did not return JSON: ${error.message}`;
            }
            if (!Array.isArray(entries)) throw "list did not return a JSON array";
            return entries.map(parseEntry);
        },
        read(remotePath) {
            return call(request, "read", remotePath, app);
        },
    };
    fs.registerWebMount(mountDir.replace(/\/+$/, ""), "", provider);
}

function call(request, method, remotePath, app) {
    const commit = pinnedCommit(request, app);
    return request(method, JSON.stringify({ name: app.name, commit, path: remotePath }));
}

function pinnedCommit(request, app) {
    if (app.commit) return app.commit;
    const commit = request("resolve", JSON.stringify({ name: app.name }));
    if (typeof commit !== "string" || !/^[0-9a-f]{40}$/i.test(commit)) {
        throw `could not resolve example ${app.name} to a commit`;
    }
    app.commit = commit;
    return commit;
}

function parseEntry(entry) {
    const name = entry?.name;
    if (typeof name !== "string" || !name || name.includes("/")) {
        throw "mount entry has no usable name";
    }
    if (entry?.type === "dir") return { name, kind: "dir" };
    if (entry?.type === "file") {
        const size = typeof entry.size === "number" ? entry.size : 0;
        if (typeof entry.sha !== "string" || !entry.sha) throw `mount file ${name} has no content digest`;
        return { name, kind: "file", digest: entry.sha, size };
    }
    throw `mount entry ${name} has unknown type ${JSON.stringify(entry?.type)}`;
}
