import { projectPlan } from "./app-plan.mjs";
// Shared driver for the editor, clpsi and agent. Only explicit resolution
// and target checks consult a catalog. The build consumes snapshot bytes.
import { packagePins, subtree, folderHandle, verifyPackages, workingProject } from "./provider-packages.mjs";
import { fingerprint, safePath } from "./files.mjs";
import {
  accountName,
  compareContracts,
  json,
  pack,
  sha256,
} from "./interface-compat.mjs";
import { generateBindings } from "./interface-bindings.mjs";

const lockPath = "dependencies.lock";
const decode = (b) => new TextDecoder("utf8", { fatal: true }).decode(b);
const compare = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
const sorted = (obj) =>
  Object.fromEntries(Object.entries(obj).sort(([a], [b]) => compare(a, b)));
const contractPath = (a) => "deps/" + a + "/contract.json";
const assert = (ok, msg) => {
  if (!ok) throw Error(msg);
};
export async function catalogSchemas(files = new Map()) {
  const lock = readLock(files);
  await verifyPackages(files, lock);
  return Object.fromEntries(await Promise.all(Object.entries(lock.interfaces)
    .map(async ([id, item]) => [id, await contract(files, id, item)])));
}
export function readLock(files) {
  const lock = files.has(lockPath)
    ? json(files.get(lockPath))
    : { format: 1, interfaces: {}, libraries: {} };
  assert(
    lock.format === 1 &&
      lock.interfaces &&
      lock.libraries &&
      [lock.interfaces, lock.libraries].every(
        (obj) =>
          typeof obj === "object" &&
          !Array.isArray(obj) &&
          Object.keys(obj).length <= 128,
      ),
    "Invalid dependencies.lock",
  );
  for (const [id, item] of Object.entries(lock.interfaces)) {
    accountName(id);
    assert(
      /^[0-9a-f]{64}$/.test(item?.sha256) &&
        Array.isArray(item.methods) &&
        item.methods.every(
          (name) =>
            typeof name === "string" && /^[A-Za-z_][A-Za-z0-9_]*$/.test(name),
        ) &&
        ["events", "tables", "queries", "liveQueries"].every(
          (key) =>
            item[key] == null ||
            (Array.isArray(item[key]) &&
              item[key].every((v) => typeof v === "string")),
        ),
      "Invalid interface requirement for @" + id,
    );
  }
  packagePins(lock);
  return lock;
}
export function writeLock(files, lock) {
  files.set(
    lockPath,
    pack({
      format: 1,
      interfaces: sorted(lock.interfaces),
      libraries: sorted(lock.libraries),
      ...(lock.packages && {packages: sorted(lock.packages)}),
    }),
  );
}
async function contract(files, account, item) {
  const raw = files.get(contractPath(account));
  assert(
    raw && (await sha256(raw)) === item.sha256,
    "Missing or modified pinned schema for @" + account,
  );
  const schema = json(raw);
  const checked = compareContracts(schema, schema, item);
  assert(
    schema.service === account && checked.ok,
    "Invalid contract for @" + account + " " + (checked.issues[0]?.path || ""),
  );
  return schema;
}
function serviceSchema(value, account) {
  const schema = value?.schema ?? value;
  assert(
    schema?.service === account && schema.actions && schema.types,
    "Missing service schema for @" + account,
  );
  return schema;
}
// A release stores its service envelope in the linked Wasm. Reconstitute
// the portable, self-contained interface only on an explicit export.
// No module is instantiated and no path outside the code map is followed.
export async function exportInterface(files, id) {
  const root = "interfaces/" + accountName(id) + "/";
  const result = subtree(files, root.slice(0, -1));
  const receipt = result.get("interface.json");
  assert(receipt, "Missing interface receipt for @" + id);
  const info = json(receipt);
  const path = info.module;
  assert(info.format === 1 && info.account === id && typeof path === "string",
    "Invalid interface receipt for @" + id);
  if (!path.startsWith("server/")) {
    assert(result.has("service.schema.json") &&
      await sha256(result.get("service.schema.json")) === info.schema,
      "Invalid detached schema for @" + id);
    return result;
  }
  const manifest = json(files.get("psibase.json"));
  assert(/^server\/[a-z0-9-]+\.wasm$/.test(path) &&
    Object.hasOwn(manifest.code ?? {}, path) && manifest.account + manifest.code[path] === id,
    "Wrong service mapping for @" + id);
  const wasm = files.get(path);
  assert(wasm && await sha256(wasm) === info.wasm, "Changed module " + path);
  const { extractSchemas } = await import("./schema.mjs");
  const envelope = extractSchemas(wasm).get("service.schema.json");
  assert(envelope && await sha256(envelope) === info.schema, "Invalid reflection in " + path);
  const deployed = files.get(path.slice(0, -5) + ".schema.json");
  assert(deployed && JSON.stringify(json(deployed)) === JSON.stringify(serviceSchema(json(envelope), id)),
    "Deployment schema differs from " + path);
  const restore = (key, data) => {
    const detached = result.get(key);
    assert(!detached || (data && detached.length === data.length && data.every((b,i) => b === detached[i])),
      "Conflicting interface file " + root + key);
    if (data) result.set(key, data);
  };
  restore("service.schema.json", envelope);
  // Cargo calls its +255 profile "-validate". Units use the account suffix.
  const stem = id.replace(/\+1$/, "-rpc");
  const docs = files.get("schema/" + stem + ".docs.json") ??
    files.get("schema/" + stem.replace(/\+255$/, "-validate") + ".docs.json");
  let rebound;
  if (docs) {
    const record = json(docs);
    assert(record.format === "psibase.api-docs" && record.version === 1 && record.service === id &&
      record.schemaSha256 === await sha256(deployed), "Documentation differs from @" + id);
    rebound = pack({...record, schemaSha256: info.schema});
  }
  restore("service.docs.json", rebound);
  return result;
}

