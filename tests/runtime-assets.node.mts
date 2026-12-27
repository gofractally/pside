// PSIDE_SDK=/path/to/installed/kit node --test tests/runtime-assets.node.mts
// Compile with the installed engine, keeping fixture archives out of the kit.
import assert from "node:assert/strict";
import test from "node:test";
import process from "node:process";
import { readFileSync, copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

test("test discovery and execution see the same digest-checked runtime Wasm", async () => {
  const sdk = process.env.PSIDE_SDK;
  if (!sdk) throw Error("Set PSIDE_SDK to the installed PsiDE kit.");
  const dir = mkdtempSync(join(tmpdir(), "pside-runtime-"));
  const location = (name: string) => pathToFileURL(resolve(sdk, name)).href;
  try {
    const assets = join(dir, "sdk/extensions/assets");
    mkdirSync(assets, { recursive: true });
    mkdirSync(join(dir, "network"), { recursive: true });
    for (const name of ["test-compiler.mjs", "files.mjs", "project.mjs",
      "network/project.mjs", "network/extension-inputs.mjs"])
      copyFileSync(new URL("../ui/" + name, import.meta.url), join(dir, name));
    for (const name of ["engine.mjs", "network/interface-compat.mjs", "network/interface-project.mjs"])
      writeFileSync(join(dir, name), "export * from " + JSON.stringify(location(name)) + ";");
    const { compileTests } = await import(pathToFileURL(join(dir, "test-compiler.mjs")).href);
    const { sha256 } = await import(location("interface-compat.mjs"));
    const wasm = Uint8Array.of(0, 97, 115, 109, 1, 0, 0, 0);
    const digest = await sha256(wasm);
    writeFileSync(join(assets, digest), wasm);
    const target = "site/runtime.wasm";
    const encode = (value: string) => new TextEncoder().encode(value);
    const project = new Map([
      ["pside.json", encode(JSON.stringify({ network: { assets: { [target]: digest } } }))],
      ["tests/pside.json", encode('{"entry":"tests/web.ts"}')],
      ["tests/web.ts", encode(`
        import bytes from "../site/runtime.wasm?bytes";
        import present from "../site/runtime.wasm?exists";
        console.log(present, bytes);
      `)],
    ]);
    for (const discover of [true, false]) {
      const { code } = await compileTests(project, { discover });
      const text = new TextDecoder().decode(code);
      assert.ok(text.includes(btoa(String.fromCharCode(...wasm))));
      assert.match(text, /\btrue\b/);
      assert.equal(project.has(target), false);
    }
    async function fails(expected: RegExp) {
      let error = "";
      try { await compileTests(project); } catch (e) { error = String(e); }
      assert.match(error, expected);
    }
    project.set(target, wasm);
    await fails(/duplicate runtime library/);
    project.delete(target);
    writeFileSync(join(assets, digest), new Uint8Array(wasm.length));
    await fails(/Changed SDK assets input/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("the bundled Tickets scenario reproduces the installed native reference", async () => {
  const sdk = process.env.PSIDE_SDK;
  if (!sdk) throw Error("Set PSIDE_SDK to the installed PsiDE kit.");
  const script = readFileSync(new URL("../ui/examples/tickets/tests/chain.json", import.meta.url), "utf8");
  const { execute } = await import(pathToFileURL(resolve(sdk, "sdk/test-chain.mjs")).href);
  const result = await execute(script);
  assert.equal(result.ok, true, result.error);
  assert.equal(result.nativeParity, true);
  assert.equal(result.results.length, JSON.parse(script).steps.length);
});
