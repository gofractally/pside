// PSIDE_SDK=/path/to/kit node tools/browser-profiles.mts
// Use fresh browser contexts and the SDK's installed Playwright. No account,
// signing bridge or external service is involved. Exercise the public UI.
import assert from "node:assert/strict";
import process from "node:process";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

const sdk = process.env.PSIDE_SDK;
if (!sdk) throw Error("Set PSIDE_SDK to an installed PsiDE kit with Playwright.");
const load = (path: string) => import(pathToFileURL(resolve(sdk, path)).href);
const { chromium, webkit } = await load("node_modules/playwright-core/index.mjs");
const { serve } = await load("host.mjs");
const { unpack } = await load("archive.mjs");
const hashes = new Map<string, string>();

async function checkZip(
  download: { suggestedFilename(): string; createReadStream(): Promise<AsyncIterable<Uint8Array<ArrayBuffer>>> },
  template: string, mode: string,
) {
  const debug = mode === "debug";
  assert.equal(download.suggestedFilename().includes("-debug-"), debug);
  const chunks: Uint8Array<ArrayBuffer>[] = [];
  for await (const chunk of await download.createReadStream()) chunks.push(chunk);
  const zip = new Uint8Array(await new Blob(chunks).arrayBuffer());
  const files: Map<string, Uint8Array<ArrayBuffer>> = await unpack(zip);
  const recipe = JSON.parse(new TextDecoder().decode(files.get("build-profile.json")));
  assert.deepEqual(recipe, { format: 1, name: mode, optLevel: "0" });
  const wasm = files.get("site/tables.wasm");
  if (!wasm) throw Error("Missing the template module.");
  const module = await WebAssembly.compile(wasm);
  assert.equal(WebAssembly.Module.customSections(module, ".debug_line").length > 0, debug);
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", zip));
  const hash = Array.from(digest, b => b.toString(16).padStart(2, "0")).join("");
  const key = template + "/" + mode;
  if (hashes.has(key)) assert.equal(hash, hashes.get(key), "ZIP changed between builds or browsers");
  hashes.set(key, hash);
  return hash;
}

const host = await serve({ port: 0 });
try {
  for (const engine of [chromium, webkit]) {
    const browser = await engine.launch({ headless: true });
    try {
      for (const template of ["rust", "cpp"]) {
        const page = await browser.newPage({ viewport: { width: 1160, height: 820 } });
        page.setDefaultTimeout(120_000);
        const errors: string[] = [];
        page.on("pageerror", (error: Error) => errors.push(error.message));
        await page.goto("http://127.0.0.1:" + host.address().port);
        await page.waitForSelector("#state.ok");
        const name = template === "rust" ? "rtable" : "ctable";
        const path = "services/" + name + (template === "rust" ? ".rs" : ".cpp");
        const line = template === "rust" ? 14 : 6;
        await page.click("#new-project");
        await page.selectOption("#starter-type", template);
        await page.fill("#app-name", name);
        await page.click("#create button");
        await page.waitForSelector("#starter", { state: "hidden" });
        await page.waitForSelector("#state.ok,#state.error");
        assert.equal(await page.textContent("#state"), "Passed", await page.textContent("#log"));

        // Same optimization in both profiles. A cache keyed only by the
        // optimization level would leak Debug sections into Release here.
        await page.selectOption("#build-profile", "edit");
        await page.selectOption("#profile-default", "debug");
        await page.selectOption("#debug-opt", "0");
        await page.selectOption("#release-opt", "0");
        await page.click("#save-profiles");
        await page.waitForSelector("#editor-settings", { state: "hidden" });
        assert.equal(await page.inputValue("#build-profile"), "debug");
        for (const [mode, cache] of [["debug", "Miss"], ["release", "Miss"], ["debug", "Hit"]]) {
          if (mode !== await page.inputValue("#build-profile"))
            await page.selectOption("#build-profile", mode);
          assert.ok(await page.locator("#export").isDisabled());
          await page.click("#build");
          await page.waitForSelector("#state.ok,#state.error");
          const log = await page.textContent("#log");
          assert.equal(await page.textContent("#state"), "Passed", log);
          assert.equal(log.includes("Cache  " + cache + " " + path), true, log);
          assert.equal(await page.locator("#deploy").isDisabled(), mode === "debug");
          const [download] = await Promise.all([page.waitForEvent("download"), page.click("#export")]);
          const hash = await checkZip(download, template, mode);
          await page.click("#verify");
          await page.click("#verify-run");
          await page.waitForSelector("#verify-status.verified,#verify-status.mismatch,#verify-status.unavailable,#verify-status.partial");
          assert.equal(await page.textContent("#verify-status"), "Verified", await page.textContent("#check-result"));
          await page.click("#verify-close");
          console.log(engine.name(), template, mode, cache, "verified", hash);
        }

        await page.click("#debug-open");
        assert.equal(await page.inputValue("#debug-source"), path);
        await page.fill("#debug-method", "tables");
        await page.fill("#debug-args", "[13,6]");
        await page.fill("#debug-line", String(line));
        await page.click("#debug-jump button[value=toggle]");
        await page.keyboard.press("F5");
        await page.waitForSelector('#debug-feedback:is([data-state="paused"],[data-state="error"],[data-state="finished"])');
        assert.equal(await page.getAttribute("#debug-feedback", "data-state"), "paused", await page.textContent("#debug-note"));
        assert.ok((await page.textContent("#debug-frames")).includes(path + ":" + line));
        assert.match(await page.textContent("#cursor"), new RegExp("Ln " + line + "\\s+Col"));
        await page.keyboard.press("F5");
        await page.waitForSelector('#debug-feedback:is([data-state="finished"],[data-state="error"])');
        assert.equal(await page.textContent("#debug-result"), "3");
        assert.deepEqual(errors, []);
        console.log(engine.name(), "paused at", path + ":" + line, "then returned 3");
        await page.close();
      }
    } finally {
      await browser.close();
    }
  }
} finally {
  host.close();
}
