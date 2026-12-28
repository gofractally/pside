// Use the release planner's feature closure and the kit's checked rlibs.
// Compile only the declared worker and its transitive local prerequisites.
// A test reactor uses the caller's scratch source with #[test] exports.
import { unitDriver } from "./units/network/unit-driver.mjs";
import { unitPlan } from "./units/network/units.mjs";
import { checkSDK } from "./units/network/provenance.mjs";

export async function compileTestWorker(project, log, testLibrary, target) {
  await checkSDK(project);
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
    for (const path of unit.files)
      driver.fs.writeFile(driver.root + "/" + path,project.get(path));
    const {name,root,entry,externs} = unit;
    const type = name === target ? "cdylib" : "rlib";
    const cfg = name === testLibrary ? [...unit.cfg,"test"] : unit.cfg;
    driver.units.set(name,{root,entry,externs,types:[type],package:{description:name},cfg});
    log("Rust  " + name + " · " + type);
    const bytes = await driver.compile(name,type);
    if (name === target) {
      if (!WebAssembly.validate(bytes)) throw Error("Invalid test worker "+name);
      return bytes;
    }
  }
  throw Error("Unknown test worker " + target);
}
