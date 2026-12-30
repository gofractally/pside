// Optional anonymous transport. A locator is a hint only. The same Files CID
// check in materialize() governs network, GitHub and local cache results.
import { ordinaryBytes, safePath } from "./files.mjs";

const metadataLimit = 8 << 20;
const transferLimit = 96 << 20;
const maxRequests = 2048;
const parallel = 6;
const check = (ok, message) => { if (!ok) throw Error(message); };
const publicTree = /^https:\/\/github\.com\/([a-zA-Z0-9][a-zA-Z0-9-]{0,38})\/([a-zA-Z0-9_][a-zA-Z0-9_.-]{0,99})\/tree\/([a-f0-9]{40})\/((?:deps|inputs|libraries)\/[a-zA-Z][a-zA-Z0-9_+-]{0,62}|ui\/(?:vendor|common|psio|shared)|tests\/(?:vendor|psio)|rust\/vectors)$/;
export function githubLocation(pin, mount) {
  for (const location of pin.locations ?? []) {
    const match = publicTree.exec(location);
    if (!match || match[0] !== location) continue;
    const [, owner, repo, revision, folder] = match;
    if (folder === mount && pin.revision === revision &&
        !owner.endsWith("-") && !owner.includes("--") && !repo.includes("..") && !repo.endsWith("."))
      return {owner, repo, revision};
  }
  throw Error("No public GitHub export at the pinned revision for " + mount);
}

async function readPublic({ owner, repo, revision, path, limit }) {
  const prefix = owner + "/" + repo + "/";
  const url = path
    ? "https://raw.githubusercontent.com/" + prefix + revision + "/" + path
    : "https://api.github.com/repos/" + prefix + "git/trees/" + revision + "?recursive=1";
  const stop = new AbortController();
  const timeout = setTimeout(() => stop.abort(), 30000);
  try {
    const response = await fetch(url, {
      credentials: "omit", redirect: "error", referrerPolicy: "no-referrer",
      signal: stop.signal, cache: "no-store",
    });
    check(response.status === 200 && !response.redirected, "GitHub refused a public read (" +
      response.status + "). Check repository visibility and anonymous rate limits.");
    check(Number(response.headers.get("Content-Length") ?? 0) <= limit, "Oversized GitHub response");
    const reader = response.body.getReader();
    const data = new Uint8Array(limit);
    let size = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      check(size + value.length <= limit, "Oversized GitHub response");
      data.set(value, size);
      size += value.length;
    }
    return data.subarray(0, size);
  } finally {
    clearTimeout(timeout);
    stop.abort();
  }
}

// The CLI supplies a bounded, anonymous GET transport. The browser applies
// the same limits while streaming each response. No URLs from API responses
// are followed and no Git process or GitHub account is needed.
export function githubReader(batch = requests => Promise.all(requests.map(readPublic))) {
  const trees = new Map();
  let count = 0, transferred = 0, content = 0;
  async function request(items) {
    count += items.length;
    check(count <= maxRequests, "Too many anonymous GitHub requests");
    const replies = await batch(items);
    check(replies.length === items.length, "Missing GitHub response");
    for (const [i, data] of replies.entries()) {
      check(data instanceof Uint8Array && data.length <= items[i].limit &&
        (transferred += data.length) <= transferLimit, "GitHub transfer limit exceeded");
    }
    return replies;
  }
  return async (pin, mount) => {
    const repo = githubLocation(pin, mount);
    const key = [repo.owner, repo.repo, repo.revision].join("/");
    let entries = trees.get(key);
    if (!entries) {
      const [data] = await request([{...repo, limit: metadataLimit}]);
      const tree = JSON.parse(new TextDecoder("utf8", {fatal:true}).decode(data));
      check(tree?.truncated === false && Array.isArray(tree.tree) && tree.tree.length <= 65536,
        "Incomplete GitHub tree. Use a verified local cache instead.");
      entries = tree.tree;
      trees.set(key, entries);
    }
    const files = [], names = new Set();
    for (const entry of entries) {
      const path = entry?.path;
      check(typeof path === "string", "Invalid GitHub tree path");
      if (!(path === mount || path.startsWith(mount + "/") || mount.startsWith(path + "/"))) continue;
      safePath(path);
      check(/^[A-Za-z0-9_+.,@/-]+$/.test(path) && !names.has(path), "Invalid or duplicate GitHub path");
      names.add(path);
      if (entry.type === "tree" && entry.mode === "040000") continue;
      check(path.startsWith(mount + "/") && entry.type === "blob" &&
        (entry.mode === "100644" || entry.mode === "100755"),
        "Expected ordinary files only, no links or submodules in " + mount);
      const size = entry.size;
      check(Number.isSafeInteger(size) && size >= 0 && (content += size) <= ordinaryBytes,
        "Oversized GitHub export " + mount);
      files.push({...repo, path, limit:size});
    }
    check(files.length && count + files.length <= maxRequests,
      "Missing or oversized GitHub export " + mount);
    const result = new Map();
    for (let i = 0; i < files.length; i += parallel) {
      const items = files.slice(i, i + parallel);
      const replies = await request(items);
      for (const [j, {path,limit}] of items.entries()) {
        check(replies[j].length === limit, "Unexpected byte count in " + path);
        result.set(path.slice(mount.length + 1), replies[j]);
      }
    }
    return result;
  };
}
