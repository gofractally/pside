// A project selects data by Files CID. It cannot introduce a tool, a module,
// an arbitrary mount path, a compiler flag or a new ABI into the SDK.
import {base32, fileNode, folderNode} from "./provider-cid.mjs";
import {platformABI} from "./platform-abi.mjs";

const encode = new TextEncoder();
const decode = new TextDecoder("utf-8", {fatal:true});
export const guestFiles = Object.freeze([
  "libpsibase.rlib", "libpsibase_service-93cb2e1d71b05438.rlib",
]);
export const platformFiles = Object.freeze(["abi.json", ...guestFiles]);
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

// The same verifier is used for native, browser and offline imports. Only a
// checked subset is returned. Source metadata and recipes are informational.
export async function verifyPlatform(pin, tree) {
  checkPin(pin);
  check(tree instanceof Map && tree.size === platformFiles.length, "Wrong platform file set.");
  const children = [];
  for (const name of platformFiles) {
    const data = tree.get(name);
    check(data instanceof Uint8Array && data.byteLength && data.byteLength <= platformLimit(name),
      "Missing or oversized platform input " + name);
    children.push({...await fileNode(data), name:encode.encode(name)});
  }
  check(base32((await folderNode(children)).cid) === pin.handle, "Platform Files CID mismatch.");
  let manifest;
  try { manifest = JSON.parse(decode.decode(tree.get("abi.json"))); }
  catch { throw Error("Invalid platform abi.json."); }
  const abi = platformABI.abi;
  check(manifest?.format === 1 && manifest.compiler === abi.compiler.sha256 &&
    manifest.target === abi.target, "Platform compiler or target mismatch.");
  const compatibility = manifest.compatibility;
  check(platformABI.format === "psidk-platform-compatibility-v1" && compatibility?.format === platformABI.format &&
    compatibility.abiSha256 === pin.abi && await jsonHash(abi) === pin.abi &&
    await jsonHash(compatibility.abi) === pin.abi, "Platform ABI dependency mismatch.");
  check(Array.isArray(manifest.guests) && manifest.guests.length === guestFiles.length,
    "Expected exactly two platform libraries.");
  const guests = [];
  for (const [index,name] of guestFiles.entries()) {
    const data = tree.get(name);
    const entry = manifest.guests[index];
    check(entry?.path === label(name) && entry.size === data.length &&
      entry.sha256 === await hash(data), "Platform library path, size or digest mismatch: " + name);
    guests.push({path:label(name), sha256:entry.sha256, size:data.length});
  }
  return {format:1, compiler:abi.compiler.sha256, target:abi.target, guests};
}

export function assemblePlatform(base, manifest) {
  check(manifest?.guests?.length === guestFiles.length &&
    guestFiles.every((file,i)=>manifest.guests[i].path === label(file)), "Unexpected platform mount.");
  check(base.compilerSha256 === manifest.compiler && base.target === manifest.target,
    "Platform and compiler targets differ.");
  check(!base.files.some(f=>/^\/deps\/libpsibase(?:_service)?(?:-[a-z0-9]+)?\.rlib$/i.test(f.path)),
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
