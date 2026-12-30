import { thinProject, verifyPackages } from "./provider-packages.mjs";
import { sensitiveInput } from "./ai-checkout.mjs";
import { inside } from "./app-kit.mjs";
import { projectPlan, readToml } from './app-plan.mjs';
import { auditInput, reviewFiles, nonSource, testSource, fileLimit } from "./ai-audit.mjs";
export function reviewBatch(input) {
    return reviewFiles(input, 10000);
}
// The CLI runs in process. A browser keeps a single module worker for the
// duration of this scan. No project source is evaluated, imported or uploaded.
function reviewer(signal) {
    let worker;
    if (typeof Worker !== "undefined" && !import.meta.url?.startsWith("data:")) {
        try {
            worker = new Worker(new URL("./audit-worker.mjs", import.meta.url), { type: "module", name: "PsiDE project review" });
        }
        catch { /* Module workers unavailable in this browser. */ }
    }
    const close = () => { worker?.terminate(); worker = undefined; };
    const run = async (input) => {
        signal?.throwIfAborted();
        if (!worker)
            return reviewBatch(input);
        const active = worker;
        return new Promise((resolve, reject) => {
            const timer = setTimeout(() => {
                clear();
                reject(Error("The source review timed out. Run psidk audit in a terminal to check this project."));
            }, 15000);
            const cancel = () => { clear(); reject(signal?.reason); };
            const clear = () => {
                clearTimeout(timer);
                signal?.removeEventListener("abort", cancel);
                active.onmessage = active.onerror = null;
            };
            signal?.addEventListener("abort", cancel, { once: true });
            active.onmessage = (event) => { clear(); resolve(event.data); };
            active.onerror = event => {
                event.preventDefault();
                clear();
                close();
                try {
                    resolve(reviewBatch(input));
                }
                catch (error) {
                    reject(error);
                }
            };
            try {
                active.postMessage({ project: input });
            }
            catch (error) {
                clear();
                reject(error);
            }
        });
    };
    return { run, close };
}
// An empty baseline asks what would be flagged if the entire project were
// proposed now. Keep the complete tree for role resolution, but never pass
// app.toml as a *changed* path (that would expand the scope of each batch).
export async function auditProject(tree, options = {}) {
    const { signal, progress } = options;
    signal?.throwIfAborted();
    const manifest = tree.get("app.toml");
    if (!manifest || manifest.length > 128 * 1024)
        throw Error("Choose a project with app.toml at its root (up to 128 KiB).");
    // On a fresh checkout, report the missing export and how to restore
    // it before the planner tries to open a Cargo file in that export.
    await verifyPackages(tree);
    const {app} = projectPlan(tree);
    const source = thinProject(tree);
    const review = await copies(tree, source, app, signal);
    const files = [...source.keys()].filter(path => path !== "app.toml").sort();
    const result = {
        count: 0, checked: 0, skipped: 0, warnings: 0, blocking: 0, omitted: 0, findings: [],
        mode: options.migrate === true ? "migration" : "development",
    };
    result.checked = review.checked;
    result.findings = review.findings;
    result.count = review.findings.length;
    if (options.release) {
        const release = auditRelease(options.release);
        result.findings.push(...release.findings);
        result.checked += release.checked;
        result.count += release.count;
    }
    const base = new Map();
    const { run, close } = reviewer(signal);
    try {
        for (let i = 0; i < files.length;) {
            signal?.throwIfAborted();
            const start = i;
            let size = 0;
            // Respect the worker's 4 MiB and 64-file caps without losing files
            // just because the project is larger than a single agent edit.
            while (i < files.length && i - start < 64) {
                const bytes = tree.get(files[i]).length;
                if (i > start && size + bytes > 4 * 1024 * 1024)
                    break;
                size += bytes;
                i++;
            }
            const input = auditInput(base, tree, files.slice(start, i), options.migrate);
            if (!input.files.length) {
                result.skipped += input.skipped;
                continue;
            }
            const batch = await run(input);
            result.count += batch.count;
            result.blocking += batch.blocking;
            result.checked += batch.checked;
            result.skipped += batch.skipped;
            result.findings.push(...batch.findings);
            if (result.findings.length > 10000) {
                result.findings.sort(order);
                result.findings.length = 10000;
            }
            progress?.(result.checked, result.skipped);
        }
        signal?.throwIfAborted();
        result.findings.sort(order);
        result.findings.length = Math.min(result.findings.length, 10000);
        result.warnings = result.count - result.blocking;
        result.omitted = result.count - result.findings.length;
        return result;
    }
    finally {
        close();
    }
}
const rank = { critical: 0, error: 1, warning: 2 };
function order(a, b) {
    return rank[a.severity] - rank[b.severity] ||
        (a.path < b.path ? -1 : a.path > b.path ? 1 : a.line - b.line);
}

// Evaluate the whole tree once. A copied binary schema can be many batches
// away from its provider, and must never be decoded as text or sent to AI.
const schemaFile = /(?:^|\/)(?:[\w.-]+\.)?(?:schema|live|query|service)\.(?:bin|graphql|json)$|\.wit$/i;
const crateFile = /(?:^|\/)Cargo\.toml$/;
const libraryFile = /\.(?:rs|cpp|hpp|h|ts|mts|tsx)$/;
const readable = path => /^[\w+./-]{1,220}$/.test(path) && !sensitiveInput(path);
const data = bytes => new TextDecoder("utf-8", { fatal: true }).decode(bytes);
const sourceAdvice = "Use the publisher’s library or interface export, pin its Files CID in dependencies.lock and reference the mounted files.";
const warning = (path, rule, message, line = 1) => ({
    path, line, rule, layer: "other", severity: "warning", message,
    why: "Each consumer copy adds source to releases and can fall behind the provider’s API.",
});