export async function providerContract(files, id) {
  const root = "interfaces/" + accountName(id) + "/";
  if (files.has(root + "interface.json"))
    return (await exportInterface(files, id)).get("service.schema.json");
  for (const path of [root + "service.schema.json", "contract.json", contractPath(id),
    "service/" + id + ".json", id + ".json", "service.schema.json"])
    if (files.has(path)) return files.get(path);
  throw Error("No schema for @" + id + " in the selected folder");
}

async function installed(network, files) {
  if (network) return (await import("./store-read.mjs")).networkContracts(network);
  assert(files, "Choose a provider export or network to pin an interface");
  return {
    contract: async id => {
      const value = files.get(contractPath(id));
      assert(value, "Select a provider export or a network for @" + id);
      return value;
    },
    querySchema: async id => {
      const value = files.get("deps/" + id + "/query.bin");
      assert(value, "No exported query schema for @" + id);
      return value;
    },
  };
}
export async function pinInterface(
  files,
  {
    account,
    network,
    methods,
    events,
    tables,
    queries,
    liveQueries,
    from,
    action = "add",
  },
) {
  accountName(account);
  const lock = readLock(files);
  await verifyPackages(files, lock);
  const prev = Object.hasOwn(lock.interfaces, account)
    ? lock.interfaces[account]
    : null;
  assert(
    action === "update" ? prev : !prev,
    prev ? "Already pinned. Use update." : "Add the interface first.",
  );
  const schema = serviceSchema(
    from ?? json(await (await installed(network, files)).contract(account)),
    account,
  );
  const local = files.get(contractPath(account));
  const raw = !from && !network && local ? local : pack(schema);
  const selected =
    typeof methods === "string"
      ? methods
          .split(",")
          .map((x) => x.trim())
          .filter(Boolean)
      : methods;
  const names = selected ?? prev?.methods ?? Object.keys(schema.actions);
  assert(Array.isArray(names), "Expected a method list");
  const record = {
    sha256: await sha256(raw),
    methods: [...new Set(names)].sort(),
  };
  for (const [key, values] of Object.entries({
    events,
    tables,
    queries,
    liveQueries,
  })) {
    const v = values ?? prev?.[key];
    if (v?.length) record[key] = [...new Set(v)].sort();
  }
  const result = compareContracts(schema, schema, record);
  assert(
    result.ok,
    "Unknown or malformed requirement at @" +
      account +
      "." +
      result.issues[0]?.path,
  );
  const out = new Map(files);
  const path = contractPath(account);
  assert(prev || !local || (await sha256(local)) === record.sha256, "Move the conflicting " + path + " first");
  out.set(path, raw);
  const mount = "deps/" + account;
  const handle = await folderHandle(subtree(out, mount));
  if (lock.packages?.[mount]?.handle !== handle) {
    assert(subtree(out, mount).size === 1, "Update the complete provider export for @" + account);
    (lock.packages ??= {})[mount] = {publisher: account, handle};
  }
  lock.interfaces[account] = record;
  writeLock(out, lock);
  readLock(out);
  return out;
}

