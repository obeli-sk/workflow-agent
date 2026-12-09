// Lazily-mounted remote directory tree (an example repo whose text files the
// website publishes per commit), surfaced as an ordinary VFS folder via
// `fs.registerWebMount` (src/vendor/just-bash/src/fs.js). One deployed
// activity backs every mount (uniform stateless-transport signature):
//
//   func(method: string, params-json: string) -> result<string, string>
//
// Which example a given mount browses is carried in params-json (`app.name`),
// not baked into the activity, so a session can mount as many examples as its
// APPS_JSON registry lists:
//
//   "tree" -> params {name}, result JSON {commit, entries}: the commit the
//             Obelisk version publishes and every file in it, as
//             {path, size} or {path, link} for symlinks.
//   "read" -> params {name, commit, path}, result the file's text (not
//             JSON - a plain string result); `path` is a published file.
//
// The first access fetches the tree once; directory listings are then answered
// locally (`localList`, so they cost no fetch budget) and only file contents
// are fetched, each once. The commit is cached onto `app.commit`, so the
// `mount` listing (reading the same object) shows it, and every read names it:
// files under a commit never change, so the session keeps one consistent tree.
//
// `request(method, paramsJson) -> string` is the statically imported
// `obelisk-agent:mounts/apps.request` (throws a string on error).

const MAX_LINK_HOPS = 10;

// `app` is `{name}` (extra fields are ignored); mutated in place with
// `commit` once resolved, so callers holding the same object (e.g. the app
// registry backing the `mount` listing) see it too.
export function mount(fs, request, mountDir, app) {
    let tree = null;
    const load = () => {
        if (!tree) tree = fetchTree(request, app);
        return tree;
    };
    const provider = {
        localList: true,
        list(remotePath) {
            return list(load(), app.commit, remotePath);
        },
        read(remotePath) {
            const t = load();
            const real = resolve(t, normalize(remotePath));
            if (real === null || !t.files.has(real)) throw `${remotePath} not found`;
            return request("read", JSON.stringify({ name: app.name, commit: app.commit, path: real }));
        },
    };
    fs.registerWebMount(mountDir.replace(/\/+$/, ""), "", provider);
}

function fetchTree(request, app) {
    let parsed;
    try {
        parsed = JSON.parse(request("tree", JSON.stringify({ name: app.name })));
    } catch (error) {
        if (typeof error === "string") throw error;
        throw `tree did not return JSON: ${error.message}`;
    }
    if (typeof parsed?.commit !== "string" || !/^[0-9a-f]{40}$/.test(parsed.commit)) {
        throw `could not resolve example ${app.name} to a commit`;
    }
    if (!Array.isArray(parsed.entries)) throw `example ${app.name} has no file listing`;
    // files: path -> size; links: path -> target; children: dir -> Set of names.
    const tree = { files: new Map(), links: new Map(), children: new Map([["", new Set()]]) };
    const addParents = (path) => {
        let dir = "";
        for (const segment of path.split("/").slice(0, -1)) {
            const child = dir ? `${dir}/${segment}` : segment;
            tree.children.get(dir).add(segment);
            if (!tree.children.has(child)) tree.children.set(child, new Set());
            dir = child;
        }
        tree.children.get(dir).add(path.slice(path.lastIndexOf("/") + 1));
    };
    for (const entry of parsed.entries) {
        let path;
        try {
            path = normalize(entry?.path ?? "");
        } catch {
            continue;
        }
        if (!path || tree.children.has(path)) continue;
        if (typeof entry.link === "string") tree.links.set(path, entry.link);
        else if (typeof entry.size === "number") tree.files.set(path, entry.size);
        else continue;
        addParents(path);
    }
    app.commit = parsed.commit;
    return tree;
}

// The real (link-free) path of `path`, or null when nothing exists there or a
// link leaves the tree.
function resolve(tree, path, hops = 0) {
    if (hops > MAX_LINK_HOPS) return null;
    let base = "";
    for (const segment of path.split("/")) {
        if (!segment) continue;
        const candidate = base ? `${base}/${segment}` : segment;
        const target = tree.links.get(candidate);
        if (target !== undefined) {
            let joined;
            try {
                if (target.startsWith("/")) return null;
                joined = normalize(base ? `${base}/${target}` : target);
            } catch {
                return null;
            }
            const real = resolve(tree, joined, hops + 1);
            if (real === null) return null;
            base = real;
        } else if (tree.files.has(candidate) || tree.children.has(candidate)) base = candidate;
        else return null;
    }
    return base;
}

function list(tree, commit, remotePath) {
    const dir = resolve(tree, normalize(remotePath));
    if (dir === null) throw `${remotePath || "/"} not found`;
    const names = tree.children.get(dir);
    if (!names) throw `${remotePath} is not a directory`;
    const out = [];
    for (const name of [...names].sort()) {
        const real = resolve(tree, dir ? `${dir}/${name}` : name);
        if (real === null) continue; // broken link
        if (tree.children.has(real)) out.push({ name, kind: "dir" });
        else out.push({ name, kind: "file", digest: `${commit}:${real}`, size: tree.files.get(real) });
    }
    return out;
}

function normalize(path) {
    const out = [];
    for (const segment of String(path).split("/")) {
        if (!segment || segment === ".") continue;
        if (segment === "..") {
            if (out.length === 0) throw `${path}: escapes the repo root`;
            out.pop();
        } else out.push(segment);
    }
    return out.join("/");
}
