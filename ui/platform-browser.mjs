// Only the selected project's lock can select a platform. A user's private
// compiler cache stays out of project sources and publication archives.
import {
  assemblePlatform, platformFiles, platformLimit, readPlatformLock, verifyPlatform,
} from "./platform.mjs";

const missing = "Open Dependencies and choose the folder matching platform.lock.";
const check = (ok, message) => { if (!ok) throw Error(message); };

// A user-initiated folder import commits all three verified files together.
// Store bytes, not File references. WebKit's ephemeral databases reject
// Blob/File writes. A count checks availability without loading the rlibs.
async function stored(handle, value = undefined) {
  const db = await new Promise((resolve, reject) => {
    const request = indexedDB.open("pside-platform-v1", 1);
    request.onupgradeneeded = () => request.result.createObjectStore("platforms");
    request.onerror = () => reject(request.error);
    request.onsuccess = () => resolve(request.result);
  });
  try {
    return await new Promise((resolve, reject) => {
      const tx = db.transaction("platforms", value === undefined || value === "present" ? "readonly" : "readwrite");
      const store = tx.objectStore("platforms");
      const request = value === "present" ? store.count(handle) : value === undefined ? store.get(handle) :
        value === null ? store.delete(handle) : store.put(value, handle);
      tx.oncomplete = () => resolve(request.result);
      tx.onabort = () => reject(tx.error);
    });
  } finally { db.close(); }
}

async function readFiles(files) {
  check(files instanceof Map && files.size === platformFiles.length, "Choose the platform folder itself.");
  const tree = new Map();
  for (const name of platformFiles) {
    const file = files.get(name);
    check(file instanceof Blob && file.size > 0 && file.size <= platformLimit(name),
      "Missing or oversized platform input " + name);
    tree.set(name, new Uint8Array(await file.arrayBuffer()));
  }
  return tree;
}

export async function importPlatform(lock, selection) {
  const pin = readPlatformLock(lock);
  const files = new Map();
  for (const file of selection) {
    const parts = file.webkitRelativePath.split("/");
    check(parts.length === 2 && parts[1] === file.name && platformFiles.includes(file.name) && !files.has(file.name),
      "Choose one platform folder containing only abi.json and the two libraries.");
    files.set(file.name, file);
  }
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
  for (const name of platformFiles) {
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
  }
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
      const tree = files ?? await readHost(pin);
      const manifest = await verifyPlatform(pin, tree);
      return {tree, manifest, source:files ? "browser" : "local host"};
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

// This is a local dependency, so choosing or forgetting it never edits the
// project or asks the user to republish it.
export function platformPanel(lock, panel, current) {
  const pin = readPlatformLock(lock);
  const ui = (tag, className, text = "") => {
    const el = document.createElement(tag);
    el.className = className;
    el.textContent = text;
    return el;
  };
  const body = ui("div", "dep-response");
  const title = ui("summary", "", "Psibase platform · " + pin.handle.slice(0,16) + "…");
  const hint = globalThis.location?.hostname === "127.0.0.1"
    ? "Build checks the local SDK cache automatically. You can also choose this platform folder."
    : "Choose the folder with this Files CID to make the platform available offline.";
  const status = ui("p", "dep-muted", hint);
  status.setAttribute("role", "status");
  const picker = ui("input", "");
  picker.type = "file";
  picker.webkitdirectory = true;
  picker.hidden = true;
  picker.setAttribute("aria-label", "Psibase platform folder");
  const actions = ui("div", "dep-bar");
  const choose = ui("button", "", "Choose platform folder");
  const forget = ui("button", "", "Remove browser copy");
  choose.type = forget.type = "button";
  forget.hidden = true;
  let busy = false;
  const present = "Saved in this browser. The build checks the platform against its CID and ABI.";
  const apply = async (work) => {
    if (busy || !current()) return;
    choose.disabled = forget.disabled = busy = true;
    try { await work(); }
    catch (e) { status.textContent = e.message; }
    finally { choose.disabled = forget.disabled = busy = false; }
  };
  choose.onclick = () => picker.click();
  picker.onchange = () => {
    const files = [...picker.files];
    picker.value = "";
    if (files.length) apply(async () => {
      status.textContent = "Checking the platform files…";
      await importPlatform(lock, files);
      status.textContent = present;
      forget.hidden = false;
    });
  };
  forget.onclick = () => apply(async () => {
    await stored(pin.handle, null);
    forget.hidden = true;
    status.textContent = "Browser copy removed. " + hint;
  });
  actions.append(choose, forget, picker);
  body.append(ui("code", "", pin.handle), status, actions);
  panel.append(title, body);
  panel.open = true;
  apply(async () => {
    if (await stored(pin.handle, "present")) {
      forget.hidden = false;
      status.textContent = present;
    }
  });
}
