// A project's Rust tests run on the tester of the network it targets: the
// node's own engine as one module, with the packages its test chains
// install. A network builds both from its Psibase commit as one Files
// folder. The project's tester.lock names that folder and nothing else.
import {base32, fileNode, folderNode} from "./provider-cid.mjs";

const encode = new TextEncoder();
const decode = new TextDecoder("utf-8", {fatal:true});
const check = (ok, message) => { if (!ok) throw Error(message); };
const MiB = 1024 * 1024;
export const testerIndex = "index.json";
const INDEX = testerIndex;
export const testerModule = "psitestw.wasm";
export const testerPackages = 255;
export const testerLimit = name => (name === INDEX ? 4 : 64) * MiB;
const packageFile = name => typeof name === "string" && /^[A-Za-z][A-Za-z0-9-]{0,62}\.psi$/.test(name);
export const testerFile = name => name === INDEX || name === testerModule || packageFile(name);

function checkPin(pin) {
  check(pin && Object.keys(pin).sort().join(",") === "format,handle" && pin.format === 1 &&
    typeof pin.handle === "string" && /^bafybei[a-z2-7]{52}$/.test(pin.handle),
    "Expected a format 1 tester.lock with a Files folder handle.");
  return pin;
}

export function readTesterLock(bytes) {
  check(bytes instanceof Uint8Array, "Rust tests on a chain need tester.lock from the target network.");
  check(bytes.length <= 4096, "Oversized tester.lock.");
  let pin;
  try {
    const text = decode.decode(bytes);
    // Two scalar fields, with no escaped or repeated keys.
    if (text.includes("\\") || text.split(":").length !== 3) throw Error();
    pin = JSON.parse(text);
  } catch { throw Error("Invalid tester.lock."); }
  return checkPin(pin);
}

// The names a tester folder holds, from its package index alone: the list
// is read before any other file, and held to the folder's CID with them.
export function testerFiles(indexBytes) {
  check(indexBytes instanceof Uint8Array && indexBytes.byteLength &&
    indexBytes.byteLength <= testerLimit(INDEX), "Missing or oversized tester input " + INDEX);
  let index;
  try { index = JSON.parse(decode.decode(indexBytes)); }
  catch { throw Error("Invalid tester package index."); }
  check(Array.isArray(index) && index.length >= 1 && index.length <= testerPackages,
    "Expected the tester's packages in " + INDEX + ".");
  const files = new Set();
  for (const entry of index) {
    check(packageFile(entry?.file) && !files.has(entry.file), "Unexpected tester package " + entry?.file);
    files.add(entry.file);
  }
  return [INDEX, testerModule, ...[...files].sort()];
}

async function folder(tree) {
  check(tree instanceof Map, "Wrong tester file set.");
  const files = testerFiles(tree.get(INDEX));
  check(tree.size === files.length && files.every(name => tree.has(name)), "Wrong tester file set.");
  const children = [];
  for (const name of files) {
    const data = tree.get(name);
    check(data instanceof Uint8Array && data.byteLength && data.byteLength <= testerLimit(name),
      "Missing or oversized tester input " + name);
    children.push({...await fileNode(data), name:encode.encode(name)});
  }
  check(WebAssembly.validate(tree.get(testerModule)), "The tester is not a module.");
  return base32((await folderNode(children)).cid);
}

// The lock of a folder a network has built.
export const testerLock = async tree => ({format:1, handle:await folder(tree)});

// The same verifier serves the native command and the browser.
export async function verifyTester(pin, tree) {
  checkPin(pin);
  check(await folder(tree) === pin.handle, "Tester Files CID mismatch.");
  const packages = new Map(tree);
  packages.delete(testerModule);
  return {module:tree.get(testerModule), packages};
}
