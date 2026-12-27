import { recordedProfile, stampProfile } from "../build-profiles.mjs";
// Compile source-only network packages with one site and separately named
// companion services. The deployment host alone controls system ownership.
import { extractSource, withSource, buildWithArtifacts as primary } from "./unit-project.mjs";
import { compileUnits } from "./units.mjs";
import { unitDriver } from "./unit-driver.mjs";
import { localInput } from "./project.mjs";
import { checkPinned } from "./network-pinned.mjs";
import { fingerprint } from "./files.mjs";
import { sha256 } from "./interface-compat.mjs";
export { extractSource, withSource };
const decode = b => new TextDecoder("utf-8",{fatal:true}).decode(b);
const json = b => JSON.parse(decode(b));
const encode = s => new TextEncoder().encode(s);
const wire = o => encode(JSON.stringify(o));
function invariant(ok,msg){if(!ok)throw Error(msg)}
async function compile(source,log,context) {
  const {format,network, ...manifest} = json(source.get("pside.json"));
  invariant(format==="network-v1" && /^[A-Z][A-Za-z0-9]{0,47}$/.test(network?.name??""),"Expected the installed network package name.");
  const groups=network.companions??[];
  invariant(Array.isArray(groups) && groups.length<=8,"Invalid companion service list.");
  const project=new Map(source);
  project.set("pside.lock", await localInput("sdk/units.lock"));
  project.set("pside.json", wire({...manifest,format:"units-v1"}));
  const out=await primary(project,log,undefined,context);
  const app=json(source.get("psibase.json"));
  if(app.site?.["single-page"] && manifest.web) {
    const html=decode(out.files.get("site/index.html")).replace(/(href|src)="\.\/(app\.(?:js|css))"/g,'$1="/$2"');
    out.files.set("site/index.html",encode(html));
  }
  for(const {account,units} of groups) {
    invariant(typeof account==="string" && /^[a-z][a-z0-9-]{0,23}$/.test(account) &&
        !out.files.has("server/"+account+".wasm"),"Invalid or duplicate companion account.");
    invariant(Array.isArray(units) && units.filter(u=>u.role==="service").length===1 &&
        units.every(u=>["library","service","query"].includes(u.role)), "Expected a service graph for @"+account);
    const part=new Map(project);
    part.set("pside.json",wire({format:"units-v1",units}));
    part.set("psibase.json",wire({account}));
    const {driver,graph}=await unitDriver(part,log,context);
    const output=await compileUnits(part,driver,graph,log);
    for(const [path,bytes] of output) {
      invariant(!out.files.has(path),"Duplicate output "+path);
      out.files.set(path,bytes);
    }
  }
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
