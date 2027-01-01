// Use the release planner's feature closure and the kit's checked rlibs.
// Compile only the declared worker and its transitive local prerequisites.
// A test reactor uses the caller's scratch source with #[test] exports.
import { unitDriver } from "./units/network/unit-driver.mjs";
import { unitPlan, mountUnit } from "./units/network/units.mjs";
import { verifyPackages } from "./provider-packages.mjs";
import { checkSDK } from "./units/network/provenance.mjs";

export async function compileTestWorker(project, log, testLibrary, target) {
  await checkSDK(project);
  await verifyPackages(project);
  const {driver,graph} = await unitDriver(project,log);
  const plan = unitPlan(project,graph);
  const required = new Set([target]);
  for (const u of [...plan].reverse()) {
    if (!required.has(u.name)) continue;
    const role = u.name === target && !testLibrary ? "worker" : "library";
    if (u.role !== role || (testLibrary && testLibrary !== target))
      throw Error("Invalid test worker dependency " + u.name);
    for (const path of Object.values(u.externs))
      if (path.startsWith("@")) required.add(path.slice(1));
  }
  for (const unit of plan) {
    if (!required.has(unit.name)) continue;
    await mountUnit(driver,unit,project);
    const {name,root,entry,externs} = unit;
    const type = name === target ? "cdylib" : "rlib";
    const cfg = name === testLibrary ? [...unit.cfg,"test"] : unit.cfg;
    driver.units.set(name,{root,entry,externs,pkgVersion:unit.pkgVersion,types:[type],package:{description:name},cfg});
    log("Rust  " + name + " · " + type);
    const bytes = await driver.compile(name,type);
    if (name === target) {
      if (!WebAssembly.validate(bytes)) throw Error("Invalid test worker "+name);
      return bytes;
    }
  }
  throw Error("Unknown test worker " + target);
}

import { readToml } from "./app-plan.mjs";
import { safePath } from "./files.mjs";
const encode = text => new TextEncoder().encode(text);

// Extend only the disposable target's dependency table. Re-run the ordinary
// unit planner so an unavailable or ambiguous SDK binding still fails.
function testUnit(project, unit, graph) {
  const path = unit.root + "/Cargo.toml";
  const bytes = project.get(path);
  const dev = readToml(bytes)["dev-dependencies"];
  if (!dev) return unit;
  const extra = [];
  for (const [key, version] of Object.entries(dev)) {
    if (!/^[a-z][a-z0-9_-]*$/.test(key) || typeof version !== "string")
      throw Error("Expected prepared dev-dependency with a version in " + path);
    extra.push(key + " = " + JSON.stringify(version));
  }
  const src = new TextDecoder().decode(bytes);
  const header = /^\[dependencies\][ \t]*$/m;
  const block = "[dependencies]\n" + extra.join("\n");
  const files = new Map(project);
  files.set(path, encode(header.test(src) ? src.replace(header, () => block) : src + "\n" + block));
  return unitPlan(files, graph).find(u => u.name === unit.name);
}
async function compileUnit(driver, unit, project, type, log, cfg = [], release) {
  const { name, root, entry, externs } = unit;
  await mountUnit(driver,unit,project,release);
  driver.units.set(name, {root, entry, externs, pkgVersion:unit.pkgVersion, types:[type], package:{description:name}, cfg:[...unit.cfg, ...cfg]});
  log("Rust tests  " + name + " · " + type);
  return driver.compile(name, type);
}

// `own` is the name the suite gives this project's package, and `pages`
// the name it gives the one with the app's folder, where it names one. A
// test library finds the artifacts under rust-tests/files/ as files, at the
// path after it.
export async function compileRustTests(project, scratch, crates, outputs, log, own, pages) {
  const { projectTester } = await import("./tester-browser.mjs");
  const tester = await projectTester(project);
  outputs.set("rust-tests/psitestw.wasm", tester.module);
  for (const [name, bytes] of tester.packages) outputs.set("rust-tests/files/psibase/packages/" + name, bytes);
  // Build the clean services first. Never give a chain a test build or a
  // stale release left behind by a previous run of the editor.
  const { buildWithArtifacts } = await import("./units/network/unit-project.mjs");
  const { files } = await buildWithArtifacts(project, log);
  for (const [path, bytes] of files)
    if (/^server\/[^/]+\.wasm$/.test(path)) outputs.set(path, bytes);
  const { testPackage } = await import("./test-package.mjs");
  for (const [name, bytes] of await testPackage(own, files, {pages}))
    outputs.set("rust-tests/files/project/packages/" + name, bytes);
  const { driver, graph } = await unitDriver(project, log);
  for (const [path, bytes] of files) driver.fs.writeFile(driver.root + "/" + safePath(path), bytes);
  const plan = unitPlan(project, graph);
  const targets = plan.filter(unit => crates.includes(unit.name)).map(u => testUnit(project,u,graph));
  const required = new Set();
  for (const unit of [...plan].reverse()) {
    for (const u of [targets.find(t => t.name === unit.name), required.has(unit.name) && unit]) {
      if (!u) continue;
      for (const path of Object.values(u.externs)) if (path.startsWith("@")) required.add(path.slice(1));
    }
  }
  // Compile dependencies without cfg(test), even if they have tests of
  // their own. Only their explicitly selected reactor receives test exports.
  for (const unit of plan)
    if (required.has(unit.name)) await compileUnit(driver, unit, project, "rlib", log, [], files);
  for (const unit of targets) {
    const bytes = await compileUnit(driver, unit, scratch, "cdylib", log, ["test", "pside_test"], files);
    const path = "rust-tests/" + unit.name + ".wasm";
    const exported = new Set(WebAssembly.Module.exports(await WebAssembly.compile(bytes)).map(e => e.name));
    for (const [file, name] of JSON.parse(new TextDecoder().decode(outputs.get(path + ".json"))))
      if (!exported.has("pside_test:" + file + ":" + name)) throw Error("Missing Rust test " + file + " · " + name);
    outputs.set(path, bytes);
  }
}