function lineNumber(code, index) {
  return code.slice(0, index).split("\n").length;
}
export function callSites(files, account, manifest) {
  // Diagnostics only. This is never the authority for reducing a declared
  // dependency. Explicit typed requirements still apply to indirect calls.
  const id = account.replaceAll("-", "_");
  if (!/^[a-z][a-z0-9_]*$/.test(id)) return [];
  const className = id
    .split("_")
    .map((x) => x.slice(0, 1).toUpperCase() + x.slice(1))
    .join("");
  const pattern = new RegExp(
    "(?:\\b(?:pside_)?" +
      id +
      "::Wrapper::(?:call|push)\\(\\)|\\bto\\s*<\\s*(?:(?:User|System)Service::)?" +
      className +
      "\\s*>\\s*\\(\\s*\\)(?:\\s*\\.\\s*view\\s*\\(\\s*\\))?)\\s*\\.\\s*(\\w+)\\s*\\(",
    "g",
  );
  const sites = [];
  manifest ??= files.has("app.toml") ? projectPlan(files).manifest : {};
  for (const [path, data] of files) {
    if (!/\.(?:rs|cpp|hpp|h)$/.test(path) || path.startsWith("deps/")) continue;
    if (
      manifest.components?.some(
        (c) =>
          c.source === path &&
          c.role === "service" &&
          manifest.implementation &&
          c.language !== manifest.implementation,
      )
    )
      continue;
    const code = decode(data);
    for (const m of code.matchAll(pattern))
      sites.push({ method: m[1], path, line: lineNumber(code, m.index) });
  }
  return sites.sort((a, b) => compare(a.path, b.path) || a.line - b.line);
}

async function liveSelection(files, account, item, api) {
  if (!item.liveQueries?.length) return;
  const data = files.get("deps/" + account + "/live.json");
  const known = data && json(data);
  assert(known?.schema, "No reviewed live schema for @" + account);
  if (api?.plugin) {
    const actual = await sha256(await api.plugin(account));
    assert(
      known.plugin === actual || known.stored === actual,
      "Changed client plugin for @" +
        account +
        ". Review its live schema before deploying.",
    );
  }
  const pql = await import("./sdk/pql/pql-prepare.js");
  const binary = Uint8Array.from(atob(known.schema), (ch) => ch.charCodeAt(0));
  const live = pql.loadSchema(binary);
  const signatures = [];
  for (const query of item.liveQueries) {
    const { signature } = pql.prepareArtifact(live, query, {});
    signatures.push(signature);
  }
  return { plugin: known.plugin, schema: await sha256(binary), signatures };
}
function missingInterfaces(files, lock) {
  if (!files.has("app.toml")) return [];
  const {app, manifest} = projectPlan(files);
  const server = (manifest.components ?? []).filter((c) =>
    ["service", "query", "verify"].includes(c.role),
  );
  const owned = new Set(server.map((c) => c.account));
  const required = new Set(
    server
      .filter(
        (c) =>
          c.role !== "service" ||
          !manifest.implementation ||
          c.language === manifest.implementation,
      )
      .flatMap((c) => c.dependencies ?? []),
  );
  // An app.toml relationship may be a client RPC or a hosted image.
  // A pinned interface is always checked, including indirect calls. Also
  // reject orphaned contracts and recognizable calls without a pin.
  for (const {account,byBuild} of app.dependencies)
    if (!byBuild) required.add(account);
  for (const path of files.keys()) {
    const match = /^deps\/([^/]+)\/contract\.json$/.exec(path);
    if (match) required.add(accountName(match[1]));
  }
  return [...required]
    .filter((a) => !owned.has(a) && !Object.hasOwn(lock.interfaces, a))
    .filter((a) => files.has(contractPath(a)) || callSites(files, a, manifest).length)
    .sort();
}
export async function resolveInterfaces(files, { partial = false } = {}) {
  const lock = readLock(files);
  const pins = await verifyPackages(files, lock);
  // The native starter can pin interfaces before the service or page
  // exists. Validate every binding and scan the available source in this
  // case. A complete build must always validate the entire project.
  const missing = partial ? [] : missingInterfaces(files, lock);
  let draft;
  if (partial) {
    try { draft = projectPlan(files).manifest; }
    catch { draft = {}; }
  }
  assert(
    partial || !missing.length,
    "Pin the missing service interfaces in Dependencies: " + missing.join(", "),
  );
  const generated = new Map(),
    imports = {};
  for (const [account, item] of Object.entries(sorted(lock.interfaces))) {
    await contract(files, account, item);
    const bindings = generateBindings(files.get(contractPath(account)), { bindings: files.get("deps/" + account + "/bindings.json") });
    const sites = callSites(files, account, draft);
    for (const site of sites)
      assert(
        item.methods.includes(site.method),
        site.path +
          ":" +
          site.line +
          " uses @" +
          account +
          "." +
          site.method +
          " outside dependencies.lock. Update the interface.",
      );
    for (const [path, data] of bindings) {
      const name = "deps/" + account + "/" + safePath(path);
      assert(!files.has(name), "Generated binding conflicts with " + name);
      generated.set(name, data);
    }
    const live = await liveSelection(files, account, item);
    imports[account] = {
      ...item,
      handle: pins["deps/" + account].handle,
      bindings: await fingerprint(bindings),
      sites,
      ...(live ? { live } : {}),
    };
  }
  return { generated, imports };
}

