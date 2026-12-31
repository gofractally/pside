import { projectPlan } from "./app-plan.mjs";
import { editDependency } from "./app-edit.mjs";
// Runtime dependencies are public account names, never package installs.
// A runtime declaration and a pinned compile-time contract serve different purposes.
import { linkedAccounts } from "./account-api.mjs";
import { checkDependencies, dependencyTool } from "./dependency-reads.mjs";
import {
  readLock,
  describeCheck,
} from "./interface-project.mjs";
import { vendorLibrary, libraryPlan } from "./project-libraries.mjs";
import { safePath, fingerprint, ordinaryBytes } from "./files.mjs";
import { packageEntries } from "./provider-packages.mjs";
import { openProviders, primeProviders } from "./provider-cache.mjs";
const valid = (name) =>
  typeof name === "string" &&
  /^[a-z][a-z0-9-]{0,23}(?:\+[1-9]\d{0,2})?$/.test(name) &&
  !name.includes("--") &&
  !/-($|\+)/.test(name) &&
  Number(name.split("+")[1] || 0) <= 255;
const requireValid = (ok, message) => {
  if (!ok) throw Error(message);
};
const description = (service, client) => {
  if (service?.description) return service.description;
  const name = service?.package || client?.package;
  return name
    ? name + " · " + (client ? "Client plugin" : "Service")
    : "Declared by this project. Fetch the provider export for its API.";
};

export function dependencyPicker({
  files,
  index = {},
  clients = {},
  parts = [],
}) {
  const path = "app.toml";
  requireValid(files.has(path), "Add app.toml to this project first.");
  const snapshot = files.get(path).slice();
  const {app} = projectPlan(files);
  requireValid(valid(app.account), "Set a valid app account in app.toml first.");
  const entries = new Map(
    app.dependencies.filter(d => !d.byBuild).map(d => [d.account, d]),
  );
  for (const name of entries.keys())
    requireValid(valid(name), "Fix the dependency account " + name + " in app.toml first.");
  const linked = new Map(
    linkedAccounts(files, parts, index).map((row) => [row.name, row]),
  );
  const owned = new Set([
    app.account,
    ...app.dependencies.filter(d => d.byBuild).map(d => d.account),
    ...parts
      .filter((p) => ["service", "query", "verify"].includes(p.role))
      .map((p) => p.account),
  ]);
  const rows = [
    ...new Set([
      ...Object.keys(index.accounts || {}),
      ...Object.keys(clients.accounts || {}),
      ...linked.keys(),
    ]),
  ]
    .filter(
      (name) =>
        valid(name) && !owned.has(name) && !owned.has(name.split("+")[0]),
    )
    .sort()
    .map((name) => {
      const service = Object.hasOwn(index.accounts || {}, name)
          ? index.accounts[name]
          : undefined,
        client = Object.hasOwn(clients.accounts || {}, name)
          ? clients.accounts[name]
          : undefined;
      const explicit = entries.has(name);
      const sources = (linked.get(name)?.sources || []).filter(
        (s) => s !== path,
      );
      return {
        name,
        explicit,
        sources,
        reason: entries.get(name)?.reason || "",
        description: description(service, client),
        package: service?.package || client?.package,
        version: service?.version || client?.version,
        available: !!(service || client),
      };
    });
  function apply(name, operation, reason = "") {
    const row = rows.find((r) => r.name === name);
    requireValid(
      row && ["add", "remove"].includes(operation),
      "Choose an external account.",
    );
    const bytes = files.get(path);
    requireValid(
      bytes?.length === snapshot.length &&
        bytes.every((b, i) => b === snapshot[i]) &&
        !files.has("psibase.json") && !files.has("release/psibase.json"),
      "The project changed. Reopen dependencies before saving.",
    );
    const next = new Map(entries);
    if (operation === "remove") {
      requireValid(
        next.delete(name),
        "This account is required by a component or package.",
      );
    } else {
      requireValid(
        row.available && !row.explicit,
        "This account is already declared or unavailable.",
      );
      const purpose = reason.trim();
      requireValid(
        purpose && [...purpose].length <= 160 && !/[\x00-\x1f\x7f-\x9f]/.test(purpose),
        "Describe the purpose in 1 to 160 characters on one line.",
      );
      next.set(name, { reason: purpose });
    }
    const draft = new Map(files);
    editDependency(draft, name, next.get(name)?.reason ?? null);
    projectPlan(draft);
    files.set(path, draft.get(path));
    return path;
  }
  return { path, account: app.account, rows, apply };
}