async function copies(tree, source, app, signal) {
    const findings = [];
    const providers = new Map(), schemas = new Map();
    const accounts = new Set(app.dependencies.map(d => d.account.split("+")[0]));
    if (tree.has("dependencies.lock")) {
        const lock = JSON.parse(data(tree.get("dependencies.lock")));
        for (const name of Object.keys(lock.interfaces ?? {}))
            accounts.add(name.split("+")[0]);
    }
    accounts.delete(app.account);
    const identity = async bytes => {
        signal?.throwIfAborted();
        const hash = await crypto.subtle.digest("SHA-256", bytes);
        return String.fromCharCode(...new Uint8Array(hash));
    };
    // A digest is just a lookup key. Require identical bytes and never
    // compare boilerplate like a shared license or a short import header.
    const same = (a, b) => a.length === b.length && a.every((x, i) => b[i] === x);
    const comparable = (path, bytes) => schemaFile.test(path) ? bytes.length >= 32 :
        libraryFile.test(path) && bytes.length >= 512;
    for (const [path, bytes] of tree) {
        if (source.has(path) || !/^(?:deps|libraries)\//.test(path) ||
            !comparable(path, bytes) || !readable(path) || testSource.test(path)) continue;
        providers.set(await identity(bytes), path);
    }
    let checked = 0;
    for (const path of [...source.keys()].sort()) {
        if (nonSource.test(path) || testSource.test(path) || !readable(path) ||
            /^(?:ui\/examples|(?:ui\/)?templates)\//.test(path)) continue;
        const bytes = source.get(path);
        if (crateFile.test(path) && bytes.length <= fileLimit) {
            checked++;
            let cargo, text;
            try { text = data(bytes); cargo = readToml(bytes); } catch { continue; }
            const name = cargo.package?.name;
            if (sensitiveInput(path, text)) continue;
            if (typeof name !== "string") continue;
            const stem = name.replaceAll("_", "-").replace(/^local-/, "");
            const match = /^([a-z][a-z0-9-]{0,23})-(?:client-api|core|service|schema)$/.exec(stem);
            if (!match || !accounts.has(match[1])) continue;
            // A native workspace may need its own package manifest, with
            // the entire implementation in the verified provider mount.
            if (typeof cargo.lib?.path === "string" && path.includes("/")) {
                const root = path.slice(0, path.lastIndexOf("/"));
                let file;
                try { file = inside(root, cargo.lib.path); } catch { /* Not an external manifest. */ }
                if (file?.startsWith("libraries/" + stem + "/") && tree.has(file) && !source.has(file) &&
                    ![...source.keys()].some(p => p !== path && p.startsWith(root + "/"))) continue;
            }
            const i = text.split("\n").findIndex(l => /^\s*name\s*=/.test(l));
            findings.push(warning(path, "provider-crate", name + " may duplicate a dependency of @" + match[1] +
                ". If this crate belongs to the provider, move it to a pinned libraries/ mount. Check for local changes first.", i + 1 || 1));
            continue;
        }
        const schema = schemaFile.test(path);
        if (!comparable(path, bytes) || (!schema && !providers.size)) continue;
        if (schema) checked++;
        const hash = await identity(bytes);
        const reference = providers.get(hash);
        if (reference && same(tree.get(reference), bytes)) {
            findings.push(warning(path, "provider-copy", "Identical to " + reference + ". " + sourceAdvice));
        } else if (schema) {
            const prior = schemas.get(hash);
            if (prior && same(tree.get(prior), bytes))
                findings.push(warning(path, "schema-copy", "Identical schema at " + prior + ". Reference one schema from both callers."));
            else schemas.set(hash, path);
        }
    }
    return { findings, checked };
}

// Release metadata is JSON. Compare the actual contract, ignoring the
// deployment envelope and the different digest used for exported docs.
// A release-only pass never loads source, providers or executable Wasm.
export function auditRelease(tree) {
    const findings = [], deployed = new Map(), exports = [];
    let checked = 0;
    for (const path of [...tree.keys()].sort()) {
        if (!readable(path) || !/^(?:interfaces\/[^/]+\/service\.(?:schema|docs)\.json|server\/[^/]+\.schema\.json|schema\/[^/]+\.docs\.json|(?:schema|client-plugin\/api)\/(?:schema|live)\.(?:bin|graphql))$/.test(path))
            continue;
        checked++;
        const bytes = tree.get(path);
        const sidecar = path.endsWith(".json");
        let key;
        if (sidecar) {
            const obj = JSON.parse(data(bytes));
            const schema = path.endsWith(".schema.json");
            if (!schema) delete obj.schemaSha256;
            key = (schema ? "schema/" : "docs/") + JSON.stringify(schema ? obj.schema ?? obj : obj);
        } else {
            if (!bytes.length) continue;
            key = "live/" + path.slice(path.lastIndexOf(".")) + "/" + bytes.length;
        }
        if (/^(?:interfaces|client-plugin)\//.test(path)) {
            exports.push({path, key, sidecar});
        } else {
            if (!deployed.has(key)) deployed.set(key, []);
            deployed.get(key).push(path);
        }
    }
    // Two independently deployed services can legitimately have equal docs.
    // Only report when an optional export repeats a deployment path.
    for (const {path, key, sidecar} of exports) {
        const duplicate = deployed.get(key)?.find(p => sidecar ||
            tree.get(path).every((x, i) => tree.get(p)[i] === x));
        if (duplicate) findings.push({...warning(path, "release-schema-copy",
            "The release also contains this contract at " + duplicate +
            ". Keep the deployment file and generate the provider export only on request."), generated: true});
    }
    return { count: findings.length, checked, skipped: 0, blocking: 0, warnings: findings.length,
        omitted: 0, findings, mode: "release" };
}
