// No network, filesystem or Git authority in the compiler. Both hosts provide
// immutable maps. The selected source revisions are provenance, never identity.
import { safePath, ordinaryBytes } from "./files.mjs";
import { base32, fileNode, folderNode } from "./provider-cid.mjs";
const json = b => JSON.parse(new TextDecoder("utf-8",{fatal:true}).decode(b));
const encoder = new TextEncoder();
const check = (ok, message) => { if (!ok) throw Error(message); };
const account = /^[a-z][a-z0-9-]{0,23}(?:\+[1-9]\d{0,2})?$/;
const root = /^(deps|libraries|inputs|ui|tests|rust)\/([^/]+)$/;
// These paths can also belong to the app. Only an explicit pin converts a
// directory into a read-only build input. Never mount a project, suite,
// worker entry, test adapter or served site path through these aliases.
const sourceRoots = /^(?:ui\/(?:psio|common|shared|vendor)|tests\/(?:vendor|psio)|rust\/vectors)$/;
const sourceFile = /\.(?:[cm]?[jt]sx?|css|md|txt)$/i;
const vectorFile = /\.(?:json|bin|md|txt)$/i;
const hash = /^bafybei[a-z2-7]{51}[aeimquy4]$/;
const plain = x => x && typeof x === "object" && !Array.isArray(x);
const validAccount = id => typeof id === "string" && account.test(id) && !/--|-($|\+)/.test(id) && !(Number(id.split("+")[1])>255);
export function packagePins(lock) {
  const pins = lock.packages === undefined ? {} : lock.packages;
  check(plain(pins) && Object.keys(pins).length <= 1024, "Invalid dependencies.lock packages");
  const used = new Set();
  for(const [mount, item] of Object.entries(pins)) {
    const [,kind,id] = root.exec(safePath(mount)) || [];
    const allowed = kind === "deps" ? validAccount(id)
      : kind === "libraries" || kind === "inputs" ? /^[a-zA-Z][a-zA-Z0-9_-]{0,62}$/.test(id)
      : sourceRoots.test(mount);
    check(allowed && !used.has(mount.toLowerCase()), "Invalid or duplicate package mount " + mount);
    used.add(mount.toLowerCase());
    check(plain(item) && validAccount(item.publisher) && typeof item.handle === "string" && hash.test(item.handle),
          "Invalid publisher or Files folder handle at " + mount);
    if (item.locations !== undefined)
      check(Array.isArray(item.locations) && item.locations.length<=16 &&
         item.locations.every(v=>typeof v==="string" && v.length<=2048 && /^https:\/\/[^\s\\@]+$/.test(v)),
         "Expected public HTTPS locations at "+mount);
    if(item.revision !== undefined)
      check(typeof item.revision==="string" && /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(item.revision), "Expected an immutable Git revision at "+mount);
  }
  return pins;
}

export function subtree(files,mount) {
  const result = new Map(), prefix = mount+"/";
  for (const [path,data] of files) if (path.startsWith(prefix)) result.set(path.slice(prefix.length),data);
  return result;
}

// Construct the exact UnixFS links, including child block sizes, used by the
// Files reader. Never trust a repository name or remote digest in their place.
export async function folderHandle(files) {
  check(files.size && files.size <= 16384, "Expected a non-empty Files folder");
  const root = new Map(), spellings=new Map();
  let bytes=0;
  for(const [p,b] of files){
    const parts=safePath(p).split("/");
    check(parts.length<=64 && b instanceof Uint8Array && (bytes+=b.byteLength)<=ordinaryBytes,"Invalid provider file or size at "+p);
    let parent=root,full="";
    for(const [n,part] of parts.entries()){
      full+="/"+part;
      const alias=full.toLowerCase().replace(/\.br$/,"");
      check((!spellings.has(alias)||spellings.get(alias)===full) && encoder.encode(part).length<=255,
            "Ambiguous provider path "+p);
      spellings.set(alias,full);
      if(n===parts.length-1){
        check(!parent.has(part),"Provider file collides with directory "+p);
        parent.set(part,b);
      }else{
        if(!parent.has(part))parent.set(part,new Map());
        parent=parent.get(part);
        check(parent instanceof Map, "Provider directory collides with file "+p);
      }
    }
  }
  async function dir(map){
    const children=[];
    for(const [name,value] of map){
      const item=value instanceof Map ? await dir(value) : await fileNode(value);
      children.push({...item,name:encoder.encode(name)});
    }
    return folderNode(children);
  }
  return base32((await dir(root)).cid);
}

