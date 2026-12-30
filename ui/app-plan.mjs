// One SDK-owned parser in the browser and the native isolate. The planner only
// receives a snapshot. No host paths, project hooks or package manager.
import { createReader } from "./reader.mjs";
import { localInput } from "./project.mjs";
import { readApp, planProject, inside } from "./app-kit.mjs";

export { rustLibraries } from "./app-kit.mjs";
const read = createReader(await localInput("reader.wasm"));
export const readToml = bytes => read.cargo(bytes);
const text = new TextDecoder("utf-8", {fatal:true});
const json = data => JSON.parse(text.decode(data));
function rustFile(files, root) {
  const path = root + "/Cargo.toml";
  if (!files.has(path)) throw Error("Missing " + path);
  const crate = readToml(files.get(path));
  if (crate.package?.build || files.has(root + "/build.rs") || crate["build-dependencies"])
    throw Error("Project build hooks are unsupported in " + path);
  const source = inside(root, crate.lib?.path ?? "src/lib.rs");
  if (!files.has(source)) throw Error("Missing " + source);
  return source;
}

export function projectPlan(files) {
  let app;
  try { app = readApp(read, files); }
  catch (error) {
    if (error.line && !error.message.startsWith("app.toml line ")) error.message = "app.toml line " + error.line + " · " + error.message;
    throw error;
  }
  const account = app.account;
  if (!account) throw Error("Set account in app.toml.");
  const deployment = JSON.parse(app.manifest);
  const entry = app.pages?.entry;
  const profile = files.get("profile.json") ?? files.get("appstore/profile.json") ?? files.get("release/profile.json");
  const manifest = { name: app.name ?? (profile && json(profile).name) ?? account };
  if (entry) manifest.entry = entry;
  const units = app.units;
  const service = units.find(part => part.role === "service");
  const workspace = files.has("Cargo.toml") && files.has("client-plugin/api/Cargo.toml");
  for (const lib of app.libraries) {
    const mount = "libraries/" + lib.name;
    const pin = files.has("dependencies.lock") && json(files.get("dependencies.lock")).packages?.[mount];
    if (!lib.origin?.handle || lib.origin.handle !== pin?.handle)
      throw Error("Pin " + mount + " using its app.toml handle in dependencies.lock.");
  }
  for (const unit of units) {
    if (unit.stackSize || unit.ownHeaders || unit.uses.length)
      throw Error("Unsupported compiler settings for [" + unit.role + "] in this SDK profile.");
  }
  if (workspace && service) {
    // The prepared workspace fixes the supported graph and compiler options.
    // Both implementations share the Rust reflection, query and client crates.
    const validator = units.find(u => u.role === "validate");
    const cppSource = "services/" + account + ".cpp";
    const folders = { service:"service", query:"query-service", plugin:"client-plugin",
      ...(units.some(u => u.role === "cli") && {cli:"cli-view"}), ...(validator && {validate:"verify"}) };
    if (units.length !== Object.keys(folders).length) throw Error("Unexpected roles in " + account + " workspace.");
    for (const unit of units) {
      const expected = unit.language === "cpp" && unit.role === "service"
        ? cppSource : folders[unit.role];
      if (unit.source !== expected) throw Error("The prepared workspace requires " + expected + " for [" + unit.role + "].");
    }
    const implementation = service.language;
    const components = [];
    const add = (role, source, language="rust", dependencies=[]) => components.push({
      role, source, language, dependencies,
      account: account + (role === "query" ? "+1" : role === "verify" ? "+255" : "")
    });
    const deps = app.dependencies.filter(d=>!d.byBuild).map(d=>d.account);
    add("service",rustFile(files, "service"),"rust",deps);
    if (files.has(cppSource)) add("service",cppSource,"cpp",deps);
    for (const unit of units) {
      if (unit.role === "service") continue;
      add(unit.role === "validate" ? "verify" : unit.role, rustFile(files,unit.source));
    }
    add("types",rustFile(files,"core"));
    add("api",rustFile(files,"client-plugin/api"));
    add("ui",entry,"tsx");
    Object.assign(manifest,{components, implementation,
      cargo: "service-v1",
      ...(validator && {validator: readToml(files.get(validator.source + "/Cargo.toml")).package.name}),
      queries:"ui/queries",generated:"ui/generated",schema:"schema/schema.bin",sdl:"schema/schema.graphql",
      typescript:"strict"});
  } else if (units.length) {
    const cpp = units.filter(u=>u.language==="cpp");
    if (cpp.length) {
      // A prepared server ABI is fixed by the SDK. Only the implementation
      // source and the Rust clients are project-controlled.
      if (cpp.length!==2 || !["service","query"].every(role=>cpp.some(u=>u.role===role)) ||
          units.some(u=>u.language==="rust" && !["plugin","cli"].includes(u.role)) ||
          !units.some(u=>u.language==="rust"))
        throw Error("Use a prepared C++ service and query pair with Rust clients for " + account + ".");
      manifest.cppUnits=cpp.map(({role,source,sources,file})=>{
        if (!/^services\/[A-Za-z0-9_-]+\.cpp$/.test(source) ||
            sources.length!==1 || sources[0]!==source || !files.get(source)?.length)
          throw Error("Expected one C++ translation unit in services/ for " + role + ".");
        return {role,source,file,account:account+(role==="query"?"+1":"")};
      });
    }
    const {rust} = planProject(read,files,{app});
    Object.assign(manifest,{format:"units-v1", units:rust});
    if (entry) manifest.web = {};
  } else if (entry) {
    // A freestanding helper imported by the UI is never a server service.
    if (/\bfrom\s*["']pside:wasm["']/.test(text.decode(files.get(entry)))) {
      const helpers = [...files.keys()].filter(path=>/^services\/[\w-]+\.cpp$/.test(path));
      const [cpp] = helpers;
      const roots = ["services","src"].filter(d=>files.has(d+"/Cargo.toml"));
      if (roots.length + helpers.length !== 1) throw Error("Expected one freestanding module for pside:wasm.");
      const language = roots.length ? "rust" : "cpp";
      const source = roots.length ? rustFile(files,roots[0]) : cpp;
      manifest[language] = source;
      if (source.startsWith("services/")) manifest.artifacts = [{kind:language,source,path:"site/tables.wasm"}];
    }
    if (/\.(?:tsx?|mts)$/.test(entry)) manifest.typescript="strict";
  }
  return {app,manifest,deployment};
}