function el(tag, cls, text) {
  const out = document.createElement(tag);
  if (cls) out.className = cls;
  if (text !== undefined) out.textContent = text;
  return out;
}
function button(text, cls, click) {
  const b = el("button", cls, text);
  b.type = "button";
  b.onclick = click;
  return b;
}

// A local cache is a directory containing one subdirectory per Files CID.
// Ignore unrelated entries entirely, including their bytes. Verification and
// deduplication are shared with the CLI through materialize().
export function cacheReader(selection) {
  const folders = new Map();
  for (const file of selection) {
    const path = file.webkitRelativePath ?? "";
    const [, handle, relative] = /^[^/]+\/([^/]+)\/(.+)$/.exec(path) ?? [];
    if (!handle) continue;
    if (!folders.has(handle)) folders.set(handle, []);
    folders.get(handle).push([relative, file]);
  }
  let bytes = 0, count = 0;
  return async ({handle}) => {
    const tree = new Map();
    for (const [path, file] of folders.get(handle) ?? []) {
      safePath(path);
      requireValid(!tree.has(path), "Duplicate cached file " + path);
      requireValid(++count <= 16384 && (bytes += file.size) <= ordinaryBytes,
        "The selected provider exports exceed the project size limit.");
      tree.set(path, new Uint8Array(await file.arrayBuffer()));
    }
    return tree;
  };
}

// Providers and nested starters are part of the same source snapshot.
// Discover their locks before parsing manifests that may need those inputs.
export function missingExports(files, pins = packageEntries(files)) {
  const missing = new Set(pins.map(([mount]) => mount));
  if (!missing.size) return missing;
  for (const path of files.keys()) {
    for (let i = path.indexOf("/"); i >= 0; i = path.indexOf("/", i + 1)) {
      missing.delete(path.slice(0, i));
    }
    if (!missing.size) break;
  }
  return missing;
}