export async function checkDependencies(files, { network, target } = {}) {
  const lock = readLock(files);
  await verifyPackages(files, lock);
  let api;
  const rows = [];
  for (const account of missingInterfaces(files, lock))
    rows.push({
      account,
      status: "unverified",
      issues: [
        { path: account, reason: "Declared service lacks a pinned contract" },
      ],
    });
  for (const [account, item] of Object.entries(sorted(lock.interfaces))) {
    const schema = await contract(files, account, item);
    const sites = callSites(files, account);
    try {
      api ??= target ?? (await installed(network,files));
      const other = serviceSchema(json(await api.contract(account)), account);
      const current = await sha256(pack(other));
      const checked = compareContracts(schema, other, item);
      const live = await liveSelection(files, account, item, api);
      for (const site of sites)
        if (!item.methods.includes(site.method))
          checked.issues.push({
            path: site.method,
            reason: "Not declared in dependencies.lock",
            code: "undeclared",
          });
      for (const issue of checked.issues) {
        issue.sites = sites.filter(
          (s) =>
            issue.path === s.method || issue.path.startsWith(s.method + "("),
        );
      }
      let queryDigest;
      if (item.queries?.length) {
        assert(
          api.querySchema,
          "Missing query schema for @" +
            account +
            ". Select a live network or an exported schema.",
        );
        const pql = await import("./sdk/pql/pql-prepare.js");
        const queryBytes = await api.querySchema(account);
        queryDigest = await sha256(queryBytes);
        const live = pql.loadSchema(queryBytes);
        for (const query of item.queries) {
          try {
            pql.prepareArtifact(live, query, {});
          } catch (e) {
            checked.issues.push({
              path: "PQL",
              code: "query-changed",
              reason: e.message,
            });
          }
        }
      }
      rows.push({
        account,
        pinned: item.sha256,
        current,
        status: checked.issues.length
          ? "incompatible"
          : current === item.sha256
            ? "exact"
            : "compatible",
        methods: item.methods,
        queryDigest,
        live,
        issues: checked.issues,
      });
    } catch (error) {
      rows.push({
        account,
        status: "unverified",
        issues: [{ path: account, reason: error.message }],
      });
    }
  }
  return {
    ok: rows.every((r) => r.status === "exact" || r.status === "compatible"),
    target: network || (target ? "Selected target" : "Locked provider exports"),
    rows,
  };
}
export function describeCheck(report) {
  return [
    report.target,
    ...(!report.rows.length ? ["No service interfaces are pinned."] : []),
    ...report.rows.map(
      (r) =>
        "@" +
        r.account +
        " · " +
        r.status +
        (r.status === "compatible"
          ? " · interface changed, used methods still match"
          : "") +
        r.issues
          .map(
            (i) =>
              "\n  " +
              i.path +
              " · " +
              i.reason +
              (i.sites || [])
                .map((s) => " · " + s.path + ":" + s.line)
                .join(""),
          )
          .join(""),
    ),
  ].join("\n");
}
export async function dependencyTool(files, options = {}) {
  const { action = "list", account, path, language } = options;
  if (action === "list")
    return { message: JSON.stringify(readLock(files), null, 2) };
  if (action === "check") {
    const report = await checkDependencies(files, options);
    return { message: describeCheck(report), report };
  }
  accountName(account);
  if (action === "add" || action === "update") {
    const next = await pinInterface(files, options);
    await resolveInterfaces(next, { partial: true });
    return {
      message: "Pinned @" + account + " in dependencies.lock",
      files: next,
    };
  }
  if (action === "remove") {
    const out = new Map(files),
      lock = readLock(out);
    assert(Object.hasOwn(lock.interfaces, account), "Interface is not pinned");
    assert(
      !callSites(files, account).length,
      "There are still calls to @" + account,
    );
    delete lock.interfaces[account];
    const mount = "deps/" + account;
    for (const path of subtree(out, mount).keys()) out.delete(mount + "/" + path);
    if (lock.packages) delete lock.packages[mount];
    writeLock(out, lock);
    return { message: "Removed interface @" + account, files: out };
  }
  if (action === "bindings") {
    const pins = readLock(files).interfaces;
    const item = Object.hasOwn(pins, account) ? pins[account] : undefined;
    const schema = options.from
      ? serviceSchema(options.from, account)
      : item
        ? await contract(files, account, item)
        : serviceSchema(
            json(await (await installed(options.network, files)).contract(account)),
            account,
          );
    await verifyPackages(files);
    const all = generateBindings(pack(schema), {bindings: files.get("deps/" + account + "/bindings.json")});
    const names = [...all.keys()].filter(
      (p) => !language || p.startsWith(language + "/"),
    );
    if (path) assert(names.includes(path), "Use one of " + names.join(", "));
    return {
      message: path ? decode(all.get(path)) : names.join("\n"),
      bindings: all,
    };
  }
  throw Error("Unknown dependency operation");
}

