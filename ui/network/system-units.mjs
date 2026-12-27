// A source-only, dependency-ordered Rust graph compiled by the SDK's
// in-memory driver. No Cargo discovery, project hooks or native execution.
const decoder = new TextDecoder("utf8", { fatal: true });
const json = (bytes) => JSON.parse(decoder.decode(bytes));
const encode = (value) => new TextEncoder().encode(JSON.stringify(value) + "\n");
const check = (ok, message) => {
  if (!ok) throw Error(message);
};
const symbol = (name) => name.replaceAll("-", "_");
const validName = (name) =>
  typeof name === "string" && name.length <= 63 && /^[a-z][a-z0-9]*(?:[_-][a-z0-9]+)*$/.test(name);
const validRoot = (path) =>
  typeof path === "string" &&
  path.length <= 192 &&
  /^[a-zA-Z0-9][a-zA-Z0-9_-]*(?:\/[a-zA-Z0-9][a-zA-Z0-9_-]*)*$/.test(path);
const clients = { plugin: "client/client-plugin.wasm", cli: "cli/cli.wasm" };

// Only direct, named rlibs of the SDK. The driver checks the SDK's bytes
// against its manifest. Ambiguous versions and host/proc-macro files are
// deliberately not candidates.
function libraries(graph) {
  const result = new Map();
  for (const { path } of graph.files) {
    const m = /^\/deps\/(lib([a-z][a-z0-9_]*)(?:-[0-9a-f]{16})?\.rlib)$/.exec(path);
    if (m) result.set(m[2], result.has(m[2]) ? null : m[1]);
  }
  return result;
}

export function unitPlan(project, graph) {
  const { units } = json(project.get("pside.json"));
  check(Array.isArray(units) && units.length && units.length <= 64, "Expected 1–64 Rust units.");
  const sdk = libraries(graph),
    seen = new Map(),
    roles = new Set(),
    roots = new Set();
  const plan = [];
  for (const unit of units) {
    check(
      unit &&
        typeof unit === "object" &&
        Object.keys(unit).every((k) => ["root", "name", "role", "dependencies"].includes(k) || (unit.role === "worker" && k === "output")),
      "Invalid Rust unit fields.",
    );
    const { name, root, role, dependencies } = unit;
    check(validName(name) && validRoot(root), "Invalid Rust unit name or source root.");
    const alias = symbol(name);
    check(
      !seen.has(alias) && !sdk.has(alias) && !["std", "core", "alloc", "proc_macro"].includes(alias),
      "Conflicting Rust crate " + name,
    );
    check(!roots.has(root.toLowerCase()), "Duplicate Rust unit directory " + root);
    roots.add(root.toLowerCase());
    check(
      ["library", "service", "query", "worker", "index", "verify", "validate"].includes(role) || Object.hasOwn(clients, role),
      "Unknown Rust unit role in " + name,
    );
    if (role === "worker")
      check(typeof unit.output === "string" && /^site\/[A-Za-z0-9_-]{1,80}\.wasm$/.test(unit.output),
            "Choose a worker output such as site/worker.wasm.");
    if (role === "query") check(roles.has("service"), "Declare a service before its query.");
    if (role !== "library") {
      check(!roles.has(role), "Duplicate Rust output " + role);
      roles.add(role);
    }
    check(Array.isArray(dependencies) && dependencies.length <= 128, "Invalid dependencies in " + name);
    const externs = Object.create(null);
    for (const dep of dependencies) {
      check(validName(dep), "Invalid dependency name in " + name);
      const key = symbol(dep),
        other = seen.get(key);
      check(!Object.hasOwn(externs, key), "Duplicate dependency " + dep + " in " + name);
      if (other) {
        check((other.role === "library" || (role !== "library" && ["service","index","validate"].includes(other.role))) && other.name === dep, "Expected a library named " + dep);
        externs[key] = "@" + dep;
      } else {
        check(
          sdk.get(key),
          "Unknown or ambiguous dependency " +
            dep +
            " in " +
            name +
            ". Declare source libraries before their consumers.",
        );
        externs[key] = sdk.get(key);
      }
    }
    const entry = root + "/src/lib.rs";
    check(project.has(entry), "Missing " + entry);
    const files = [];
    for (const [file, data] of project) {
      if (!file.startsWith(root + "/")) continue;
      const part = file.slice(root.length + 1);
      check(
        !/(^|\/)build\.rs$/.test(part) &&
          !/\.(?:rlib|rmeta|wasm|so|dylib|dll|o|a|exe|bin)$/i.test(part.replace(/^schema\.bin$/, "")),
        "Build scripts and binary inputs are unavailable in Rust units: " + file,
      );
      if (!part.startsWith("src/") && part !== "schema.bin") continue;
      check(
        part === "schema.bin" || /^src\/(?:[A-Za-z0-9_-]+\/)*[A-Za-z0-9_-]+\.rs$/.test(part),
        "Only Rust source files are allowed under " + root + "/src",
      );
      check(data instanceof Uint8Array && data.length <= 4 * 1024 * 1024, "Invalid Rust input " + file);
      if (part !== "schema.bin") decoder.decode(data);
      files.push(file);
    }
    seen.set(alias, unit);
    plan.push({ name, root, entry, role, externs, files, ...(role === "worker" ? { output: unit.output } : {}) });
  }
  check(roles.size, "Declare a service, plugin or CLI output.");
  return plan;
}