function providerPanel({ files, network, policy, dialog, run, commit }) {
  const pins = packageEntries(files);
  if (!pins.length) return 0;
  const absent = missingExports(files, pins);
  const missing = absent.size;
  const panel = el("details", "dep-providers");
  const label = missing ? missing + " of " + pins.length + " missing" : pins.length + " cached";
  panel.append(el("summary", "", "Locked provider exports · " + label));
  panel.open = !!missing;
  const body = el("div", "dep-response");
  const status = el("p", "dep-muted", missing
    ? "Fetch missing dependencies by Files CID or choose a local folder with one directory per CID. Verified files are shared by your projects in this browser."
    : "Dependencies are mounted read-only from this browser’s shared offline cache. Git and source downloads keep the pins.");
  status.setAttribute("role", "status");
  body.append(status);
  if (missing) {
    const bar = el("div", "dep-bar");
    const cache = el("input");
    cache.type = "file";
    cache.webkitdirectory = true;
    cache.hidden = true;
    cache.setAttribute("aria-label", "Provider export cache");
    function fetchFrom(load) {
      return run(async () => {
        const next = await primeProviders(new Map(files), async (pin, mount, path) => {
          requireValid(dialog.open, "Fetch cancelled.");
          status.textContent = "Checking " + (path ?? mount) + " · " + pin.handle;
          return load(pin, mount);
        });
        await commit(next);
      });
    }
    cache.onchange = () => {
      if (cache.files.length) fetchFrom(cacheReader(cache.files));
      cache.value = "";
    };
    const address = el("input");
    address.type = "url";
    address.placeholder = "Network URL";
    address.setAttribute("aria-label", "Files network URL");
    address.value = policy?.network ?? network ?? "";
    address.readOnly = !!policy;
    if (policy && !policy.network) {
      address.placeholder = "Start psidk web --network URL";
      address.title = "Allow the exact Files origin by starting psidk web --network URL";
    }
    address.spellcheck = false;
    address.autocomplete = "off";
    const fetchFiles = button("Fetch from Files", "primary", () => {
      const origin = address.value.trim();
      if (!origin) { address.focus(); return; }
      return fetchFrom(async ({handle}) => {
        // readStore accepts HTTPS domains and loopback HTTP only, with
        // credentials omitted for cross-origin requests.
        const {readStore} = await import("./store-read.mjs");
        return (await readStore(origin, handle)).files;
      });
    });
    fetchFiles.disabled = !address.value.trim();
    address.oninput = () => { fetchFiles.disabled = !address.value.trim(); };
    address.onkeydown = event => {
      if (event.key === "Enter" && !event.isComposing) fetchFiles.click();
    };
    bar.append(address, fetchFiles);
    if ((!policy || policy.github) && pins.some(([, pin]) => pin.locations?.length)) {
      bar.append(button("Fetch public GitHub exports", "", () => {
        let github;
        return fetchFrom(async (pin, mount) => {
          github ??= (await import("./provider-github.mjs")).githubReader();
          return github(pin, mount);
        });
      }));
    }
    bar.append(button("Choose local cache…", "", () => cache.click()), cache);
    body.append(bar);
    if (policy && (!policy.network || !policy.github))
      body.append(el("p", "dep-muted", "To allow remote reads, start psidk web with --network URL for Files or --github for public repositories."));
  }
  const details = el("details");
  details.append(el("summary", "", "Review publishers and CIDs"));
  for (const [name, pin] of pins) {
    const row = el("div", "dep-refs");
    row.append(el("strong", "", name + " · @" + pin.publisher +
      (absent.has(name) ? " · missing" : "")), el("code", "", pin.handle));
    for (const location of pin.locations ?? []) row.append(el("small", "", location));
    details.append(row);
  }
  body.append(details);
  panel.append(body);
  dialog.append(panel);
  return missing;
}

