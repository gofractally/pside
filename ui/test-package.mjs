// A test's chain gets the project's own services the way it gets any other:
// by installing a package. This is that package, built from this checkout's
// release files: its service entries and its install steps, with the folder
// index a package registry reads. It is installed nowhere but on a test's
// chain. The app's pages are not in it: a suite that needs them names a
// second package, which holds the app's folder as well.
import {base32, fileNode} from "./provider-cid.mjs";

const encode = value => new TextEncoder().encode(typeof value === "string" ? value : JSON.stringify(value));
const check = (ok, message) => { if (!ok) throw Error(message); };
const hex = async bytes => Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", bytes)),
  b => b.toString(16).padStart(2, "0")).join("");

let table;
function crc32(bytes) {
  table ??= Uint32Array.from({length:256}, (_, n) => {
    for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1;
    return n >>> 0;
  });
  let crc = 0xffffffff;
  for (const byte of bytes) crc = table[(crc ^ byte) & 255] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

// Every entry is stored as it is, dated 1980-01-01: the archive is a
// function of its entries alone.
function archive(entries) {
  const parts = [], directory = [];
  let offset = 0;
  const record = (signature, fields, name) => {
    const out = new Uint8Array(4 + fields.reduce((n, [size]) => n + size, 0) + name.length);
    const view = new DataView(out.buffer);
    view.setUint32(0, signature, true);
    let at = 4;
    for (const [size, value] of fields) {
      if (size === 2) view.setUint16(at, value, true); else view.setUint32(at, value, true);
      at += size;
    }
    out.set(name, at);
    return out;
  };
  for (const [path, data] of entries) {
    const name = encode(path), crc = crc32(data);
    const common = [[2, 20], [2, 0x800], [2, 0], [2, 0], [2, 0x21], [4, crc], [4, data.length], [4, data.length], [2, name.length], [2, 0]];
    const local = record(0x04034b50, common, name);
    directory.push(record(0x02014b50, [[2, 20], ...common, [2, 0], [2, 0], [2, 0], [4, 0], [4, offset]], name));
    parts.push(local, data);
    offset += local.length + data.length;
  }
  const size = directory.reduce((n, d) => n + d.length, 0);
  parts.push(...directory, record(0x06054b50,
    [[2, 0], [2, 0], [2, directory.length], [2, directory.length], [4, size], [4, offset], [2, 0]], new Uint8Array()));
  const out = new Uint8Array(offset + size + 22);
  let at = 0;
  for (const part of parts) { out.set(part, at); at += part.length; }
  return out;
}

// `release` is what a build of the project gives; `name` is what its tests
// call the package. The answer is the folder a test's package path names.
// `pages` names a second package: the same, and the release whole as the
// app's folder, the way an install keeps it in the account's files, with
// psibase.json at its top and the pages under site/. A chain that installs
// that one answers the app's pages, and stores the folder to do it.
export async function testPackage(name, release, {pages} = {}) {
  for (const given of pages === undefined ? [name] : [name, pages])
    check(typeof given === "string" && /^[A-Za-z][A-Za-z0-9-]{0,62}$/.test(given), "Invalid test package name " + given);
  check(pages !== name, "The package with the app's pages has a name of its own.");
  const manifest = JSON.parse(new TextDecoder().decode(release.get("psibase.json")));
  const account = manifest.account, code = Object.entries(manifest.code ?? {});
  check(/^[a-z][a-z0-9-]*$/.test(account) && code.length, "This project builds no service for its tests.");
  const targets = code.map(([, suffix]) => suffix);
  check(new Set(targets).size === targets.length &&
    targets.every(t => t === "" || /^\+[1-9][0-9]{0,2}$/.test(t) && Number(t.slice(1)) <= 255),
    "Invalid service accounts in psibase.json.");
  const entries = [];
  for (const [path, suffix] of code) {
    check(/^server\/[a-zA-Z0-9_-]+\.wasm$/.test(path) && release.has(path), "Missing service module " + path);
    const service = account + suffix;
    const schema = JSON.parse(new TextDecoder().decode(release.get(path.replace(/\.wasm$/, ".schema.json"))));
    check(schema.service === service, path + " carries the schema of another account.");
    const server = !suffix && targets.includes("+1") ? account + "+1" : null;
    const prefix = "service/" + service.replace("+", "/");
    entries.push([prefix + ".wasm", release.get(path)], [prefix + ".json", encode({flags:[], server, schema})]);
  }
  // The install steps of psibase.json are sent as on any install: by the
  // app's account, in their order, after the code is set.
  const steps = manifest.install ?? [];
  const name_ = value => typeof value === "string" && value.length > 0;
  check(Array.isArray(steps) && steps.every(step => step && typeof step === "object" && !Array.isArray(step) &&
    name_(step.service) && name_(step.method) && Object.keys(step).every(key => ["service", "method", "arguments"].includes(key)) &&
    (step.arguments === undefined || step.arguments && typeof step.arguments === "object" && !Array.isArray(step.arguments))),
    "Invalid install steps in psibase.json.");
  if (steps.length) entries.push(["script/postinstall.json",
    encode(steps.map(step => ({sender:account, service:step.service, method:step.method, data:step.arguments ?? {}})))]);
  const services = targets.map(t => account + t);
  const folder = [...release].map(([path, bytes]) => ["site/" + account + "/" + path, bytes]);
  const out = new Map(), index = [];
  for (const [title, files] of pages === undefined ? [[name, entries]] : [[name, entries], [pages, [...entries, ...folder]]]) {
    const meta = {name:title, version:"0.0.0", scope:"network", description:title + ", built for its tests",
      depends:[], accounts:[...new Set([account, ...services])], services, exports:[]};
    const file = title + ".psi";
    const bytes = archive([["meta.json", encode(meta)], ...files.sort(([a], [b]) => a < b ? -1 : 1)]);
    out.set(file, bytes);
    index.push({...meta, file, sha256:await hex(bytes), ipfs:base32((await fileNode(bytes)).cid)});
  }
  return out.set("index.json", encode(index));
}
