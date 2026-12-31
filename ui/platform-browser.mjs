// Only the selected project's lock can select a platform. A user's private
// compiler cache stays out of project sources and publication archives.
import {
  assemblePlatform, guestCrate, guestLimit, platformFiles, platformLimit, readPlatformLock, verifyPlatform,
} from "./platform.mjs";
import * as pinned from "./pinned-folder.mjs";

const missing = "Open Dependencies and choose the folder matching platform.lock.";
const check = (ok, message) => { if (!ok) throw Error(message); };
// A user-initiated folder import commits all the verified files together.
const stored = (handle, value) => pinned.stored("platform", handle, value);

async function readFiles(files) {
  const manifest = files instanceof Map ? files.get("abi.json") : undefined;
  check(manifest instanceof Blob && manifest.size > 0 && manifest.size <= platformLimit("abi.json"),
    "Choose the platform folder itself.");
  const tree = new Map([["abi.json", new Uint8Array(await manifest.arrayBuffer())]]);
  const names = platformFiles(tree.get("abi.json")).files;
  check(files.size === names.length, "Choose the platform folder itself.");
  for (const name of names.slice(1)) {
    const file = files.get(name);
    check(file instanceof Blob && file.size > 0 && file.size <= platformLimit(name),
      "Missing or oversized platform input " + name);
    tree.set(name, new Uint8Array(await file.arrayBuffer()));
  }
  return tree;
}

export async function importPlatform(lock, selection) {
  const pin = readPlatformLock(lock);
  const files = pinned.chosenFolder(selection, name => name === "abi.json" || guestCrate(name), guestLimit + 1,
    "Choose one platform folder containing only abi.json and the platform's libraries.");
  const tree = await readFiles(files);
  await verifyPlatform(pin, tree);
  await stored(pin.handle, tree);
  return pin;
}

async function readHost(pin) {
  // Only psidk web and psidk test have a loopback cache endpoint. A hosted
  // editor must never try to contact a developer's local machine.
  check(globalThis.location?.hostname === "127.0.0.1", missing);
  const tree = new Map();
  const read = async name => {
    const response = await fetch("/platform/" + pin.handle + "/" + name,
      {credentials:"omit", redirect:"error", cache:"no-store"});
    if (!response.ok) throw Error("Platform unavailable. " + missing);
    const size = Number(response.headers.get("Content-Length"));
    if (!(Number.isSafeInteger(size) && size > 0 && size <= platformLimit(name))) {
      await response.body?.cancel();
      throw Error("Missing or oversized platform input " + name);
    }
    const data = new Uint8Array(await response.arrayBuffer());
    check(data.length === size, "Incomplete platform input " + name);
    tree.set(name, data);
    return data;
  };
  for (const name of platformFiles(await read("abi.json")).files.slice(1)) await read(name);
  return tree;
}

// One entry per worker, keyed by the entire verified content identity.
// Concurrent jobs can share the load. A failed read is never cached.
let active;
export async function platformGraph(project, base, log = () => {}) {
  const pin = readPlatformLock(project.get("platform.lock"));
  if (active?.handle !== pin.handle) {
    const promise = (async () => {
      const files = await stored(pin.handle).catch(() => undefined);
      const network = !files && pinned.networkPage();
      const tree = files ?? (network
        ? await pinned.networkFolder(pin.handle, name => name === "abi.json" || guestCrate(name) ? platformLimit(name) : 0,
            guestLimit + 1, missing)
        : await readHost(pin));
      const manifest = await verifyPlatform(pin, tree);
      // Kept, so that the next build asks the network for nothing.
      if (network) await stored(pin.handle, tree).catch(() => {});
      return {tree, manifest, source:files ? "browser" : network ? "network" : "local host"};
    })();
    active = {handle:pin.handle, promise};
    promise.catch(() => { if (active?.promise === promise) active = undefined; });
  }
  const {tree,manifest,source} = await active.promise;
  const graph = assemblePlatform(base, manifest);
  log("Platform  " + pin.handle + " · verified · " + source);
  const inputs = new Map(manifest.guests.map(row => [row.path, tree.get(row.path.slice(6))]));
  return {graph, inputs};
}

export function platformPanel(lock, panel, current) {
  const pin = readPlatformLock(lock);
  const hint = globalThis.location?.hostname === "127.0.0.1"
    ? "Build checks the local SDK cache automatically. You can also choose this platform folder."
    : pinned.networkPage()
      ? "Build reads this platform from this network's files and keeps it in this browser. You can also choose the folder."
      : "Choose the folder with this Files CID to make the platform available offline.";
  pinned.pinnedPanel("platform", pin.handle, panel, current, {
    title: "Psibase platform", hint, folder: "Psibase platform folder", choose: "Choose platform folder",
    present: "Saved in this browser. The build checks the platform against its CID and ABI.",
    checking: "Checking the platform files…",
  }, files => importPlatform(lock, files));
}
