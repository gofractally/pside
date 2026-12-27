// Node with TypeScript stripping. No live chain, keys, or installed browser.
// Run the real Wasm broker and all four Wasm plugins. Host services supply
// the staged folder fixture, conditional local storage and a simulated receipt.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { test } from "node:test";

const [root, brokerPath, idePath, pluginsDir, fixture] = process.argv.slice(2);
const host = (file) =>
  import(
    pathToFileURL(resolve(root, "packages/user/Supervisor/ui/src/host", file))
  );
const { Broker } = await host("broker.ts");
const { startPlugin, compilePlugin } = await host("wasm-module.ts");
const core = await WebAssembly.compile(await readFile(brokerPath));
const modules = new Map();
for (const name of ["pside", "accounts", "ipfs", "appstore"]) {
  const path =
    name === "pside"
      ? idePath
      : resolve(pluginsDir, name + "_client_plugin.wasm");
  modules.set(name, await compilePlugin(name, await readFile(path)));
}
const releases = JSON.parse(await readFile(fixture, "utf8"));
import { publicationCases } from "./publication-cases.mjs";
publicationCases({
  test,
  assert,
  core,
  modules,
  releases,
  Broker,
  startPlugin,
  checkSignedActions: () => {}, // Browser runner also exercises the host's signing policy.
});
