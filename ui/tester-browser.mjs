// The tester a project's Rust tests run on, as a page gets it: the browser's
// own copy of the folder tester.lock names, the local SDK's cache where the
// page is the SDK's own, or the files of the network whose PsiDE the page is.
// Each is held to the lock before a byte is used.
import {
  readTesterLock, testerFile, testerFiles, testerIndex, testerLimit, testerPackages, verifyTester,
} from "./tester.mjs";
import * as pinned from "./pinned-folder.mjs";

const missing = "Open Dependencies and choose the folder matching tester.lock.";
const check = (ok, message) => { if (!ok) throw Error(message); };
// A user-initiated folder import commits all the verified files together.
const stored = (handle, value) => pinned.stored("tester", handle, value);

async function readFiles(files) {
  const index = files instanceof Map ? files.get(testerIndex) : undefined;
  check(index instanceof Blob && index.size > 0 && index.size <= testerLimit(testerIndex),
    "Choose the tester folder itself.");
  const tree = new Map([[testerIndex, new Uint8Array(await index.arrayBuffer())]]);
  const names = testerFiles(tree.get(testerIndex));
  check(files.size === names.length, "Choose the tester folder itself.");
  for (const name of names.slice(1)) {
    const file = files.get(name);
    check(file instanceof Blob && file.size > 0 && file.size <= testerLimit(name),
      "Missing or oversized tester input " + name);
    tree.set(name, new Uint8Array(await file.arrayBuffer()));
  }
  return tree;
}

export async function importTester(lock, selection) {
  const pin = readTesterLock(lock);
  // The index, the module and the packages the index lists.
  const files = pinned.chosenFolder(selection, testerFile, testerPackages + 2,
    "Choose one tester folder containing only index.json, psitestw.wasm and the tester's packages.");
  const tree = await readFiles(files);
  await verifyTester(pin, tree);
  await stored(pin.handle, tree);
  return pin;
}

async function readHost(pin) {
  // Only psidk web and psidk test have a loopback cache endpoint. A hosted
  // editor must never try to contact a developer's local machine.
  check(globalThis.location?.hostname === "127.0.0.1", missing);
  const tree = new Map();
  const read = async name => {
    const response = await fetch("/tester/" + pin.handle + "/" + name,
      {credentials:"omit", redirect:"error", cache:"no-store"});
    if (!response.ok) throw Error("Tester unavailable. Run psidk tester install PROJECT --source DIR.");
    const size = Number(response.headers.get("Content-Length"));
    if (!(Number.isSafeInteger(size) && size > 0 && size <= testerLimit(name))) {
      await response.body?.cancel();
      throw Error("Missing or oversized tester input " + name);
    }
    const data = new Uint8Array(await response.arrayBuffer());
    check(data.length === size, "Incomplete tester input " + name);
    tree.set(name, data);
    return data;
  };
  for (const name of testerFiles(await read(testerIndex)).slice(1)) await read(name);
  return tree;
}

// A network serves its PsiDE at pside.<network>. Nothing else is a network's
// PsiDE: not the SDK's own page on loopback, not a page of another name.
export function testerNetwork(at = globalThis.location) {
  const [first, ...rest] = String(at?.host ?? "").split(".");
  return first === "pside" && rest.length ? at.protocol + "//" + rest.join(".") : undefined;
}

// The network's file store is asked for the folder by its handle, through
// this page's own origin. readStore holds every file to its CID.
async function readNetwork(pin, network) {
  const { readStore } = await import("./store-read.mjs");
  try { return (await readStore(network, pin.handle)).files; }
  catch (cause) {
    throw Error("The tester could not be read from this network's files (" + cause.message + "). " + missing, {cause});
  }
}

// One verified copy per worker. A failed read is never kept.
let active;
export function projectTester(project) {
  const pin = readTesterLock(project.get("tester.lock"));
  if (active?.handle !== pin.handle) {
    const promise = (async () => {
      const files = await stored(pin.handle).catch(() => undefined);
      const network = files ? undefined : testerNetwork();
      if (!network) return verifyTester(pin, files ?? await readHost(pin));
      const read = await readNetwork(pin, network);
      const tester = await verifyTester(pin, read);
      // Kept, so that the next run asks the network for nothing.
      await stored(pin.handle, read).catch(() => {});
      return tester;
    })();
    active = {handle:pin.handle, promise};
    promise.catch(() => { if (active?.promise === promise) active = undefined; });
  }
  return active.promise;
}

export function testerPanel(lock, panel, current) {
  const pin = readTesterLock(lock);
  const hint = globalThis.location?.hostname === "127.0.0.1"
    ? "Rust tests check the local SDK cache automatically. You can also choose this tester folder."
    : testerNetwork()
      ? "Rust tests read this tester from this network's files and keep it in this browser. You can also choose the folder."
      : "Choose the folder with this Files CID to run this project's Rust tests here.";
  pinned.pinnedPanel("tester", pin.handle, panel, current, {
    title: "Psibase tester", hint, folder: "Psibase tester folder", choose: "Choose tester folder",
    present: "Saved in this browser. A test run checks the tester against its CID.",
    checking: "Checking the tester files…",
  }, files => importTester(lock, files));
}
