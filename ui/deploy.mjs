// Node 22+. Only deploy a finished, dedicated release directory. Keep signing
// keys outside it. The CLI reads PSIBASE_TOKEN from its environment.
import { createHash } from "node:crypto";
import { listing, serviceModules } from "./publish.mjs";
import { spawn } from "node:child_process";
import { createReadStream } from "node:fs";
import { lstat, readFile, readdir, realpath } from "node:fs/promises";
import { basename, join, resolve, sep } from "node:path";

function check(ok, message) {
  if (!ok) throw new Error(message);
}

function endpoint(value) {
  const url =
    typeof value === "string" && URL.canParse(value) && new URL(value);
  check(
    url &&
      /^https?:$/.test(url.protocol) &&
      !url.username &&
      !url.password &&
      !url.hash &&
      !url.search,
    "Use an HTTP(S) endpoint without credentials, query or fragment.",
  );
  return url.href;
}

function proxyUrl(value) {
  if (typeof value !== "string" || !value.startsWith("unix:"))
    return endpoint(value);
  const socket = value.slice(5);
  check(
    socket.length > 1 &&
      socket.startsWith("/") &&
      socket === resolve(socket) &&
      !/[?#%\\\x00-\x20\x7f]/.test(socket),
    "Use unix:/absolute/path/to/socket.",
  );
  return value;
}

// Match psibase::app_deploy::deployed_code_hash. Files reads the original
// Wasm and stores code_not_compressed, a complete Brotli stream with 64 KiB
// literal blocks. Hash each header and slice directly, with no extra module.
export function deployedCodeHash(wasm) {
  const hash = createHash("sha256");
  const header = Buffer.alloc(3);
  for (let offset = 0; offset < wasm.length; offset += 65536) {
    const piece = wasm.subarray(offset, offset + 65536);
    // The first block follows the zero bit selecting the stream's window.
    const shift = offset === 0 ? 4 : 3;
    header.writeUIntLE((65536 + piece.length - 1) << shift, 0, 3);
    hash.update(header).update(piece);
  }
  return hash.update(Uint8Array.of(wasm.length ? 3 : 6)).digest("hex");
}

// CIDv1, dag-pb, sha2-256, 32 digest bytes. Reject noncanonical padding.
// setEntry receives only the digest. The optimistic guard takes the full CID.
function folderHash(cid) {
  check(typeof cid === "string" && /^bafybei[a-h][a-z2-7]{50}[aeimquy4]$/.test(cid),
    "Files did not report the local folder CID. No release was requested.");
  const bytes = Buffer.alloc(36);
  let bits = 0, pending = 0, at = 0;
  for (const c of cid.slice(1)) {
    pending = (pending << 5) | "abcdefghijklmnopqrstuvwxyz234567".indexOf(c);
    bits += 5;
    if (bits >= 8) {
      bits -= 8;
      bytes[at++] = pending >>> bits;
    }
  }
  const digest = bytes.subarray(4);
  check(digest.some(Boolean), "A zero entry would unpublish this account.");
  return digest.toString("hex");
}

async function inspect(root, account) {
  const files = new Set();
  const digests = new Map();
  let bytes = 0;
  async function walk(path, prefix) {
    for (const name of await readdir(path)) {
      check(
        !/[\\\x00-\x1f\x7f\ufffd]/u.test(name),
        "Unsafe file name in release.",
      );
      const file = join(path, name);
      const stat = await lstat(file);
      check(
        stat.isDirectory() || (stat.isFile() && stat.nlink === 1),
        "Release must contain only regular files and directories, without links.",
      );
      check(!name.startsWith("."), "Remove hidden files before deploying.");
      if (stat.isDirectory()) await walk(file, prefix + name + "/");
      else {
        const path = prefix + name;
        files.add(path);
        bytes += stat.size;
        // A same-length edit of any file can change a release, including
        // a site asset outside the service metadata. Bound working memory.
        const hash = createHash("sha256");
        for await (const chunk of createReadStream(file)) hash.update(chunk);
        digests.set(path, hash.digest("hex"));
      }
    }
  }
  check(
    (await lstat(root)).isDirectory(),
    "Choose a release directory, not a link.",
  );
  await walk(root, "");
  check(
    [...files].some((path) => path.startsWith("site/")),
    "The release needs a nonempty site/.",
  );
  async function metadata(name) {
    check(files.has(name), "Missing " + name);
    const text = await readFile(join(root, name), "utf8");
    let obj;
    try {
      obj = JSON.parse(text);
    } catch {}
    check(
      obj && typeof obj === "object" && !Array.isArray(obj),
      "Invalid " + name,
    );
    return obj;
  }
  const app = await metadata("psibase.json");
  const units = files.has("source/pside.json") && (await metadata("source/pside.json")).format === "units-v1";
  if (files.has("profile.json")) await metadata("profile.json");
  check(
    app.account === undefined || app.account === account,
    "The selected account does not match psibase.json.",
  );
  const meta = new Map();
  for (const path of files)
    if (path === "psibase.json" || path === "profile.json" || path === "source/pside.json" ||
        path === "server" || path.startsWith("server/") || (units && path.startsWith("schema/")))
      meta.set(path, await readFile(join(root, path)));
  const modules = serviceModules(meta, account).map(({ wasm, ...part }) => ({
    ...part, codeHash: deployedCodeHash(wasm),
  }));
  return { files: files.size, bytes, modules, meta, digests };
}

export function installationActions(account, folder, expected, modules) {
  const hash = folderHash(expected);
  const actions = [];
  const add = (service, method, data, sender = account) =>
    actions.push({ sender, service, method, data });
  if (modules.length === 2) {
    const name = account + "+1";
    add("accounts", "preapproveAcc", { name });
    add("auth-delg", "newAccount", { name, owner: account, mode: "matchExisting" });
  }
  if (modules.length === 2 || modules[0]?.server)
    add("http", "registerServer", { server: modules.length === 2 ? account + "+1" : account });
  for (const { target, codeHash } of modules)
    add("setcode", "authCode", { service: target, codeHash, vmType: 0, vmVersion: 0 });
  if (modules.length)
    add("ipfs", "deploy", { folder, code: modules.map(({ sub, name }) => ({ sub, name })), site: false });
  for (const { target, source, sub } of modules) {
    const data = { schema: JSON.parse(source) };
    if (sub === 0) add("packages", "setSchema", data);
    else {
      // psibase push packs this nested PrettyAction using the registered
      // packages schema. Only the owner signs the outer transaction.
      add("auth-delg", "actAs", {
        account: target,
        actions: [{ sender: target, service: "packages", method: "setSchema", data }],
      });
    }
  }
  add("setcode", "setEntry", { account, kind: 1, hash });
  add("ipfs", "setPathIf", { path: folder, id: expected, was: expected });
  add("ipfs", "deploy", { folder, code: [], site: true });
  add("ipfs", "followEntry", { account });
  return actions;
}

// Never forward raw output or child-process errors, which may include key
// paths, arguments, or credentials from the local CLI.
function run(program, step, args, input) {
  return new Promise((done, fail) => {
    const error = () => fail(new Error("Could not run " + step + "."));
    try {
      const child = spawn(program, args, {
        stdio: ["pipe", "pipe", "ignore"],
        shell: false,
      });
      let text = "";
      child.stdout.setEncoding("utf8");
      child.stdout.on("data", (data) => {
        text += data;
      });
      child.once("error", error);
      child.once("close", (code) => {
        if (code === 0) return done(text);
        const reason =
          step === "atomic publication"
            ? " The upload remains staged. Check the release folder, account permissions and installed services."
            : "";
        fail(new Error(step + " failed (exit " + code + ")." + reason));
      });
      child.stdin.on("error", error);
      child.stdin.end(input);
    } catch {
      error();
    }
  });
}

// The upload plan is calculated from the local snapshot, before any
// transactions. Require both the initial plan and a successful final receipt.
// Never take the expected ID from a fresh network lookup.
function stagedCid(output, root, { files, bytes, account, folder }) {
  const lines = output.trimEnd().split(/\r?\n/);
  const prefix =
    root + ": " + files + " files, " + bytes + " bytes, folder id ";
  const first = lines[0];
  const cid = first.slice(prefix.length);
  check(
    first.startsWith(prefix),
    "Files did not report the local folder CID. No release was requested.",
  );
  folderHash(cid);
  const dest = account + folder;
  check(
    lines.at(-1) === "Uploaded. " + dest + " is now folder " + cid ||
      lines.at(-1) === dest + " is this folder already: nothing to do",
    "Could not confirm the staged folder. No release was requested.",
  );
  return cid;
}

/** A dry run validates local inputs only. Files permission is checked on chain. */
export async function deploy(
  dir,
  {
    node,
    account,
    dryRun = true,
    list = false,
    sign,
    folder,
    ca,
    proxy,
    psibase = "psibase",
    beforeRelease,
  } = {},
) {
  check(
    typeof dir === "string" && dir.trim() && !/[\n\r\0]/.test(dir),
    "Choose an assembled release directory.",
  );
  check(
    typeof account === "string" &&
      account.length <= 24 &&
      /^[a-z0-9]+(-[a-z0-9]+)*$/.test(account),
    "Choose the app's primary account explicitly.",
  );
  check(typeof dryRun === "boolean", "dryRun must be a boolean.");
  check(typeof list === "boolean", "list must be a boolean.");
  const root = resolve(dir);
  folder ??= basename(root);
  check(
    typeof folder === "string" &&
      /^\/?[a-zA-Z0-9_][a-zA-Z0-9._-]{0,254}$/.test(folder),
    "Choose one top-level release folder of at most 255 characters.",
  );
  folder = "/" + folder.replace(/^\//, "");
  check(
    !/^\/(site|apps)(\/|$)/.test(folder),
    "Choose a separate release folder outside /site and /apps.",
  );
  const args = ["--api", endpoint(node)];
  if (proxy) args.push("--proxy", proxyUrl(proxy));
  if (ca) args.push("--ca", resolve(ca));
  for (const key of [sign].flat()) {
    if (key === undefined) continue;
    check(
      typeof key === "string" &&
        key.trim() &&
        !/^pkcs11:|^[KL5][1-9A-HJ-NP-Za-km-z]{50,51}$/.test(key),
      "Provide a signing key file outside the release.",
    );
    const path = resolve(key);
    const actual = dryRun ? path : await realpath(path).catch(() => null);
    check(
      actual &&
        !actual.startsWith((await realpath(root)) + sep) &&
        !path.startsWith(root + sep),
      "Use an existing signing key file outside the release.",
    );
    args.push("--sign", path);
  }
  const { modules, meta, digests, ...totals } = await inspect(root, account);
  const report = {
    dryRun,
    account,
    folder,
    steps: [
      "upload",
      ...(modules.length === 2 ? ["accounts.preapproveAcc", "auth-delg.newAccount"] : []),
      ...(modules.length === 2 || modules[0]?.server ? ["http.registerServer"] : []),
      ...modules.map(() => "setcode.authCode"),
      ...(modules.length ? ["ipfs.deploy", "packages.setSchema"] : []),
      ...(modules.length === 2 ? ["auth-delg.actAs"] : []),
      "setcode.setEntry", "ipfs.setPathIf", "ipfs.deploy", "ipfs.followEntry",
    ],
    ...(modules.length && {
      services: modules.map(({ target, codeHash }) => ({ account: target, codeHash })),
    }),
    scope: dryRun
      ? modules.length ? "Local service, schema and site checks only. No upload or signature." : "Local site checks only. No CID, permissions, network or signing checks."
      : "Staged in Files and published in one owner-signed transaction.",
    ...totals,
  };
  let card;
  if (list) {
    const { title, summary, category } = listing(meta, account);
    card = {
      sender: account,
      service: "appstore",
      method: "list",
      data: { folder: "/site", name: title, line: summary, category },
    };
    report.steps.push("appstore.list");
  }
  if (dryRun) return report;

  const upload = await run(psibase, "psibase files upload", [
    "files",
    "upload",
    ...args,
    "--sender",
    account,
    "--to",
    folder,
    // Files infers objective storage from the role-based manifest only.
    // Keep an SDK unit release byte-for-byte intact and name its Wasms.
    ...modules.flatMap(part => part.objective ? ["--objective", part.name] : []),
    root,
  ]);
  const cid = stagedCid(upload, root, report);
  const again = await inspect(root, account);
  check(again.files === totals.files && again.bytes === totals.bytes &&
    [...digests].every(([path, hash]) => again.digests.get(path) === hash) &&
    [...meta].every(([path, bytes]) => again.meta.get(path)?.equals(bytes)),
    "The release changed during upload. No installation was requested.");
  await beforeRelease?.();
  const actions = installationActions(account, folder, cid, modules);
  if (card) actions.push(card);
  await run(psibase, "atomic publication", ["push", ...args, "-"], JSON.stringify(actions));
  return { ...report, cid };
}
