// Browser-only tests use a scratch project. Never write fixture aliases into
// the application or expose project code to the compiler's JS environment.
import { staticOutput } from "./app-kit.mjs";
import { projectPlan } from "./app-plan.mjs";
import { safePath } from "./files.mjs";
import { build } from "./engine.mjs";
const encode = (s) => new TextEncoder().encode(s);
const decode = (b) => new TextDecoder("utf-8", { fatal: true }).decode(b);
const get = (files, path) => {
  if (!files.has(safePath(path))) throw Error("Missing " + path);
  return decode(files.get(path));
};
function resolve(path, id) {
  const stack = path.split("/").slice(0, -1);
  for (const part of id.split("/")) {
    if (part === "..") {
      if (!stack.length) throw Error("Import leaves the project");
      stack.pop();
    } else if (part && part !== ".") stack.push(part);
  }
  return safePath(stack.join("/"));
}
function rel(path, target) {
  return "./" + "../".repeat(path.split("/").length - 1) + safePath(target);
}
// Restrict substitutions to module specifiers, with exact matches first.
function prepare(files, { imports = {}, preamble = {}, mount = {} }) {
  const keys = Object.keys(imports).sort((a, b) => b.length - a.length);
  if (
    !keys.length &&
    !Object.keys(mount).length &&
    !Object.keys(preamble).length &&
    ![...files].some(
      ([path, b]) =>
        /\.(?:[jt]sx?|mjs|mts)$/.test(path) &&
        /\?(?:raw|exists|bytes)/.test(decode(b)),
    )
  )
    return;
  // Resolve fixtures against the same inputs regardless of directory order.
  // A mock, preamble or mount wrapper must never alter a raw source import.
  const inputs = new Map(files);
  const raw = new Map();
  for (const [path, b] of inputs) {
    if (!/\.(?:[jt]sx?|mjs|mts)$/.test(path)) continue;
    const original = decode(b);
    let body = original;
    if (Object.hasOwn(mount, path)) {
      const fn = mount[path];
      if (!/^[a-zA-Z_$][\w$]*$/.test(fn))
        throw Error("Invalid test entry function");
      const last = [...body.matchAll(/^import\s+[^;]+?["'];\s*$/gm)].at(-1);
      if (!last) throw Error("Expected static imports at the top of " + path);
      const offset = last.index + last[0].length;
      body =
        body.slice(0, offset) +
        "\nexport function " +
        fn +
        "(){\n" +
        body.slice(offset) +
        "\n}";
    }
    const source =
      (Object.hasOwn(preamble, path) ? preamble[path] + "\n" : "") + body;
    const next = source.replace(
      /\/\*[\s\S]*?\*\/|\/\/[^\r\n]*|"(?:\\.|[^"\\\r\n])*"|'(?:\\.|[^'\\\r\n])*'|`(?:\\.|[^`\\])*`|(\b(?:from|import)\s*(?:\(\s*)?)(["'])([^"'\n\r]+)\2/g,
      (match, left, q, spec) => {
        if (!left) return match;
        const binary = spec.endsWith("?bytes"),
          text = spec.endsWith("?raw"),
          exists = spec.endsWith("?exists"),
          id = binary
            ? spec.slice(0, -6)
            : text
              ? spec.slice(0, -4)
              : exists
                ? spec.slice(0, -7)
                : spec;
        const alias = keys.find(
          (k) => k === id || (k.endsWith("/") && id.startsWith(k)),
        );
        if (!binary && !alias && !text && !exists && !id.endsWith(".mts"))
          return match;
        let target;
        if (alias) target = safePath(imports[alias] + id.slice(alias.length));
        else if (id.startsWith(".")) target = resolve(path, id);
        else return match;
        if (binary) {
          const key = "pside-test-binary/" + raw.size + ".js";
          if (!inputs.has(target) || files.has(key))
            throw Error("Invalid binary fixture " + target);
          const bytes = inputs.get(target);
          let value = "";
          for (let i = 0; i < bytes.length; i += 8192)
            value += String.fromCharCode(...bytes.subarray(i, i + 8192));
          files.set(
            key,
            encode(
              "export default Uint8Array.from(atob(" +
                JSON.stringify(btoa(value)) +
                "),x=>x.charCodeAt(0));",
            ),
          );
          raw.set(key, key);
          target = key;
        } else if (exists) {
          const key = "pside-test-exists/" + inputs.has(target) + ".js";
          if (inputs.has(key)) throw Error("Test fixture path conflict");
          files.set(key, encode("export default " + inputs.has(target) + ";"));
          target = key;
        } else if (text) {
          if (!raw.has(target)) {
            const key = "pside-test-raw/" + raw.size + ".js";
            if (files.has(key)) throw Error("Test fixture path conflict");
            files.set(
              key,
              encode(
                "export default " + JSON.stringify(get(inputs, target)) + ";",
              ),
            );
            raw.set(target, key);
          }
          target = raw.get(target);
        } else if (target.endsWith(".mts")) target += ".ts";
        else if (!alias) return match;
        return left + q + rel(path, target) + q;
      },
    );
    if (next !== original || path.endsWith(".mts"))
      files.set(path.endsWith(".mts") ? path + ".ts" : path, encode(next));
  }
}
// A test library is compiled in memory as a disposable Wasm reactor, never
// as a release unit. The Rust compiler applies #[cfg(test)] itself. Only
// ordinary zero-argument #[test] functions returning () are supported.
function reactor(project, app, { library, output }, chain) {
  const unit = app.units?.find(
    (u) => u.name === library && (u.role === "library" || (chain && u.role === "service")),
  );
  if (!unit) throw Error("No test library named " + library);
  if (app.units.some((u) => u.output === output))
    throw Error("Test worker must have its own output");
  const base = unit.root + "/src/";
  const tests = [];
  for (const path of [...project.keys()].sort()) {
    if (!path.startsWith(base) || !path.endsWith(".rs")) continue;
    const file = path.slice(base.length);
    const body = get(project, path);
    if (/^\s*#\[(ignore|should_panic)\b/m.test(body))
      throw Error("Unsupported Rust test attribute in " + path);
    let next = body.replace(
      /^(\s*)#\[test\]\s+fn\s+([a-zA-Z_]\w*)\s*\(\s*\)\s*\{/gm,
      (_, indent, name) => {
        tests.push([file, name]);
        const symbol = "pside_test:" + file + ":" + name;
        return (
          indent +
          "#[export_name=" +
          JSON.stringify(symbol) +
          '] pub extern "C" fn ' +
          name +
          "() {"
        );
      },
    );
    if (chain && unit.role === "service") {
      // The guest still executes the original Chain -> Result function.
      // Only the package loader and per-case entry point change.
      next = next.replace(
        /^([ \t]*)#\[psibase::test_case\(packages\(([^)]*)\)\)\]\s*fn\s+(\w+)\s*\(\s*\w+\s*:\s*psibase::Chain\s*,?\s*\)\s*->\s*Result<\s*\(\)\s*,\s*psibase::Error\s*>\s*\{/gm,
        (whole, indent, args, name) => {
          if (JSON.stringify(JSON.parse("[" + args + "]")) !== JSON.stringify(chain.packages))
            throw Error("Unexpected test packages in " + path + " · " + name);
          tests.push([file, name]);
          const symbol = JSON.stringify("pside_test:" + file + ":" + name);
          return indent + '#[export_name=' + symbol + '] pub extern "C" fn __pside_' + name +
            '() { let chain = psibase::Chain::new();' +
            ' chain.start_block_at(psibase::BlockTime::from_ticks(' + chain.startBlock + '));' +
            ' ' + name + '(chain).unwrap(); }\n' + whole.slice(whole.indexOf("fn "));
        },
      );
    }
    if (/^\s*#\[\s*(?:test\b|psibase::test_case\b)/m.test(next))
      throw Error("Unsupported Rust test signature in " + path);
    if (body !== next) project.set(path, encode(next));
  }
  if (!tests.length) throw Error("No Rust tests found in " + library);
  if (new Set(tests.map(JSON.stringify)).size !== tests.length)
    throw Error("Duplicate Rust test in " + library);
  if (!chain) {
    unit.role = "worker";
    unit.output = output;
  }
  return encode(JSON.stringify(tests));
}
async function compileArtifact(files, output, log, testLibrary, app = projectPlan(files).manifest) {
  const project = new Map(files);
  const worker = app.units?.find(
    (u) => u.role === "worker" && u.output === output,
  );
  if (!worker) throw Error("Build this project first to provide " + output);
  const { compileTestWorker } = await import("./test-worker.mjs");
  return compileTestWorker(project, log, testLibrary, worker.name);
}
export async function compileTests(project, options = {}, log = () => {}) {
  const { verifyPackages } = await import("./provider-packages.mjs");
  await verifyPackages(project);
  const files = new Map(project);
  const spec = JSON.parse(get(files, "tests/suite.json"));
  const {
    entry,
    schema,
    queries,
    generated,
    sdl,
    rust,
    cpp,
    artifacts = [],
  } = spec;
  safePath(entry);
  const outputs = new Map();
  let scratch, workerPlan, rustTests;
  if (spec.rustTests) {
    const { crates, packages, startBlock } = spec.rustTests;
    if (spec.worker || artifacts.length || !Array.isArray(crates) || !crates.length ||
        new Set(crates).size !== crates.length || !Array.isArray(packages) ||
        !packages.length || packages.some(n => typeof n !== "string" || !/^[A-Za-z][A-Za-z0-9-]*$/.test(n)) ||
        !Number.isSafeInteger(startBlock) || startBlock < 0 || startBlock > 0xffffffff)
      throw Error("Invalid rustTests suite configuration.");
    const scratch = new Map(files);
    const { manifest: app, deployment } = projectPlan(scratch);
    const code = Object.entries(deployment.code ?? {});
    const service = code.find(([, suffix]) => suffix === "")?.[0];
    const query = code.find(([, suffix]) => suffix === "+1")?.[0];
    const account = deployment.account;
    const fixture = JSON.parse(get(files, "inputs/test-host/fixture.json"));
    if (!service || fixture.format !== 1 || !Array.isArray(fixture.packages) ||
        JSON.stringify(fixture.packages) !== JSON.stringify(packages.slice(0,-1)) ||
        packages.at(-1).toLowerCase() !== account ||
        fixture.packages.some(p => p.toLowerCase() === account))
      throw Error("Expected the pinned test host’s packages followed by this project’s own service.");
    rustTests = { crates, account, service, query };
    for (const library of crates) {
      const output = "rust-tests/" + library + ".wasm";
      outputs.set(output + ".json", reactor(scratch, app, { library, output }, spec.rustTests));
    }
    if (!options.discover) {
      const { compileRustTests } = await import("./test-worker.mjs");
      await compileRustTests(files, scratch, crates, outputs, log);
      const { testerGlue } = await import("./test-chain.mjs");
      rustTests.glue = testerGlue;
    }
  }
  if (spec.worker) {
    const { output } = spec.worker;
    if (
      typeof output !== "string" ||
      !/^site\/[A-Za-z0-9_-]{1,80}\.wasm$/.test(output)
    )
      throw Error("Choose a test worker output such as site/tests.wasm.");
    if (
      !Array.isArray(artifacts) ||
      artifacts.filter((n) => n === output).length !== 1 ||
      artifacts.includes(output + ".json")
    )
      throw Error("List the test worker output once in artifacts.");
    scratch = new Map(files);
    workerPlan = projectPlan(scratch).manifest;
    outputs.set(output + ".json", reactor(scratch, workerPlan, spec.worker));
  }
  if (!options.discover)
    for (const name of artifacts) {
      safePath(name);
      // Never substitute a prebuilt worker for this checkout's Rust tests.
      const data =
        spec.worker?.output === name
          ? await compileArtifact(scratch, name, log, spec.worker.library, workerPlan)
          : (options.artifacts?.get(name) ??
            (await compileArtifact(files, name, log)));
      if (!data) throw Error("Missing artifact " + name);
      outputs.set(name, data);
    }
  // The virtual test page can import the same reviewed runtime bytes as the
  // published page. No project URL or local path can supply a binary.
  if ([...project.keys()].some(path => path.endsWith(".wasm.handle"))) {
    const { app } = projectPlan(project);
    const pages = staticOutput(app,project);
    const { resolveSiteAssets } = await import("./units/network/unit-assets.mjs");
    await resolveSiteAssets(pages,project);
    for (const [path, bytes] of pages) {
      if (!path.startsWith("site/") || !path.endsWith(".wasm")) continue;
      const key = app.pages.source + path.slice(4);
      if (!project.has(key+".handle") || project.has(key)) throw Error("Unverified test input " + key);
      files.set(key,bytes);
    }
  }
  prepare(files, spec);
  const html = spec.html ? get(files, spec.html) : "";
  for (const name of files.keys())
    if (name.startsWith("release/")) files.delete(name);
  // The temporary test page has no deployment privileges or services.
  files.set("app.toml", encode('account = "tests"\n[pages]\nentry = '+ JSON.stringify(entry)+'\n'));
  for (const [name, data] of staticOutput(projectPlan(files).app, files))
    files.set("release/" + name, data);
  files.set(
    "index.html",
    encode(
      '<!doctype html><html><head></head><body><script type="module" src="/' +
        entry +
        '"></script></body></html>',
    ),
  );
  const result = await build(files, log, undefined, {entry, schema, queries, generated, sdl, rust, cpp});
  return {
    code: result.files.get("site/app.js"),
    css: result.files.get("site/app.css"),
    html,
    rustTests,
    outputs,
  };
}
