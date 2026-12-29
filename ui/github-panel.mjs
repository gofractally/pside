import { projectPlan } from "./app-plan.mjs";
import { fullSync, githubDestination } from "./git-sync.mjs";
import { attachGitHubHistory } from "./github-view.mjs";
import {
  githubVault,
  GitHubUnavailable,
  repository as normalizeRepository,
} from "./github-vault.mjs";
// GitHub and local Git have separate histories. A link tracks the last
// reviewed branch head and the paths managed by this workspace. Git records
// never contain credentials or Vault handles.
import { checkout, commit, workingTreeId } from "./git.mjs";
import {
  fetchGitHub,
  isGitHubAhead,
  pushGitHub,
  standaloneGitHub,
} from "./github.mjs";

function changes(local, remote, tracked) {
  const groups = { Remove: [], Replace: [], Add: [], Keep: [] };
  const managed = new Set(tracked);
  for (const name of Array.from(
    new Set([...local.keys(), ...remote.keys()]),
  ).sort()) {
    const here = local.get(name),
      there = remote.get(name);
    if (!here) groups[managed.has(name) ? "Remove" : "Keep"].push(name);
    else if (!there) groups.Add.push(name);
    else if (
      here.length !== there.length ||
      here.some((b, i) => b !== there[i])
    )
      groups.Replace.push(name);
  }
  return groups;
}
function baseline(remote, paths, localHead, localBranch = "main") {
  return {
    version: crypto.randomUUID(),
    repo: remote.repo,
    branch: remote.branch,
    head: remote.head,
    localHead,
    localBranch,
    paths: Array.from(paths),
  };
}
const label = (remote) => remote.repo + " · " + remote.branch;
const short = (remote) => remote.head.slice(0, 10);