// Validate the exact source and module bytes from the reviewed bundle.
// A changed target during staging requires a new review.
export async function checkReleaseDependencies(
  bundle,
  network,
  prior = null,
  target,
) {
  const path = "interfaces/imports.json";
  if (!bundle.has(path) && !bundle.has("source/dependencies.lock")) return;
  const source = await workingProject(new Map(
    [...bundle]
      .filter(([p]) => p.startsWith("source/"))
      .map(([p, d]) => [p.slice(7), d]),
  ));
  const { imports } = await resolveInterfaces(source);
  const { libraryPlan } = await import("./project-libraries.mjs");
  const libraries = Object.fromEntries(await libraryPlan(source));
  if (
    !Object.keys(imports).length &&
    !Object.keys(libraries).length &&
    !bundle.has(path)
  )
    return;
  assert(
    bundle.has(path),
    "Missing " + path + ". Rebuild the source before publishing.",
  );
  const info = json(bundle.get(path));
  assert(
    info.format === 1 &&
      JSON.stringify(info.interfaces) === JSON.stringify(imports) &&
      JSON.stringify(info.libraries) === JSON.stringify(libraries),
    "Dependency metadata differs from the source. Rebuild before publishing.",
  );
  const wasm = [...bundle.keys()].filter(
    (p) => !p.startsWith("source/") && p.endsWith(".wasm"),
  );
  assert(
    Object.keys(info.modules).length === wasm.length,
    "Unexpected module in release",
  );
  for (const file of wasm)
    assert(
      info.modules[file] === (await sha256(bundle.get(file))),
      "Changed module " + file,
    );
  if (!Object.keys(imports).length) return;
  assert(
    network || target,
    "Choose a network to check pinned interfaces before publishing.",
  );
  const report = await checkDependencies(source, { network, target });
  assert(report.ok, "Dependency check failed.\n" + describeCheck(report));
  const state = JSON.stringify(
    report.rows.map((r) => [r.account, r.current, r.queryDigest]),
  );
  assert(
    !prior || state === prior,
    "A dependency changed during upload. Review the release again.",
  );
  return state;
}
