// A project selects data by Files CID. It cannot introduce a tool, an
// arbitrary mount path, a compiler flag or a new ABI into the SDK.
import {base32, fileNode, folderNode} from "./provider-cid.mjs";
import {platformABI} from "./platform-abi.mjs";

const encode = new TextEncoder();
const decode = new TextDecoder("utf-8", {fatal:true});
// The SDK holds no library of Psibase. A platform supplies them all, built
// from one Psibase commit: the library or the macro module of a crate named
// psibase, psibase_*, psio or psio_*, and event_wire, Psibase's packing of an
// event with its readers. Its abi.json lists them.
const named = "(?:(?:psibase|psio)(?:_[a-z0-9]+)*|event_wire)";
const guest = new RegExp("^(?:lib(" + named + ")(?:-[0-9a-f]{16})?\\.rlib|(" + named + ")-[0-9a-f]{16}\\.wasm)$");
// A workspace's bookkeeping crate has no code of Psibase: it stays an SDK input.
export const guestCrate = file => {
  const m = typeof file === "string" ? guest.exec(file) : null;
  const crate = m ? m[1] ?? m[2] : undefined;
  return crate?.endsWith("_workspace_hack") ? undefined : crate;
};
export const guestLimit = 24;
export const platformLimit = name => name === "abi.json" ? 1024 * 1024 : 128 * 1024 * 1024;
const label = file => "/deps/" + file;
const check = (ok,message) => { if (!ok) throw Error(message); };
const hash = async bytes => Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", bytes)),
  b => b.toString(16).padStart(2,"0")).join("");
const jsonHash = value => hash(encode.encode(JSON.stringify(value)));

function checkPin(pin) {
  check(pin && Object.keys(pin).sort().join(",") === "abi,format,handle" && pin.format === 1 &&
    typeof pin.handle === "string" && /^bafybei[a-z2-7]{52}$/.test(pin.handle) &&
    typeof pin.abi === "string" && /^[a-f0-9]{64}$/.test(pin.abi),
    "Expected a format 1 platform.lock with a Files folder handle and ABI digest.");
  check(pin.abi === platformABI.abiSha256, "This platform requires a different compiler ABI.");
  return pin;
}

export function readPlatformLock(bytes) {
  check(bytes instanceof Uint8Array, "This project needs platform.lock.");
  check(bytes.length <= 4096, "Oversized platform.lock.");
  let pin;
  try {
    const text = decode.decode(bytes);
    // The three fields are scalars, with no escaped or repeated keys.
    if (text.includes("\\") || text.split(":").length !== 4) throw Error();
    pin = JSON.parse(text);
  } catch { throw Error("Invalid platform.lock."); }
  return checkPin(pin);
}

// The names a platform folder holds, from its abi.json alone: the list is
// read before any library, and held to the folder's CID with them.
export function platformFiles(manifestBytes) {
  check(manifestBytes instanceof Uint8Array && manifestBytes.byteLength &&
    manifestBytes.byteLength <= platformLimit("abi.json"), "Missing or oversized platform input abi.json");
  let manifest;
  try { manifest = JSON.parse(decode.decode(manifestBytes)); }
  catch { throw Error("Invalid platform abi.json."); }
  const guests = manifest?.guests;
  check(Array.isArray(guests) && guests.length >= 1 && guests.length <= guestLimit,
    "Expected the platform's libraries in abi.json.");
  const crates = new Set(), files = [];
  for (const entry of guests) {
    const file = typeof entry?.path === "string" && entry.path.startsWith("/deps/") ? entry.path.slice(6) : undefined;
    const crate = guestCrate(file);
    check(crate && !crates.has(crate), "Unexpected platform library " + entry?.path);
    check(!files.length || files.at(-1) < file, "Platform libraries are listed in the order of their names.");
    crates.add(crate);
    files.push(file);
  }
  check(crates.has("psibase"), "A platform holds the psibase library.");
  return {manifest, files:["abi.json", ...files]};
}

// The same verifier is used for native, browser and offline imports. Only a
// checked subset is returned. Source metadata and recipes are informational.
export async function verifyPlatform(pin, tree) {
  checkPin(pin);
  check(tree instanceof Map, "Wrong platform file set.");
  const {manifest, files} = platformFiles(tree.get("abi.json"));
  check(tree.size === files.length && files.every(name => tree.has(name)), "Wrong platform file set.");
  const children = [];
  for (const name of files) {
    const data = tree.get(name);
    check(data instanceof Uint8Array && data.byteLength && data.byteLength <= platformLimit(name),
      "Missing or oversized platform input " + name);
    children.push({...await fileNode(data), name:encode.encode(name)});
  }
  check(base32((await folderNode(children)).cid) === pin.handle, "Platform Files CID mismatch.");
  const abi = platformABI.abi;
  check(manifest?.format === 1 && manifest.compiler === abi.compiler.sha256 &&
    manifest.target === abi.target, "Platform compiler or target mismatch.");
  const compatibility = manifest.compatibility;
  check(platformABI.format === "psidk-platform-compatibility-v2" && compatibility?.format === platformABI.format &&
    compatibility.abiSha256 === pin.abi && await jsonHash(abi) === pin.abi &&
    await jsonHash(compatibility.abi) === pin.abi, "Platform ABI dependency mismatch.");
  const guests = [];
  for (const [index,name] of files.slice(1).entries()) {
    const data = tree.get(name);
    const entry = manifest.guests[index];
    check(entry.path === label(name) && entry.size === data.length &&
      entry.sha256 === await hash(data), "Platform library path, size or digest mismatch: " + name);
    guests.push({path:label(name), sha256:entry.sha256, size:data.length});
  }
  return {format:1, compiler:abi.compiler.sha256, target:abi.target, guests};
}

const crateOf = path => {
  const m = /^\/deps\/(?:lib([a-z][a-z0-9_]*)(?:-[0-9a-f]{16})?\.rlib|([a-z][a-z0-9_]*)-[0-9a-f]{16}\.wasm)$/.exec(path);
  return m ? m[1] ?? m[2] : undefined;
};
export function assemblePlatform(base, manifest) {
  check(Array.isArray(manifest?.guests) && manifest.guests.length &&
    manifest.guests.every(g => guestCrate(g.path?.slice(6)) && g.path.startsWith("/deps/")), "Unexpected platform mount.");
  check(base.compilerSha256 === manifest.compiler && base.target === manifest.target,
    "Platform and compiler targets differ.");
  const supplied = new Set(manifest.guests.map(g => guestCrate(g.path.slice(6))));
  check(supplied.size === manifest.guests.length, "Unexpected platform mount.");
  check(!base.files.some(f => supplied.has(crateOf(f.path))) &&
    !Object.keys(base.bindings ?? {}).some(name => supplied.has(name)),
    "A platform library would shadow a compiler input.");
  const files = [...base.files,...manifest.guests].sort((a,b)=>a.path<b.path?-1:a.path>b.path?1:0);
  return {...base, files};
}

// The library bytes are external to the project and the pinned compiler.
// Both identities must contribute to cache hits, even on an unchanged source.
export async function platformCacheKey(project, sdk) {
  const {handle,abi} = readPlatformLock(project.get("platform.lock"));
  return jsonHash(["pside-platform-v1",sdk,handle,abi]);
}