// Read the service schema from its own Rust wrapper with the same isolated
// reflection host as the standard SDK. Never trust a sidecar supplied by source.
async function service(project, driver, unit, files, hasQuery) {
  const { generateBindingSchemas } = await import("./cargo-schema.mjs");
  const { optimizeService } = await import("./cargo-opt.mjs");
  const { embedSchemas, verifySchemas } = await import("./schema.mjs");
  const app = json(project.get("psibase.json") || project.get("release/psibase.json")).account;
  check(
    typeof app === "string" && /^[a-z][a-z0-9-]{0,23}$/.test(app) && !/--|-$|^x-/.test(app),
    "Invalid primary app account.",
  );
  check(unit.externs.psio, "The service needs the pinned psio dependency.");
  const source = `
use application::service_wasm_interface::psibase::ToServiceSchema;
type Service = application::service_wasm_interface::Wrapper;
#[no_mangle]
pub extern "C" fn pside_schema(_:u32)->u64 {
    let bytes = psio::to_ijson(&Service::schema()).into_bytes();
    let data = Box::leak(bytes.into_boxed_slice());
    ((data.len() as u64)<<32)|(data.as_ptr() as u64)
}
`;
  const raw = await driver.helper("reflect_" + unit.role, source, {
    application: "@" + unit.name,
    psio: unit.externs.psio,
  });
  const query = unit.role === "query";
  const extra = unit.role === "index" ? "+2" : unit.role === "validate" ? "+255" : "";
  const account = unit.role === "verify" ? json(project.get("pside.json")).network.verify : query ? app + "+1" : app + extra;
  check(typeof account==="string" && /^[a-z][a-z0-9-]{0,23}(?:\+(?:1|2|255))?$/.test(account), "Invalid service account.");
  const reflected = await generateBindingSchemas(driver.tools.schema(raw), [account]);
  const schema = json(reflected.get(account));
  check(!query || schema.actions.serveSys, "The query service must implement serveSys.");
  const server = unit.role !== "service" ? null : hasQuery ? app + "+1" : schema.actions.serveSys ? app : null;
  const info = encode({ flags: unit.role==="verify"?["isVerify"]:[], server, schema });
  const records = new Map([["service.schema.json", info]]);
  const linked = await driver.service(unit.name);
  const code = driver.debug ? linked : driver.tools.finish(await optimizeService(linked, driver.optLevel));
  const wasm = embedSchemas(code, records);
  verifySchemas(wasm, records);
  files.set("server/" + account + ".wasm", wasm);
  files.set("schema/" + (unit.role==="verify"?account:app + (query ? "-rpc" : extra)) + ".json", info);
}

export async function compileUnits(project, driver, graph, log = () => {}) {
  check(driver.units.size === 0, "Rust unit driver must start empty.");
  const plan = unitPlan(project, graph);
  const files = new Map();
  for (const unit of plan) {
    for (const path of unit.files) {
      const bytes = project.get(path);
      if (path.endsWith("/schema.bin")) {
        const { loadSchema } = await import("./sdk/pql/pql-prepare.js");
        loadSchema(bytes);
      }
      driver.fs.writeFile(driver.root + "/" + path, bytes);
    }
    const { name, root, entry, role, externs } = unit;
    const type = role === "worker" || Object.hasOwn(clients, role) ? "cdylib" : "rlib";
    driver.units.set(name, { root, entry, externs, types: [type], package: { description: name }, cfg: [] });
    log("Rust  " + role + " · " + name);
    // Keep generated LLVM state isolated between compiler processes in WebKit.
    if (typeof navigator !== "undefined" && /AppleWebKit/.test(navigator.userAgent) && !/Chrom/.test(navigator.userAgent))
      driver.nextPass();
    const bytes = await driver.compile(name, type);
    if (["service","query","index","verify","validate"].includes(role))
      await service(project, driver, unit, files, plan.some((u) => u.role === "query"));
    else if (role === "worker") {
      // Web workers supply their own imports and do not use the plugin ABI.
      // Validate without instantiating application code in the compiler.
      check(WebAssembly.validate(bytes), "Invalid worker module " + name);
      files.set(unit.output, bytes);
    } else if (type === "cdylib") {
      const linked = driver.tools.client(bytes, driver.debug);
      const exports = WebAssembly.Module.exports(await WebAssembly.compile(linked));
      for (const fn of ["alloc", "contract", "deliver", "schema"])
        check(
          exports.some((e) => e.kind === "function" && e.name === fn),
          "Missing client ABI export " + fn + " in " + name,
        );
      files.set(clients[role], linked);
    }
  }
  return files;
}