export function attachGitHub({
  onVaultChange = () => {},
  current,
  checkLocal,
  persistGit,
  finishGit,
  nameBranch,
  read,
  localHead,
  remember,
  create,
  update,
}) {
  const el = (id) => document.getElementById(id);
  const gh = (id) => el("gh-" + id);
  const dialog = el("repository");
  let link, savedSnapshot, fetched, local, task, clean, canUpdate;
  const sameBranch = () =>
    !link || (link.localBranch || "main") === local?.repo?.branch;
  function destination() {
    const project = local?.repo;
    if (!project) return null;
    const dest = githubDestination(project);
    if (!dest || repository().toLowerCase() !== dest.repo.toLowerCase())
      return null;
    return (
      project.tracking?.get(dest.repo.toLowerCase() + "#" + dest.branch) || null
    );
  }
  const status = (message, error = false) => {
    gh("status").textContent = message;
    gh("status").classList.toggle("error", error);
  };
  let temporary;
  if (standaloneGitHub()) {
    temporary = document.createElement("input");
    Object.assign(temporary, {
      id: "gh-token",
      type: "password",
      placeholder: "Optional for public reads",
      autocomplete: "off",
      spellcheck: false,
      maxLength: 300,
    });
    gh("temporary").append("Fine-grained token", temporary);
    gh("temporary").hidden = false;
    gh("help").textContent =
      "Public reads can work without a token. This local editor clears your temporary token when you close Git.";
  }
  let vault,
    vaultEpoch = 0;
  function vaultOwner() {
    return vault?.user() || null;
  }
  function validRepo() {
    try {
      return normalizeRepository(repository());
    } catch {
      return null;
    }
  }
  const requestedScope = () => gh("permission").value === "all" ? "*" : validRepo();
  let grantedScope, nextPage;
  function clearDiscovery() {
    gh("discovery").hidden = gh("pick").hidden = gh("more").hidden = true;
    gh("pick").replaceChildren();
    grantedScope = undefined;
  }
  function alternatives(message) {
    ++vaultEpoch;
    unwatch?.();
    unwatch = undefined;
    clearDiscovery();
    gh("connect").disabled = true;
    gh("controls").hidden = gh("open-project").hidden = true;
    gh("alternatives").hidden = false;
    gh("availability").textContent = message;
  }
  async function syncVault() {
    if (temporary || !dialog.open || el("github").hidden || gh("controls").hidden) return;
    const owner = vaultOwner(),
      repo = requestedScope(),
      tick = ++vaultEpoch;
    clearDiscovery();
    gh("vault").hidden = !owner;
    gh("forget").hidden = true;
    gh("connect").disabled = true;
    gh("connect").textContent = "Request access";
    gh("vault-note").textContent = "";
    if (!owner) return;
    gh("owner").textContent = "@" + owner;
    if (!repo) return;
    try {
      const saved = await vault.status(repo);
      if (tick !== vaultEpoch || !dialog.open || owner !== vaultOwner()) return;
      gh("connect").disabled = saved.ready && saved.write === gh("write").checked;
      gh("forget").hidden =
        !saved.ready &&
        !saved.previous &&
        !["expired", "exhausted", "changed"].includes(saved.state);
      if (saved.ready) {
        grantedScope = saved.all ? "*" : repo;
        gh("discovery").hidden = !saved.all || !!link?.head;
        gh("connect").textContent = gh("connect").disabled ? "Connected" : "Change access";
        gh("vault-note").textContent =
          (saved.all ? "All available repositories" : repo) +
          " · " + (saved.write ? "fetch and push" : "fetch only");
      } else if (saved.previous) {
        gh("vault-note").textContent =
          "Request access to reconnect this repository through the GitHub app.";
      } else if (["expired", "exhausted", "changed"].includes(saved.state)) {
        gh("vault-note").textContent =
          "Request access again to renew access to " + repo + ".";
      }
    } catch (error) {
      if (tick !== vaultEpoch || !dialog.open || el("github").hidden) return;
      if (error instanceof GitHubUnavailable) alternatives(error.message);
      else gh("vault-note").textContent = error.message;
    }
  }
  let unwatch;
  function startVault() {
    return githubVault(() => {
      if (!vault) return;
      onVaultChange();
      if (dialog.open && !el("github").hidden) {
        reset();
        status("The signed-in account changed. Reopen GitHub.");
      }
    }, window, () => import("./sdk/deps/common-lib.js"), () => import("./live-query.mjs"))
      .then((api) => {
        vault = api;
        if (dialog.open) syncVault();
      })
      .catch(() => {
        vault = null;
      });
  }
  gh("permission").onchange = syncVault;
  function discover(page) {
    run(async signal => {
      guard(signal);
      if (!vaultOwner() || grantedScope !== "*" || link?.head) return;
      const rows = await vault.repositories(page,signal);
      guard(signal);
      const picker = gh("pick");
      if (page === 1) picker.replaceChildren(new Option("Choose a repository", ""));
      for (const {repo,private:hidden} of rows)
        picker.append(new Option(repo + (hidden ? " · private" : ""),repo));
      picker.hidden = picker.options.length <= 1;
      nextPage = page + 1;
      gh("more").hidden = rows.length < 100;
      status(picker.hidden ? "GitHub returned no repositories." : "Choose a repository to browse or fetch.");
    });
  }
  gh("discover").onclick = () => discover(1);
  gh("more").onclick = () => discover(nextPage);
  gh("pick").onchange = () => {
    if (link?.head || !gh("pick").value) return;
    gh("repo").value = gh("pick").value;
    gh("branch").value = "";
    gh("permission").value = "one";
    gh("repo").dispatchEvent(new Event("input"));
  };
  gh("write").onchange = syncVault;
  gh("connect").onclick = () =>
    run(async (signal) => {
      guard(signal);
      const repo = requestedScope();
      if (!repo || !vaultOwner()) return;
      ++vaultEpoch;
      status("Review the request in GitHub, then return to PsiDE…");
      const saved = await vault.setup(repo, gh("write").checked, signal);
      guard(signal);
      await syncVault();
      guard(signal);
      status(
        "Connected " +
          (repo === "*" ? "all available repositories" : repo) +
          " for " +
          (saved.write ? "fetch and push." : "fetch only."),
      );
    });
  gh("forget").onclick = () =>
    run(async (signal) => {
      const repo = grantedScope || requestedScope();
      guard(signal);
      if (
        !repo ||
        !vaultOwner() ||
        !(await approve(
          signal,
          "Remove PsiDE’s access?",
          repo === "*" ? "Remove permission for all repositories on this device. Separate per-repository permissions remain." :
          repo + " on this device. Other grants, including any access to all repositories, remain.",
          "Remove access",
        ))
      )
        return;
      await vault.forget(repo, signal);
      guard(signal);
      gh("write").checked = false;
      await syncVault();
      guard(signal);
      status("Removed PsiDE’s access on this device.");
    });
  async function credentials(signal) {
    const input = request(signal);
    if (!temporary) {
      if (!vaultOwner()) throw new GitHubUnavailable();
      status("Checking repository access…");
      input.credential = await vault.connection(input.repo, signal);
      guard(signal);
      if (!input.credential)
        throw Error("Request access to this repository through the GitHub app.");
    }
    return input;
  }
  function tab(remote) {
    el("git-local").setAttribute("aria-pressed", String(!remote));
    el("git-remote").setAttribute("aria-pressed", String(remote));
    el("git-here").hidden = remote;
    el("github").hidden = !remote;
    dialog.scrollTop = 0;
  }
  function clearFetch() {
    fetched = undefined;
    canUpdate = false;
    gh("review").hidden = true;
    gh("files").replaceChildren();
    gh("delete").checked = false;
    gh("message").value = "";
  }
  function repository() {
    const input = gh("repo").value.trim();
    const url =
      /^https:\/\/github\.com\/([a-zA-Z0-9-]+\/[a-zA-Z0-9_.-]+)\/?$/i.exec(
        input,
      );
    return url ? url[1].replace(/\.git$/i, "") : input;
  }
  function renderLink() {
    browser.clear();
    const dest = link || githubDestination(local?.repo);
    gh("repo").value = dest?.repo ?? "";
    gh("branch").value = dest?.branch ?? "";
    sync.render();
    void syncVault();
    gh("repo").readOnly = gh("branch").readOnly = !!link?.head;
    gh("unlink").hidden = !link?.head;
    gh("mode").hidden = !savedSnapshot;
    gh("mode").textContent = link
      ? "Use full history"
      : "Return to snapshot link";
    gh("fetch").hidden = !!savedSnapshot && !link;
    if (link) gh("publish").hidden = true;
  }
  gh("mode").onclick = () => {
    if (temporary) temporary.value = "";
    clearFetch();
    link = link ? undefined : savedSnapshot;
    renderLink();
    status(
      link
        ? "Snapshot sync · " + label(link)
        : "Full history sync. Your snapshot link is unchanged.",
    );
  };
  function busy(flag) {
    el("git-local").disabled =
      el("git-remote").disabled =
      gh("controls").disabled =
        flag;
  }
  function reset() {
    unwatch?.();
    unwatch = undefined;
    clearDiscovery();
    task?.abort();
    task = local = link = savedSnapshot = undefined;
    if (temporary) temporary.value = "";
    busy(false);
    clearFetch();
    ++vaultEpoch;
    tab(false);
    gh("permission").value = "one";
    gh("write").checked = false;
    renderLink();
    status("");
  }
  dialog.addEventListener("close", reset);
  window.addEventListener("pagehide", reset);
  // Native confirm() is suppressed in cross-origin Home frames.
  async function approve(signal, question, detail, action) {
    guard(signal);
    const accepted = await reviewAction(signal, question, detail, action);
    guard(signal);
    return accepted;
  }
  async function reviewAction(signal, question, detail, action) {
    const pop = gh("approval");
    if (pop.open) throw Error("Finish the open review first.");
    gh("question").textContent = question;
    gh("detail").textContent = detail;
    gh("confirm").textContent = action;
    const cancel = () => pop.close("cancel");
    gh("cancel").onclick = cancel;
    gh("confirm").onclick = () => pop.close("approve");
    pop.returnValue = "cancel";
    pop.showModal();
    signal.addEventListener("abort", cancel, { once: true });
    await new Promise((resolve) =>
      pop.addEventListener("close", resolve, { once: true }),
    );
    signal.removeEventListener("abort", cancel);
    return pop.returnValue === "approve";
  }
  function guard(signal) {
    signal.throwIfAborted();
    const now = current();
    if (
      !dialog.open ||
      now.key !== local.key ||
      now.revision !== local.revision ||
      now.repo !== local.repo
    )
      throw Error("Project changed. Reopen Git history and review it again.");
  }
  async function run(operation) {
    if (task) return;
    const controller = (task = new AbortController());
    busy(true);
    try {
      await operation(controller.signal);
    } catch (error) {
      if (task === controller) {
        if (error instanceof GitHubUnavailable) return alternatives(error.message);
        const token = temporary?.value.trim() || "";
        const message = String(error?.message || "GitHub request failed.");
        status(
          (token ? message.replaceAll(token, "[token]") : message).slice(
            0,
            460,
          ),
          true,
        );
      }
    } finally {
      if (task === controller) {
        task = undefined;
        busy(false);
      }
    }
  }
  const request = (signal) => ({
    repo: repository(),
    branch: gh("branch").value.trim(),
    token: temporary?.value.trim() || "",
    signal,
    progress: (message) => {
      if (!signal.aborted) status(message);
    },
  });
  el("git-local").onclick = reset;
  const sync = fullSync({
    gh,
    run,
    local: () => local,
    credentials,
    guard,
    status,
    approve,
    checkLocal,
    persistGit,
    finishGit,
    dialog,
    create,
    nameBranch,
    repository,
  });
  const browser = attachGitHubHistory({
    sync,
    gh,
    dialog,
    guard,
    credentials,
    run,
    status,
    link: () => link || destination(),
    async openRevision(remote, signal) {
      checkManifest(remote);
      const name = remote.repo + " · " + short(remote);
      const gitRepo = await commit(
        remote.files,
        null,
        "Import " + remote.repo + " at " + remote.head,
      );
      guard(signal);
      // A historical revision has no live destination or push baseline.
      await create(name, remote.files, { gitRepo });
      if (!signal.aborted) dialog.close();
    },
  });
  async function remoteTab(direct = false) {
    await run(async (signal) => {
      if (!el("github").hidden && gh("alternatives").hidden) return;
      tab(true);
      if (!temporary) {
        // All GitHub entry points, including the footer and Push / fetch,
        // must see an answer from @github before offering any grant actions.
        if (!vault) throw new GitHubUnavailable();
        if (!vaultOwner()) return alternatives(vault.localUser()
          ? "GitHub is offline. Open a local folder or use Git instead."
          : "Sign in to Home to use the GitHub app.");
        alternatives("Checking the GitHub app…");
        gh("retry").disabled = true;
        try {
          await vault.status("*", signal);
          signal.throwIfAborted();
        } catch (error) {
          if (!signal.aborted) alternatives(error.message);
          return;
        } finally {
          gh("retry").disabled = false;
        }
      }
      gh("controls").hidden = gh("open-project").hidden = false;
      gh("alternatives").hidden = true;
      const changed = () => {
        if (!dialog.open || el("github").hidden || !grantedScope) return;
        reset();
        status("GitHub access changed. Reopen GitHub to check permissions.");
      };
      unwatch?.();
      unwatch = vault?.watchAccess?.(first => { if (!first) changed(); }, changed);
      local = current();
      status("Reading local history…");
      const [saved, tree] = await Promise.all([
        read(local.key, local.repo?.branch),
        local.repo && workingTreeId(local.repo, local.files),
      ]);
      guard(signal);
      savedSnapshot = saved;
      link =
        saved && local.repo?.upstreams?.has(local.repo.branch)
          ? undefined
          : saved;
      clean = !!local.repo && local.repo.tree === tree;
      renderLink();
      status(
        link?.head
          ? "Linked at " + short(link) + ". Fetch before pushing."
          : "Browse a repository, fetch every ancestor, or compare a single snapshot.",
      );
      if (direct && (link?.head || githubDestination(local.repo)))
        await browser.browse(signal);
    });
    if (!link?.head && !task && dialog.open && !el("github").hidden && !gh("controls").hidden)
      gh("repo").focus();
  }
  el("git-remote").onclick = () => remoteTab();
  gh("retry").onclick = () => remoteTab();
  gh("local").onclick = reset;
  gh("folder").onclick = () => {
    reset();
    dialog.close();
    el("directory").click();
  };
  gh("browse").onclick = () => run(browser.browse);
  for (const input of [gh("repo"), gh("branch")])
    input.oninput = () => {
      browser.clear();
      if (input === gh("repo")) gh("write").checked = false;
      void syncVault();
      clearFetch();
      if (temporary) temporary.value = "";
      status("Browse commits or fetch this branch to review its files.");
    };
  gh("unlink").onclick = () =>
    run(async (signal) => {
      guard(signal);
      if (
        !(await approve(
          signal,
          "Unlink GitHub?",
          label(link) + "\nBoth copies and their history will be kept.",
          "Unlink",
        ))
      )
        return;
      await remember(local.key, link, undefined);
      guard(signal);
      savedSnapshot = link = undefined;
      clearFetch();
      renderLink();
      if (temporary) temporary.value = "";
      status("Unlinked. Fetch another branch or repository to compare it.");
    });

  const diff = () => changes(local.files, fetched.files, link?.paths);
  const incoming = () =>
    changes(fetched.files, local.files, local.files.keys());
  function checkManifest(remote) {
    try {
      const {manifest} = projectPlan(remote.files);
      if (
        !manifest ||
        typeof manifest.entry !== "string" ||
        !remote.files.has(manifest.entry)
      )
        throw Error();
    } catch {
      throw Error(
        "Invalid app.toml or missing entry file. Review this project on GitHub first.",
      );
    }
  }
  function review() {
    const changed = !!link?.head && link.head !== fetched.head;
    const imported = fetched.files.has("app.toml");
    const groups = changed ? incoming() : diff();
    const count =
      groups.Add.length + groups.Replace.length + groups.Remove.length;
    gh("review").hidden = false;
    gh("result").textContent = label(fetched) + " · " + short(fetched);
    gh("summary").textContent =
      (changed ? "Changes from GitHub · " : "Changes if pushed · ") +
      groups.Add.length +
      " added · " +
      groups.Replace.length +
      " replaced · " +
      groups.Remove.length +
      " deleted";
    gh("files").replaceChildren();
    gh("files").setAttribute(
      "aria-label",
      changed ? "Incoming differences" : "Changes if pushed",
    );
    for (const [action, names] of Object.entries(groups))
      for (const name of names) {
        const row = document.createElement("div"),
          op = document.createElement("b"),
          path = document.createElement("bdi");
        op.textContent = action;
        path.textContent = name;
        row.className = "gh-" + action.toLowerCase();
        row.append(op, path);
        gh("files").append(row);
      }
    gh("files").hidden = !gh("files").childElementCount;
    gh("open").hidden = !imported;
    gh("update").hidden = !sameBranch() || !canUpdate;
    gh("link").hidden = !!savedSnapshot || !clean;
    gh("send").hidden =
      !sameBranch() || !link?.head || changed || !clean || count === 0;
    gh("delete-row").hidden = !groups.Remove.length;
    gh("delete").checked = false;
    gh("remove-note").textContent =
      "Delete the " +
      groups.Remove.length +
      " paths marked Remove from GitHub.";
    gh("message").value = (local.repo?.history[0]?.message || "")
      .split("\n")[0]
      .slice(0, 180);
    gh("guide").textContent = [
      !sameBranch()
        ? "Snapshot sync belongs to local branch " +
          (link.localBranch || "main") +
          ". Switch to that branch, unlink the snapshot, or use full history."
        : changed
          ? canUpdate
            ? "The remote branch advanced. Update your clean project and keep its local history."
            : "The remote branch changed. Push is blocked. Open a fresh project and reapply your edits."
          : !clean
            ? "Commit the current files in This browser before linking or pushing."
            : !link?.head
              ? "Linking records this destination locally. It sends no files."
              : count === 0
                ? "All managed files match."
                : "",
      imported
        ? "Opening creates a separate project with a local starting commit."
        : "Opening requires app.toml at the repository root.",
      "Dotfiles, dependency folders and remote paths marked Keep stay on GitHub.",
    ]
      .filter(Boolean)
      .join(" ");
  }
  gh("use").onclick = () => {
    const branch = browser.branch();
    if (!branch || (link?.head && link.branch !== branch)) return;
    clearFetch();
    gh("branch").value = branch;
    browser.leave();
    status(
      "Selected " +
        branch +
        ". Fetch to compare current files before linking or pushing.",
    );
    gh("fetch").focus();
  };
  gh("fetch").onclick = () =>
    run(async (signal) => {
      clearFetch();
      guard(signal);
      status("Fetching branch…");
      const input = await credentials(signal);
      const remote = await fetchGitHub(input);
      guard(signal);
      if (
        link?.head &&
        (link.repo !== remote.repo || link.branch !== remote.branch)
      )
        throw Error(
          "Repository or branch changed. Unlink before changing the destination.",
        );
      if (
        clean &&
        link?.head &&
        link.head !== remote.head &&
        link.localHead === local.repo.head &&
        remote.files.has("app.toml")
      ) {
        status("Checking GitHub history…");
        canUpdate =
          remote.parent === link.head ||
          (await isGitHubAhead({
            ...input,
            previous: link.head,
            head: remote.head,
          }).catch(() => false));
        guard(signal);
      }
      fetched = remote;
      gh("repo").value = remote.repo;
      gh("branch").value = remote.branch;
      review();
      status(
        "Fetched " +
          remote.files.size +
          " project files. Your working files are unchanged.",
      );
    });
  gh("open").onclick = () =>
    run(async (signal) => {
      guard(signal);
      const remote = fetched;
      if (!remote?.files.has("app.toml")) return;
      checkManifest(remote);
      const name = label(remote);
      const gitRepo = await commit(
        remote.files,
        null,
        "Import " + name + " at " + remote.head,
      );
      guard(signal);
      await create(name, remote.files, {
        gitRepo,
        link: baseline(remote, remote.files.keys(), gitRepo.head),
      });
      if (!signal.aborted) dialog.close();
    });
  async function ensureRecent(signal) {
    await checkLocal(local, signal);
    const [saved, head] = await Promise.all([
      read(local.key, local.repo?.branch),
      localHead(local.key),
    ]);
    guard(signal);
    if (
      !clean ||
      !sameBranch() ||
      !local.repo ||
      local.repo.head !== head ||
      link?.version !== saved?.version
    )
      throw Error(
        "Local history or the GitHub link changed. Reopen the project before continuing.",
      );
  }
  gh("update").onclick = () =>
    run(async (signal) => {
      if (!canUpdate || !clean || link.localHead !== local.repo.head) return;
      const remote = fetched;
      checkManifest(remote);
      await ensureRecent(signal);
      const { Add, Replace, Remove } = incoming();
      if (
        !(await approve(
          signal,
          "Update this project?",
          label(remote) +
            " at " +
            short(remote) +
            "\n\n" +
            Add.length +
            " added · " +
            Replace.length +
            " replaced · " +
            Remove.length +
            " deleted" +
            "\n\nThe previous snapshot stays in local Git history." +
            (Remove.length
              ? "\n\nFiles to delete locally\n" + Remove.join("\n")
              : ""),
          "Confirm update",
        ))
      )
        return;
      const files = await checkout(local.repo);
      const next =
        Add.length + Replace.length + Remove.length
          ? await commit(
              remote.files,
              local.repo,
              "Update " + label(remote) + " at " + remote.head,
            )
          : local.repo;
      await ensureRecent(signal);
      await update(local, next, remote.files, {
        before: link,
        after: baseline(remote, remote.files.keys(), next.head, next.branch),
        files,
        revision: local.revision,
        signal,
      });
      if (!signal.aborted) dialog.close();
    });
  gh("link").onclick = () =>
    run(async (signal) => {
      if (!fetched || savedSnapshot) return;
      await ensureRecent(signal);
      if (
        !(await approve(
          signal,
          "Link this project?",
          label(fetched) +
            " at " +
            short(fetched) +
            "\nNothing will be uploaded.",
          "Link project",
        ))
      )
        return;
      await ensureRecent(signal);
      // Remote-only paths were never managed by this workspace.
      const { Add, Replace } = diff();
      const next = baseline(
        fetched,
        [...fetched.files.keys()].filter((path) => local.files.has(path)),
        Add.length || Replace.length ? null : local.repo.head,
        local.repo.branch,
      );
      await remember(local.key, link, next);
      guard(signal);
      savedSnapshot = link = next;
      renderLink();
      review();
      status("Linked in this browser. No files sent.");
    });
  gh("push").onclick = () =>
    run(async (signal) => {
      guard(signal);
      if (!fetched || !link?.head || link.head !== fetched.head)
        throw Error("Fetch and review this branch first.");
      const input = await credentials(signal),
        message = gh("message").value.trim();
      if (!input.token && !input.credential?.write)
        throw Error("Request push access for this repository before pushing.");
      if (!message) throw Error("Enter a GitHub commit message.");
      if (input.repo !== link.repo || input.branch !== link.branch)
        throw Error("Destination changed. Fetch again.");
      const files = await checkout(local.repo);
      await ensureRecent(signal);
      const { Add, Replace, Remove } = changes(
        files,
        fetched.files,
        link.paths,
      );
      if (Remove.length && !gh("delete").checked)
        throw Error("Review the Remove paths and confirm deletion first.");
      if (
        !(await approve(
          signal,
          "Push one commit to GitHub?",
          label(link) +
            " at " +
            short(link) +
            "\n\n" +
            Add.length +
            " added · " +
            Replace.length +
            " replaced · " +
            Remove.length +
            " deleted\n\n" +
            message +
            (Remove.length ? "\n\nFiles to delete\n" + Remove.join("\n") : ""),
          "Confirm push",
        ))
      )
        return;
      await ensureRecent(signal);
      const previous = link,
        key = local.key;
      try {
        const result = await pushGitHub({
          ...input,
          files,
          head: previous.head,
          removed: Remove,
          message,
        });
        guard(signal);
        const next = baseline(
          result,
          files.keys(),
          local.repo.head,
          local.repo.branch,
        );
        await remember(key, previous, next);
        guard(signal);
        savedSnapshot = link = next;
        clearFetch();
        renderLink();
        status(
          (result.unchanged ? "Already current at " : "Pushed one commit · ") +
            short(next) +
            ". Fetch to review again.",
        );
      } catch (error) {
        if (!signal.aborted) clearFetch();
        throw Error(
          (error?.message || "Push interrupted.") +
            " Fetch to check GitHub before retrying.",
        );
      }
    });
  return { reset, startVault, vault: () => vault, reviewAction, browseProject: () => remoteTab(true) };
}