export function showDependencies({
  files,
  index,
  clients,
  parts,
  changed,
  inspect,
  network,
  policy,
  current = () => true,
}) {
  const dialog = el("dialog");
  dialog.id = "dependencies";
  dialog.setAttribute("aria-labelledby", "dependency-title");
  const head = el("div", "dep-head"),
    title = el("h2", "", "Account dependencies"),
    close = button("×", "plain", () => dialog.close());
  title.id = "dependency-title";
  close.setAttribute("aria-label", "Close dependencies");
  head.append(title, close);
  dialog.append(head);
  if (files.has("platform.lock")) {
    const panel = el("details", "dep-providers");
    dialog.append(panel);
    import("./platform-browser.mjs").then(({platformPanel}) => {
      platformPanel(files.get("platform.lock"), panel, () => dialog.open && current(files));
    }).catch(error => panel.replaceWith(el("p", "dep-error", error.message)));
  }
  if (files.has("tester.lock")) {
    const panel = el("details", "dep-providers");
    dialog.append(panel);
    import("./tester-browser.mjs").then(({testerPanel}) => {
      testerPanel(files.get("tester.lock"), panel, () => dialog.open && current(files));
    }).catch(error => panel.replaceWith(el("p", "dep-error", error.message)));
  }
  dialog.addEventListener("close", () => dialog.remove(), { once: true });
  document.body.append(dialog);
  const snapshot = new Map(files);
  const notice = el("div", "dep-error");
  notice.setAttribute("role", "alert");
  let model, pending = false;
  try {
    if (providerPanel({files, network, policy, dialog, run, commit})) {
      // A missing provider can itself contain a Cargo.toml referenced by
      // app.toml. Asking for a project plan now would hide the real problem.
      dialog.append(notice);
      dialog.showModal();
      return dialog;
    }
    model = dependencyPicker({ files, index, clients, parts });
  } catch (e) {
    dialog.append(el("p", "dep-error", e.message), notice);
    dialog.showModal();
    return dialog;
  }
  const { rows, path } = model;
  const linked = (row) => row.explicit || row.sources.length > 0;
  const search = el("input"),
    toolbar = el("div", "dep-tools"),
    body = el("div", "dep-body");
  search.type = "search";
  search.placeholder = "Search accounts";
  search.setAttribute("aria-label", "Search accounts");
  search.autofocus = true;
  const list = el("div", "dep-list");
  const detail = el("div", "dep-detail");
  const footer = el("div", "dep-footer");
  const source = el("code", "", path);
  let projectOnly = false,
    selected,
    displayed = [];
  const drafts = new Map();
  const filter = button(
    "In project · " + rows.filter(linked).length,
    "",
    () => {
      projectOnly = !projectOnly;
      filter.setAttribute("aria-pressed", String(projectOnly));
      render();
    },
  );
  filter.setAttribute("aria-pressed", "false");
  const action = button("Add dependency", "primary", () => {
    if (!selected) return;
    try {
      model.apply(
        selected.name,
        selected.explicit ? "remove" : "add",
        drafts.get(selected.name),
      );
    } catch (e) {
      notice.textContent = e.message;
      return;
    }
    dialog.close();
    changed(path, selected.name);
  });
  action.id = "dependency-apply";
  toolbar.append(search, filter);
  body.append(list, detail);
  footer.append(
    source,
    button("Cancel", "plain", () => dialog.close()),
    action,
  );
  dialog.append(toolbar, body, notice, footer);
  const actions = el("div", "dep-bar");
  const origin = el("select");
  origin.setAttribute("aria-label", "Interface source");
  origin.add(new Option("Locked provider exports", ""));
  if (network) origin.add(new Option("Connected network", network));
  actions.append(
    origin,
    button("Check compatibility", "", () =>
      run(async () => {
        const check = await checkDependencies(files, { network: origin.value });
        const libs = await libraryPlan(files);
        const panel = el(
          "pre",
          "dep-report",
          describeCheck(check) +
            [...libs]
              .map(
                ([name, item]) =>
                  "\n" +
                  name +
                  " · " +
                  (item.publisher ? "@" + item.publisher : "workspace") +
                  " · " +
                  item.sha256.slice(0, 12),
              )
              .join(""),
        );
        panel.classList.toggle("failure", !check.ok);
        report.replaceChildren(panel);
      }),
    ),
    button("Add source library", "", libraryDialog),
  );
  const report = el("div", "dep-response");
  report.setAttribute("role", "status");
  dialog.insertBefore(actions, body);
  dialog.insertBefore(report, body);
  origin.onchange = () => {
    report.replaceChildren();
    const name = selected?.name;
    render();
    if (name && displayed.some((r) => r.name === name))
      select(displayed.find((r) => r.name === name));
  };
  async function run(fn) {
    if (pending) return;
    pending = true;
    notice.textContent = "";
    dialog.setAttribute("aria-busy", "true");
    try {
      await fn();
    } catch (e) {
      notice.textContent = e.message;
    } finally {
      pending = false;
      dialog.removeAttribute("aria-busy");
    }
  }
  async function commit(next, id) {
    if (id) next = await openProviders(next);
    if (!dialog.open) return;
    requireValid(
      current(files) &&
        snapshot.size === files.size &&
        [...snapshot].every(([path, b]) => files.get(path) === b),
      "The project changed. Reopen dependencies to try again.",
    );
    for (const path of snapshot.keys()) if (!next.has(path)) files.delete(path);
    for (const [path, b] of next) files.set(path, b);
    dialog.close();
    changed("dependencies.lock", id);
  }
  function libraryDialog() {
    const folder = el("input"),
      publisher = el("input");
    folder.type = "file";
    folder.webkitdirectory = true;
    folder.setAttribute("aria-label", "Library directory");
    publisher.placeholder = "Publisher account";
    publisher.setAttribute("aria-label", publisher.placeholder);
    const info = el(
      "p",
      "dep-muted",
      "Select a folder containing library.json. Review its source first. Imported code runs with your app’s authority. The publisher label is supplied by you.",
    );
    const add = button("Import library", "primary", () =>
      run(async () => {
        const account = publisher.value.trim().replace(/^@/, "");
        const inputs = new Map();
        let size = 0;
        for (const f of folder.files) {
          const name = f.webkitRelativePath.split("/").slice(1).join("/");
          if (name.split("/").some((n) => n.startsWith("."))) continue;
          requireValid(
            (size += f.size) <= 8388608 && inputs.size < 256,
            "Choose up to 256 files and 8 MiB.",
          );
          inputs.set(safePath(name), new Uint8Array(await f.arrayBuffer()));
        }
        const next = await vendorLibrary(files, inputs, account);
        if (
          !confirm(
            "Import " +
              inputs.size +
              " reviewed source files from @" +
              account +
              "?\nSHA-256 " +
              (await fingerprint(inputs)),
          )
        )
          return;
        await commit(next, account);
      }),
    );
    const bar = el("div", "dep-bar");
    bar.append(
      folder,
      publisher,
      add,
      button("Cancel", "plain", () => report.replaceChildren()),
    );
    report.replaceChildren(info, bar);
  }
  function interfaceTools(name) {
    const pin = Object.hasOwn(readLock(files).interfaces, name)
      ? readLock(files).interfaces[name]
      : undefined;
    const tools = el("div", "dep-interface");
    const label = el(
      "label",
      "dep-label",
      pin ? "Pinned · " + pin.sha256.slice(0, 12) : "Service interface",
    );
    if (pin) label.title = pin.sha256;
    const methods = el("input");
    methods.setAttribute("aria-label", "Required methods");
    methods.value = pin?.methods.join(", ") ?? "";
    methods.placeholder = "Required methods, blank for all";
    const bar = el("div", "dep-bar");
    function operate(action) {
      return run(async () => {
        const res = await dependencyTool(files, {
          account: name,
          action,
          network: origin.value,
          methods: methods.value.trim() || (pin ? undefined : null),
        });
        if (
          action === "update" &&
          !confirm(
            "Update the pinned interface for @" +
              name +
              " from " +
              origin.selectedOptions[0].text +
              "?",
          )
        )
          return;
        await commit(res.files, name);
      });
    }
    bar.append(
      button(pin ? "Update interface" : "Add interface", "", () =>
        operate(pin ? "update" : "add"),
      ),
      button("View bindings", "plain", () =>
        run(async () => {
          const { bindings } = await dependencyTool(files, {
            action: "bindings",
            account: name,
            network: origin.value,
          });
          if (selected?.name !== name || !dialog.open) return;
          const viewer = el("dialog", "binding-view"),
            tabs = el("div", "dep-bar"),
            code = el("pre");
          const names = el("select");
          names.setAttribute("aria-label", "Generated file");
          for (const path of bindings.keys()) names.add(new Option(path, path));
          names.onchange = () => {
            code.textContent = new TextDecoder().decode(
              bindings.get(names.value),
            );
          };
          names.onchange();
          tabs.append(
            el("strong", "", "@" + name),
            names,
            button("Close", "", () => viewer.close()),
          );
          viewer.append(tabs, code);
          viewer.onclose = () => viewer.remove();
          dialog.append(viewer);
          viewer.showModal();
        }),
      ),
    );
    if (pin) bar.append(button("Unpin", "plain", () => operate("remove")));
    tools.append(
      label,
      el(
        "p",
        "dep-muted",
        "Generate typed calls in Rust, C++ and TypeScript. The service runs under @" +
          name +
          ".",
      ),
      methods,
      bar,
    );
    detail.append(tools);
  }

  function select(row) {
    selected = row;
    notice.textContent = "";
    detail.replaceChildren();
    for (const btn of list.querySelectorAll("button")) {
      const active = btn.dataset.dependency === row?.name;
      btn.setAttribute("aria-pressed", String(active));
      btn.tabIndex = active ? 0 : -1;
    }
    action.hidden = !row;
    if (!row) {
      detail.append(
        el("p", "dep-muted", "Try another search or show all linked accounts."),
      );
      return;
    }
    const { name, explicit, sources, available } = row;
    const label = el(
      "div",
      "dep-label",
      [row.package, row.version].filter(Boolean).join("  ·  ") ||
        "Project account",
    );
    const heading = el("h3", "", "@" + name);
    detail.append(label, heading, el("p", "dep-about", row.description));
    if (inspect && available)
      detail.append(
        button("View API →", "plain dep-link", () => {
          dialog.close();
          inspect(name);
        }),
      );
    try {
      interfaceTools(name);
    } catch (e) {
      notice.textContent = e.message;
    }
    if (sources.length) {
      const refs = el("div", "dep-refs");
      refs.append(el("span", "dep-label", "Required by"));
      for (const s of sources) refs.append(el("code", "", s));
      detail.append(refs);
    }
    if (explicit) {
      action.className = "dep-remove";
      action.textContent = sources.length
        ? "Remove declaration"
        : "Remove dependency";
      if (row.reason) detail.append(el("p", "dep-purpose", row.reason));
      detail.append(
        el(
          "p",
          "dep-muted",
          sources.length
            ? "Removing the declaration keeps this account linked through its other references."
            : "Removing this entry changes only the app manifest.",
        ),
      );
    } else {
      action.className = "primary";
      action.textContent = sources.length
        ? "Add declaration"
        : "Add dependency";
      const prompt = el("label", "dep-purpose", "Purpose ");
      prompt.append(el("span", "dep-muted", "(required)"));
      const input = el("input");
      input.placeholder = "How your app uses this account";
      input.value = drafts.get(name) || "";
      input.maxLength = 160;
      input.oninput = () => drafts.set(name, input.value);
      input.onkeydown = (e) => {
        if (e.key === "Enter" && !e.isComposing) action.click();
      };
      prompt.append(input);
      detail.append(
        prompt,
        el(
          "p",
          "dep-muted",
          "The App Store can show this purpose on your public listing.",
        ),
      );
    }
    action.disabled = !available && !explicit;
    action.hidden = !!row.lookup;
    detail.scrollTop = 0;
  }
  function render() {
    const query = search.value.trim().toLowerCase();
    const term = query.replace(/^@/, "");
    displayed = rows.filter(
      (r) =>
        (!projectOnly || linked(r)) &&
        (query.startsWith("@")
          ? [r.name]
          : [r.name, r.package, r.description, r.reason]
        ).some((s) => s?.toLowerCase().includes(term)),
    );
    if (term) displayed.sort((a, b) => score(b.name) - score(a.name));
    if (
      origin.value &&
      !projectOnly &&
      valid(term) &&
      term.split("+")[0] !== model.account &&
      !parts.some((p) => p.account === term) &&
      !rows.some((r) => r.name === term)
    ) {
      displayed.push({
        name: term,
        lookup: true,
        sources: [],
        description:
          "Read the installed service schema from the connected network.",
      });
      if (query.startsWith("@")) displayed.unshift(displayed.pop());
    }
    function score(name) {
      return name === term ? 2 : name.startsWith(term) ? 1 : 0;
    }
    list.replaceChildren();
    for (const row of displayed) {
      const b = button("", "dep-row", () => select(row));
      b.dataset.dependency = row.name;
      b.append(el("strong", "", "@" + row.name));
      if (linked(row))
        b.append(el("small", "", row.explicit ? "Declared" : "Required"));
      list.append(b);
    }
    if (!displayed.length)
      list.append(
        el(
          "p",
          "dep-muted",
          projectOnly && !term ? "No linked accounts." : "No matches.",
        ),
      );
    select(displayed[0]);
    list.scrollTop = 0;
  }
  dialog.addEventListener("keydown", (event) => {
    if (
      !displayed.length ||
      !["ArrowUp", "ArrowDown"].includes(event.key) ||
      !(event.target === search || list.contains(event.target))
    )
      return;
    event.preventDefault();
    const at = Math.max(
      0,
      Math.min(
        displayed.length - 1,
        displayed.indexOf(selected) + (event.key === "ArrowDown" ? 1 : -1),
      ),
    );
    select(displayed[at]);
    if (event.target !== search) list.children[at].focus();
    list.children[at].scrollIntoView({ block: "nearest" });
  });
  search.oninput = render;
  render();
  dialog.showModal();
  return dialog;
}
