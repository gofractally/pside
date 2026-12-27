import { recordedProfile, stampProfile } from "../build-profiles.mjs";
import { checkDependencies } from "./extension-inputs.mjs";
// Build network packages from locked web, Rust and optional native C++ sources.
// Reuse the network compiler for Rust units, web assets and companions.
import { extractSource, withSource } from "./network-project.mjs";
import { checkPinned } from "./extended-pinned.mjs";
import { describeCheck, resolveInterfaces } from "./interface-project.mjs";
import { libraryPlan } from "./project-libraries.mjs";
import { fingerprint } from "./files.mjs";
import { buildSystem } from "./extended-build.mjs";
import { generateDocs,readDocs } from "./schema-docs.mjs";
import { sha256 } from "./interface-compat.mjs";
import { embedSchemas, verifySchemas } from "./schema.mjs";
export { extractSource, withSource };
const json = b => JSON.parse(new TextDecoder("utf-8",{fatal:true}).decode(b));
const wire = obj => new TextEncoder().encode(JSON.stringify(obj));
function check(ok,msg) { if (!ok) throw Error(msg); }

async function compile(source,log,context) {
  const { network } = json(source.get("pside.json"));
  const app = json(source.get("psibase.json"));
  const { imports, generated } = await resolveInterfaces(source);
  const libraries = Object.fromEntries(await libraryPlan(source));
  check(Array.isArray(network.interfaces), "Declare the required service interfaces.");
  const required = new Set([...network.interfaces,...Object.keys(app.dependencies ?? {})]);
  for (const name of required)
    check(Object.hasOwn(imports,name), "Pin @"+name+" in Dependencies before building.");
  const report = await checkDependencies(source);
  check(report.ok, describeCheck(report));
  log("Dependencies  "+report.rows.length+" service interfaces checked");
  const out = await buildSystem(source, log, context);
  if (network.cpp !== undefined) {
    const { compileCppService } = await import("./cpp-service.mjs");
    const units = network.cpp;
    check(Array.isArray(units) && units.length >= 1 && units.length <= 2,
      "Expected a primary C++ service with an optional query service.");
    for (const [index, path] of units.entries()) {
      const name = app.account + (index ? "+1" : "");
      const dest = "server/"+name+".wasm";
      check(/^services\/[a-zA-Z0-9_/-]+\.cpp$/.test(path) && !out.files.has(dest),
        "Invalid or duplicate C++ service for @"+name);
      const info = json(source.get(path.replace(/\.cpp$/, ".json")));
      check(info.schema?.service === name && info.flags?.length === 0 &&
        (info.server ?? null) === (index || units.length===1 ? null : app.account+"+1") &&
        (!index || info.schema.actions?.serveSys), "Invalid C++ metadata for @"+name);
      const sections = new Map([["service.schema.json", wire(info)]]);
      const raw = await compileCppService(source, path, log, context.cache, generated, context.recipe?.name === "debug", context.recipe?.optLevel);
      const wasm = embedSchemas(raw, sections);
      verifySchemas(wasm, sections);
      check(WebAssembly.validate(wasm),"Invalid C++ output for @"+name);
      out.files.set(dest, wasm);
      out.files.set("schema/"+app.account+(index?"-rpc":"")+".json", wire(info));
    }
  }
  for (const [name,bytes] of [...out.files]) {
    if(!name.startsWith("schema/") || !name.endsWith(".json"))continue;
    const stem = name.slice(7,-5);
    const path = "docs/"+stem+".rs";
    if(!source.has(path) && !network.requireDocs) continue;
    check(source.has(path),"Add API descriptions to "+path);
    const encoded = await generateDocs(bytes,[{path,language:"rust",data:source.get(path)}],source);
    check(encoded,"Missing API annotations in "+path);
    const doc=await readDocs(encoded,bytes);
    for (const key of Object.keys(json(bytes).schema.actions)) {
      const item=doc.actions[key];
      check(item?.description && item?.auth && item?.returns,"Document "+stem+"."+key+" including authorization and return value.");
    }
    out.files.set("schema/"+stem+".docs.json",encoded);
    log("Docs  "+doc.service+" · "+Object.keys(doc.actions).length+" actions checked against the embedded schema");
  }
  const modules = {};
  for (const [p,b] of out.files) if (p.endsWith(".wasm")) modules[p] = await sha256(b);
  out.files.set("interfaces/imports.json",wire({format:1,interfaces:imports,libraries,modules}));
  return out;
}
export async function buildWithArtifacts(source,log=()=>{},previewCache,context={}) {
  await checkPinned(source);
  return compile(source,log,context);
}
export async function verifyBundle(bundle,log=()=>{},expectedProfile) {
  const source=extractSource(bundle);
  const actual=new Map([...bundle].filter(([key])=>!key.startsWith("source/")));
  const sdk=await checkPinned(source);
  const buildProfile = recordedProfile(source, actual, expectedProfile);
  const rebuilt = await compile(source, log, {recipe: buildProfile});
  stampProfile(rebuilt.files, source, buildProfile);
  const files=[];
  for(const path of [...new Set([...actual.keys(),...rebuilt.files.keys()])].sort()) {
    const a=actual.get(path),b=rebuilt.files.get(path);
    const got=a&&await sha256(a),expected=b&&await sha256(b);
    const status=!a?"missing":!b?"unexpected":got===expected?"match":"changed";
    files.push({path,actual:got,expected,status,actualSize:a?.length,expectedSize:b?.length,kind:source.has(path) && got===await sha256(source.get(path))?"static":"generated"});
  }
  const matched=files.filter(f=>f.status==="match").length;
  const changed=files.length-matched, ok=changed===0;
  return {buildProfile,account:rebuilt.account,source:await fingerprint(source),release:await fingerprint(actual),locked:true,sdk,files,ok,
    status:ok?"verified":"mismatch",summary:ok?matched+" files match the rebuild":changed+" files differ",
    errors:[],counts:{matched,changed,unverified:0,generated:files.filter(f=>f.kind==="generated"&&f.status==="match").length}};
}
