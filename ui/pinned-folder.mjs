// A folder a lock names by its Files CID: a platform's libraries, a tester.
// The browser keeps its own copy; a network's PsiDE can read one from that
// network's files. Whoever stores a folder here has held it to its lock
// first, and whoever reads one holds it to its lock again.

// Store bytes, not File references. WebKit's ephemeral databases reject
// Blob/File writes. A count checks availability without loading the files.
// `kind` is "platform" or "tester": a database each, keyed by the handle.
export async function stored(kind, handle, value = undefined) {
  const db = await new Promise((resolve, reject) => {
    const request = indexedDB.open("pside-" + kind + "-v1", 1);
    request.onupgradeneeded = () => request.result.createObjectStore(kind + "s");
    request.onerror = () => reject(request.error);
    request.onsuccess = () => resolve(request.result);
  });
  try {
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(kind + "s", value === undefined || value === "present" ? "readonly" : "readwrite");
      const store = tx.objectStore(kind + "s");
      const request = value === "present" ? store.count(handle) : value === undefined ? store.get(handle) :
        value === null ? store.delete(handle) : store.put(value, handle);
      tx.oncomplete = () => resolve(request.result);
      tx.onabort = () => reject(tx.error);
    });
  } finally { db.close(); }
}

// The files of one chosen folder by name, none of them read yet. A folder
// inside it, a second file of one name or a name `allowed` refuses is not
// the folder a lock names.
export function chosenFolder(selection, allowed, most, wrong) {
  const files = new Map();
  for (const file of selection) {
    const parts = file.webkitRelativePath.split("/");
    if (!(parts.length === 2 && parts[1] === file.name && !files.has(file.name) &&
        allowed(file.name) && files.size < most)) throw Error(wrong);
    files.set(file.name, file);
  }
  return files;
}

// A network serves its PsiDE at pside.<network>, and only that page has the
// network's files behind its own origin. The SDK's own page on loopback and
// a page of any other name are not one.
export function networkPage(at = globalThis.location) {
  const labels = String(at?.host ?? "").split(".");
  return labels.length > 1 && labels[0] === "pside";
}

const MiB = 1024 * 1024;
const fileId = id => typeof id === "string" && /^baf(?:yb|kr)ei[a-z2-7]{51}[aeimquy4]$/.test(id);

// One answer of the network's file store, through this page's own origin and
// nowhere else. `exact`: the answer is `size` bytes, no fewer and no more.
async function answer(path, size, exact) {
  const stop = new AbortController();
  const timer = setTimeout(() => stop.abort(), 45000 + 2000 * Math.ceil(size / MiB));
  try {
    const reply = await fetch(new URL("/proxy/ipfs/ipfs/" + path, globalThis.location.origin), {
      credentials: "same-origin", redirect: "error", cache: "no-store", referrerPolicy: "no-referrer",
      signal: stop.signal,
    });
    if (!reply.ok) {
      await reply.body?.cancel();
      throw Error("HTTP " + reply.status);
    }
    const data = new Uint8Array(size);
    let at = 0;
    for (const reader = reply.body?.getReader(); reader;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (at + value.length > size) {
        await reader.cancel();
        throw Error("more bytes than the folder lists");
      }
      data.set(value, at);
      at += value.length;
    }
    if (exact && at !== size) throw Error("fewer bytes than the folder lists");
    return data.subarray(0, at);
  } finally { clearTimeout(timer); }
}

// The folder a lock names, from the files of the network whose PsiDE this
// page is, asked for by its handle. `limit(name)` is the most bytes a file of
// that name may have, and 0 for a name that is no file of this kind; `most`
// is the most files. Nothing read here is trusted: the caller holds the whole
// folder to its lock, which one wrong name or byte fails. The checks here
// keep a wrong answer from costing more than the right one would.
export async function networkFolder(handle, limit, most, missing) {
  try {
    const listed = new Map();
    for (let after = "";;) {
      const part = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(
        await answer(handle + "?first=200&after=" + encodeURIComponent(after), MiB, false)));
      if (!(part?.id === handle && Array.isArray(part.entries) && part.entries.length <= 200))
        throw Error("not this folder");
      for (const entry of part.entries) {
        const size = typeof entry?.size === "string" && /^\d{1,15}$/.test(entry.size) ? Number(entry.size) : entry?.size;
        if (!(entry.kind === "file" && entry.encoding === "" && typeof entry.name === "string" &&
            !listed.has(entry.name) && fileId(entry.handle) && Number.isSafeInteger(size) && size > 0 &&
            size <= limit(entry.name) && listed.size < most))
          throw Error("not a file of this folder: " + String(entry?.name).slice(0, 80));
        listed.set(entry.name, { id: entry.handle, size });
      }
      if (part.hasNextPage !== true) break;
      if (!(part.entries.length && part.endCursor === part.entries.at(-1).name)) throw Error("not this folder");
      after = part.endCursor;
    }
    const files = new Map(), names = [...listed.keys()];
    for (let i = 0; i < names.length; i += 4)
      await Promise.all(names.slice(i, i + 4).map(async name => {
        const { id, size } = listed.get(name);
        files.set(name, await answer(id, size, true));
      }));
    return files;
  } catch (cause) {
    throw Error("This network's files did not give the folder (" + cause.message + "). " + missing, { cause });
  }
}

// One row of the Dependencies dialog for such a folder. It is a local
// dependency, so choosing or forgetting it never edits the project or asks
// the user to republish it.
// `words`: title, hint, folder (the picker's name), choose (its button),
// present, checking. `take(files)` checks the chosen files and stores them.
export function pinnedPanel(kind, handle, panel, current, words, take) {
  const ui = (tag, className, text = "") => {
    const el = document.createElement(tag);
    el.className = className;
    el.textContent = text;
    return el;
  };
  const body = ui("div", "dep-response");
  const title = ui("summary", "", words.title + " · " + handle.slice(0,16) + "…");
  const status = ui("p", "dep-muted", words.hint);
  status.setAttribute("role", "status");
  const picker = ui("input", "");
  picker.type = "file";
  picker.webkitdirectory = true;
  picker.hidden = true;
  picker.setAttribute("aria-label", words.folder);
  const actions = ui("div", "dep-bar");
  const choose = ui("button", "", words.choose);
  const forget = ui("button", "", "Remove browser copy");
  choose.type = forget.type = "button";
  forget.hidden = true;
  let busy = false;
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
      status.textContent = words.checking;
      await take(files);
      status.textContent = words.present;
      forget.hidden = false;
    });
  };
  forget.onclick = () => apply(async () => {
    await stored(kind, handle, null);
    forget.hidden = true;
    status.textContent = "Browser copy removed. " + words.hint;
  });
  actions.append(choose, forget, picker);
  body.append(ui("code", "", handle), status, actions);
  panel.append(title, body);
  panel.open = true;
  apply(async () => {
    if (await stored(kind, handle, "present")) {
      forget.hidden = false;
      status.textContent = words.present;
    }
  });
}
