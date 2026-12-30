// The provider's CID pins a reflected service/query ABI and its headers.
// The compiler, linker and platform sysroot are independently pinned by the SDK.
import {projectPlan} from "./app-plan.mjs";
import {localInput} from "./project.mjs";
import {embedSchemas, verifySchemas} from "./schema.mjs";

const text=new TextDecoder("utf8",{fatal:true});
const enc=new TextEncoder();
const json=data=>JSON.parse(text.decode(data));
const wire=value=>enc.encode(JSON.stringify(value)+"\n");
const digest=async bytes=>Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",bytes)),
  n=>n.toString(16).padStart(2,"0")).join("");
const check=(ok,why)=>{ if(!ok) throw Error(why); };

export async function prepareUnitCpp(project,read=localInput) {
  const {app,manifest}=projectPlan(project);
  const mount="inputs/"+app.account;
  const metadata=project.get(mount+"/cpp-targets.json");
  check(metadata && metadata.length<=4*1024*1024,"Missing or oversized "+mount+"/cpp-targets.json");
  const prepared=json(metadata);
  const pins=json(await read("sdk/cargo/psidk.json"));
  check(prepared.format===1 && ["clang.wasm","wasm-ld.wasm","service.pack"]
    .every(name=>prepared.pins[name]===pins[name] && /^[a-f0-9]{64}$/.test(pins[name])),
    "The prepared C++ schemas require the matching compiler and platform headers.");
  const inputs=new Map();
  check(prepared.headers && typeof prepared.headers==="object" && !Array.isArray(prepared.headers),
    "Invalid C++ provider headers");
  for (const [path,hash] of Object.entries(prepared.headers)) {
    check(/^include\/(?:[A-Za-z0-9_-]+\/)*[A-Za-z0-9_-]+\.hpp$/.test(path),"Invalid C++ header "+path);
    const header=project.get(mount+"/"+path);
    check(header && header.length<=4*1024*1024 && await digest(header)===hash,
      "Missing or stale reflected C++ header "+path);
    inputs.set(mount+"/"+path,header);
    // Optional native test mirrors must agree with the compiled header.
    const mirror=project.get("native/cpp/"+path);
    if (mirror) check(await digest(mirror)===hash,"Stale native header mirror "+path);
  }
  for(const [path,bytes] of project) {
    if(!/^services\/[A-Za-z0-9_-]+\.(?:cpp|hpp|h|inc|tpp|hh)$/.test(path)) continue;
    check(bytes.length<=4*1024*1024,"Oversized C++ input "+path);
    const code=text.decode(bytes);
    check(!/^\s*#\s*(?:define|undef)\s+PSIBASE_DISPATCH\b/m.test(code),
      "Do not override the prepared dispatcher in "+path);
    inputs.set(path,bytes);
  }
  const units=[];
  for(const unit of manifest.cppUnits) {
    const {role,account,source}=unit;
    const target=prepared.targets[account];
    check(target?.role===role && target.schema.service===account &&
      (role!=="query" || target.schema.actions.serveSys) &&
      Object.hasOwn(prepared.headers,"include/"+target.header),
      "Missing prepared C++ "+role+" for @"+account);
    const code=text.decode(inputs.get(source));
    const entries=[...code.matchAll(/^\s*PSIBASE_DISPATCH\s*\(\s*([A-Za-z0-9_:]+)\s*\)/gm)];
    check(entries.length===1 && entries[0][1]===target.type,
      "Expected PSIBASE_DISPATCH("+target.type+") in "+source);
    // Force the reflected header first. Only top-level service sources are
    // mounted, so the app cannot substitute an alternate header tree.
    inputs.set(source,enc.encode("#include <"+target.header+">\n#line 1\n"+code));
    const info={flags:[],server:role==="service"?account+"+1":null,schema:target.schema};
    const reference=project.get(source.replace(/\.cpp$/, ".json"));
    if (reference) {
      const copy=json(reference);
      check(copy.flags?.length===0 && (copy.server??null)===info.server &&
        JSON.stringify(copy.schema)===JSON.stringify(target.schema),
        "The reference ABI in "+source.replace(/\.cpp$/, ".json")+" differs from its provider.");
    }
    units.push({...unit,info});
  }
  return {inputs,units};
}

export async function compileUnitCpp(project,driver,files,log) {
  const {inputs,units}=await prepareUnitCpp(project);
  // A hosted units module loads the shared compiler beside the units folder.
  // The native scheduler has already run the equivalent restricted WASI jobs.
  const compile=driver.cpp ?? (async (_,source)=>{
    const {compileCppService}=await import("../cpp-service.mjs");
    return compileCppService(inputs,source,log,driver.cache,new Map(),driver.debug);
  });
  for (const {source,role,file,info} of units) {
    const raw=await compile(role,source);
    check(raw?.length,"Compiler returned no "+role+" module for "+source);
    const sections=new Map([["service.schema.json",wire(info)]]);
    const wasm=embedSchemas(raw,sections);
    verifySchemas(wasm,sections);
    const sidecar=file.replace(/\.wasm$/, ".schema.json");
    check(!files.has(file)&&!files.has(sidecar),"Duplicate C++ product "+file);
    files.set(file,wasm);
    files.set(sidecar,wire(info.schema));
  }
}
