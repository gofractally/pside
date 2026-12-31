// The browser's own copy of a folder a lock names by its Files CID: a
// platform's libraries, a tester. Whoever stores a folder here has held it
// to its lock first, and whoever reads one holds it to its lock again.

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