export async function verifyPackage(mount,pin,tree) {
  const label=mount+" from @"+pin.publisher+" ("+pin.handle+")";
  check(tree.size,"Missing package "+label+". Run psidk deps fetch or select a local provider export.");
  if (sourceRoots.test(mount)) {
    for (const file of tree.keys()) {
      const ok = mount === "rust/vectors" ? vectorFile.test(file)
        : sourceFile.test(file) || (mount === "ui/vendor" && file === "versions.json");
      check(ok && !/(^|\/)(?:suite\.json|[^/]*chain\.json|[^/]*\.(?:test|spec)\.[^/]+)$/i.test(file),
        "Unsupported provider source at " + mount + "/" + file);
    }
  }
  const actual=await folderHandle(tree);
  check(actual===pin.handle,"CID mismatch for "+label+"; found "+actual);
}
async function verifyRoot(files, lock) {
  const pins = packagePins(lock);
  for (const name of files.keys()) {
    const m=/^((?:inputs|deps|libraries)\/[^/]+)\//.exec(name);
    if (m) check(Object.hasOwn(pins,m[1]),"Pin "+m[1]+" by Files CID in dependencies.lock");
  }
  for(const [mount,pin] of Object.entries(pins))
    await verifyPackage(mount,pin,subtree(files,mount));
  if (pins["inputs/simulator"]) {
    const raw=files.get("inputs/simulator/live.lock");
    const lock=raw ? json(raw) : {};
    check(plain(lock),"Invalid simulator plugin list");
    for(const [name,data] of subtree(files,"inputs/simulator")){
      if(!name.endsWith(".wasm") || name==="test-chain.wasm") continue;
      const id=name.slice(0,-5);
      const digest=new Uint8Array(await crypto.subtle.digest("SHA-256",data));
      const sha=Array.from(digest,n=>n.toString(16).padStart(2,"0")).join("");
      check(validAccount(id) && Object.hasOwn(lock,id) && lock[id]?.sha256 === sha,
        "Unreviewed simulator module "+name);
    }
    fixtureOptions(files);
  }
  return pins;
}

// Plan only from the user's original project. A downloaded package cannot
// introduce new roots, extra requests, or authority over another project.
const readPins = files => files.has("dependencies.lock") ? json(files.get("dependencies.lock")) : {};
function scopes(files, root = readPins(files)) {
  const projects = [["", root]];
  for (const [name,bytes] of files) {
    const match=/^(providers|(?:ui\/examples|(?:ui\/)?templates)\/[A-Za-z0-9_-]+)\/dependencies\.lock$/.exec(name);
    if (!match) continue;
    const base=match[1];
    check(base==="providers" || files.has(base+"/app.toml"),"Missing embedded app.toml at "+base);
    projects.push([base+"/", json(bytes)]);
  }
  return projects;
}
function mounts(files) {
  const result=[];
  for(const [prefix,lock] of scopes(files)) {
    check(lock?.format===1 || !files.has(prefix+"dependencies.lock"),"Invalid "+prefix+"dependencies.lock");
    for(const [mount,pin] of Object.entries(packagePins(lock))) {
      check(result.length < 1024, "Too many package mounts");
      result.push([prefix+mount,pin,mount]);
    }
  }
  return result;
}
export function packageEntries(files) {
  return mounts(files).map(([path,pin]) => [path,pin]);
}
// A checkout consists of developer-owned files and immutable pins. A mount
// only lives in a verified working view. Never walk a provider's own locks,
// or remove a similarly named file outside the exact declared directory.
export function thinProject(files) {
  const roots = new Set(packageEntries(files).map(([path]) => path));
  const source = new Map();
  for (const [path,data] of files) {
    let end = path.lastIndexOf("/");
    while (end > 0 && !roots.has(path.slice(0,end))) end=path.lastIndexOf("/",end-1);
    if (end < 1) source.set(path,data);
  }
  return source;
}

