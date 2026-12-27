// Run with Node 22.18 or newer. Exercise the maintainer command in an
// isolated checkout, so --update can never edit the real offline worker.
import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import process from "node:process";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { brotliCompressSync } from "node:zlib";
import { fingerprint } from "../ui/files.mjs";

type Options = { compressed?: boolean, corruptArchive?: boolean, omitManifest?: boolean };
async function check(psibase: unknown, options: Options = {}) {
  const dir = mkdtempSync(join(tmpdir(), "pside-sdk-"));
  try {
    for (const path of ["tools", "ui/network/sdk", "kit/sdk/cargo/files"])
      mkdirSync(join(dir, path), { recursive: true });
    for (const path of ["tools/network-sdk.mjs", "ui/files.mjs"])
      copyFileSync(new URL("../" + path, import.meta.url), join(dir, path));
    const worker = join(dir, "offline-worker.js");
    const marker = "// Network SDK offline assets (tools/network-sdk.mjs)\n// End network SDK assets";
    writeFileSync(worker, marker);
    const encoder = new TextEncoder();
    const archive = encoder.encode("archive fixture");
    const hash = new Uint8Array(await crypto.subtle.digest("SHA-256", archive));
    const sha256 = Array.from(hash, n => n.toString(16).padStart(2, "0")).join("");
    const manifest = encoder.encode(JSON.stringify({
      libraryProfiles: { psibase },
      files: [{ path: "/deps/libpsibase.rlib", sha256, size: archive.length }],
    }));
    const path = "sdk/cargo/manifest.json";
    function install(file: string, data: Uint8Array) {
      writeFileSync(join(dir, "kit", file + (options.compressed ? ".br" : "")),
        options.compressed ? brotliCompressSync(data) : data);
    }
    install(path, manifest);
    install("sdk/cargo/files/" + sha256, options.corruptArchive ? new Uint8Array(archive.length) : archive);
    const inputs = new Map([[path, manifest]]);
    if (options.omitManifest) inputs.clear();
    const sdk = await fingerprint(inputs);
    for (const name of ["units", "network", "system", "extended"]) {
      const base = join(dir, "ui/network/sdk", name);
      writeFileSync(base + "-inputs.json", JSON.stringify([...inputs.keys()]));
      writeFileSync(base + ".lock", JSON.stringify({ profile: "pside-" + name, sdk }));
    }
    function run(...args: string[]) {
      const child = spawnSync(process.execPath, ["tools/network-sdk.mjs", "kit", ...args],
        { cwd: dir, encoding: "utf8", timeout: 15000, env: process.env });
      assert.ifError(child.error);
      assert.equal(child.signal, null);
      return child;
    }
    const result = run("--update");
    if (result.status !== 0) {
      assert.equal(readFileSync(worker, "utf8"), marker);
      return result.stderr;
    }
    assert.ok(readFileSync(worker, "utf8") !== marker);
    const verify = run();
    assert.equal(verify.status, 0, verify.stderr);
    return "";
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test("release kit accepts level 1 object code and optimized LTO recipes", async () => {
  assert.equal(await check({ optLevel: "1", codegenUnits: 64 }), "");
  assert.equal(await check({ optLevel: "s", linkerPluginLto: true }, { compressed: true }), "");
});
test("even freshly locked profiles reject unoptimized or missing release library recipes", async () => {
  for (const recipe of [undefined, { optLevel: "0" }, { optLevel: "0", linkerPluginLto: true },
    { optLevel: "s", linkerPluginLto: "true" }])
    assert.match(await check(recipe), /requires psibase optLevel 1/);
});
test("release checks bind the archive bytes and manifest to the profile", async () => {
  assert.match(await check({ optLevel: "1" }, { corruptArchive: true }), /archive differs/);
  assert.match(await check({ optLevel: "1" }, { omitManifest: true }), /must pin/);
});
