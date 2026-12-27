// Check the logical profile against the installed SDK and maintain the
// offline hashes for its nested modules. This tool never loads an app.
import { readFile, readdir, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { brotliDecompressSync } from "node:zlib";
import { createHash } from "node:crypto";
import { fingerprint, safePath } from "../ui/files.mjs";

const [sdkDir, change] = process.argv.slice(2);
if (!sdkDir || (change && change !== "--update"))
  throw Error("Use node tools/network-sdk.mjs PATH_TO_PSIDE_KIT [--update]");
const installed = resolve(sdkDir);
// Mac bundles keep some inputs compressed at rest. Verify their logical
// contents, just as the browser does after the host serves them.
async function installedInput(name) {
  const path = join(installed, safePath(name));
  try {
    return await readFile(path);
  } catch (e) {
    if (e.code !== "ENOENT") throw e;
    return brotliDecompressSync(await readFile(path + ".br"));
  }
}
const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const net = join(root, "ui/network");
const worker = join(root, "offline-worker.js");
const read = async (name) => readFile(join(net, safePath(name)));

// The release kit supplies already-compiled Rust dependencies. An app's
// optimization settings cannot recompile object code in libpsibase. A kit
// containing LLVM bitcode can instead optimize it together with app code.
// Check the maintainer's pinned recipe here, outside the app/debug drivers.
const manifestPath = "sdk/cargo/manifest.json";
const manifestBytes = await installedInput(manifestPath);
const manifest = JSON.parse(manifestBytes);
const recipe = manifest.libraryProfiles?.psibase;
const bitcode = recipe?.linkerPluginLto === true;
const allowedLevels = bitcode ? ["1", "2", "3", "s", "z"] : ["1"];
if (!allowedLevels.includes(recipe?.optLevel))
  throw Error("Release SDK requires psibase optLevel 1 or optimized linker-plugin LTO. " +
    "Found " + JSON.stringify(recipe?.optLevel ?? null) + " in " + manifestPath +
    ". Rebuild the SDK libraries and refresh the locks.");
const archives = manifest.files.filter(f => /^\/deps\/libpsibase(?:-[a-f0-9]{16})?\.rlib$/.test(f.path));
if (archives.length !== 1 || !/^[a-f0-9]{64}$/.test(archives[0].sha256))
  throw Error("Release SDK requires one pinned libpsibase archive.");
const [archive] = archives;
const bytes = await installedInput("sdk/cargo/files/" + archive.sha256);
if (bytes.length !== archive.size || createHash("sha256").update(bytes).digest("hex") !== archive.sha256)
  throw Error("The libpsibase archive differs from its release SDK manifest.");
for (const profile of ["units", "network", "system", "extended"]) {
  const lock = JSON.parse(await read("sdk/" + profile + ".lock"));
  const inputs = new Map();
  for (const name of JSON.parse(await read("sdk/" + profile + "-inputs.json"))) {
    safePath(name);
    const local = name === "project.mjs" ? null :
      await read(name).catch(e => { if (e.code !== "ENOENT") throw e; });
    // A pure forwarding module is the installed file, not a second driver.
    const forward = local && /^export (?:\*|\{ default \}) from "\.\.\//.test(local.toString());
    const bytes = local && !forward ? local : await installedInput(name);
    inputs.set(name, bytes);
  }
  if (!inputs.get(manifestPath)?.equals(manifestBytes))
    throw Error("The " + profile + " profile must pin the installed release SDK manifest.");
  if (lock.profile !== "pside-" + profile || await fingerprint(inputs) !== lock.sdk)
    throw Error("The " + profile + " inputs differ from the installed SDK. Check the shared modules and network profile.");
  console.log(profile, lock.sdk);
}
const rows = [];
for (const file of (await readdir(net, { recursive: true, withFileTypes: true }))) {
  if (!file.isFile()) continue;
  const key = join(file.parentPath, file.name).slice(net.length + 1).replaceAll("\\", "/");
  if (!/^[a-z0-9\/-]+\.(?:m?js|json|lock)$/.test(key)) throw Error("Unexpected input " + key);
  const data = await read(key);
  rows.push(["network/" + key, createHash("sha256").update(data).digest("hex"), data.length, "rust"]);
}
const marker = "// Network SDK offline assets (tools/network-sdk.mjs)";
const old = await readFile(worker, "utf8");
const list = rows.map(row => "  " + JSON.stringify(row)).sort().join(",\n");
const data = marker + "\nBUILD.files.push(\n" + list + "\n);\n// End network SDK assets";
const next = old.replace(/\/\/ Network SDK offline assets[\s\S]*?\/\/ End network SDK assets/, data);
if (!old.includes(marker)) throw Error("Missing network SDK marker");
if (change) await writeFile(worker, next);
else if (next !== old) throw Error("Refresh the network SDK offline hashes with --update");
console.log("Checked", rows.length, "offline inputs");