// A release must be canonical even if someone supplied matching provider
// files. This also prevents a supplied archive from populating shared storage.
export function checkSnapshot(source) {
  check(thinProject(source).size===source.size,
    "A source snapshot must reference dependencies by CID. Remove bundled provider files.");
  return source;
}

// Only the editor can read its own offline store. The native host passes
// the verified in-memory tree via its isolated adapter. Neither path fetches.
export async function workingProject(files) {
  const roots = packageEntries(files);
  if (!roots.length) return files;
  const available = new Set();
  for (const [path] of roots)
    if ([...files.keys()].some(key=>key.startsWith(path+"/"))) available.add(path);
  if (available.size === roots.length || typeof indexedDB === "undefined") {
    await verifyPackages(files);
    return files;
  }
  const {restoreProviders} = await import("./provider-cache.mjs");
  return restoreProviders(files);
}

export async function verifyPackages(files,lock = readPins(files)) {
  const roots = scopes(files,lock);
  const pins = await verifyRoot(files,lock);
  for (const [prefix,sub] of roots.slice(1)) {
    check(sub?.format===1, "Invalid "+prefix+"dependencies.lock");
    await verifyRoot(subtree(files,prefix.slice(0,-1)),sub);
  }
  return pins;
}
export async function materialize(files, load){
  const entries=mounts(files), out=new Map(files), fetched=new Map();
  let total=0;
  for (const b of files.values()) total+=b.length;
  // Check existing copies first. An incomplete or changed mount is an error,
  // even when another mount contains the correct version.
  for(const [path,pin] of entries) {
    const tree=subtree(files,path);
    if(!tree.size) continue;
    await verifyPackage(path,pin,tree);
    fetched.set(pin.handle,tree);
  }
  for (const [path,pin,mount] of entries) {
    if(subtree(files,path).size) continue;
    if(!fetched.has(pin.handle)){
      const tree=await load(pin,mount,path);
      await verifyPackage(path,pin,tree??new Map());
      fetched.set(pin.handle,tree);
    }
    for(const [name,b] of fetched.get(pin.handle)){
      const file=safePath(path+"/"+name);
      check(!out.has(file) && !files.has(path) && (total+=b.length)<=ordinaryBytes && out.size<16384, "Conflicting or oversized closure at "+file);
      out.set(file,b.slice());
    }
  }
  await verifyPackages(out);
  return out;
}

export async function simulator(files) {
  const pins = await verifyPackages(files);
  const root = "inputs/simulator";
  check(pins[root], "Pin the simulator in dependencies.lock to run chain scenarios");
  return async name => {
    const data = files.get(root + "/" + safePath(name));
    check(data, "Missing simulator fixture " + name);
    return data;
  };
}

// Verified separately from the compiler's generated outputs. Never count a
// binary supplied by a provider as a compiler result. In particular, only the
// isolated simulator may load these Wasms, never the release pipeline.
export function providerData(pins,path) {
  const mount = path.split("/").slice(0,2).join("/");
  return Object.hasOwn(pins, mount) && /^(?:libraries\/[^/]+\/schema\.bin|deps\/[^/]+\/query\.bin|inputs\/simulator\/[a-z0-9+-]+\.wasm|inputs\/debugger\/debug-service\.wasm)$/.test(path);
}

// The recipe selects isolated, built-in preview features. A consuming
// application never provides a host callback or Javascript loader.
export function fixtureOptions(files) {
  const raw=files?.get("inputs/simulator/fixture.json");
  if (!raw) return {};
  const recipe=json(raw);
  check(plain(recipe) && recipe.format===1 &&
    Object.keys(recipe).every(k => k==="format" ||
      (["passes","seed"].includes(k) && typeof recipe[k]==="boolean")),
    "Invalid simulator fixture.json");
  return recipe;
}
