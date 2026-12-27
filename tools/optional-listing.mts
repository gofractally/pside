// PSIDE_SDK=/absolute/path/to/newly-built/ide node tools/optional-listing.mts
// Exercise the editor's real loopback server through to its subprocess boundary.
// This fixture never signs anything or connects to a chain.
import assert from "node:assert/strict";
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import process from "node:process";
import { pathToFileURL } from "node:url";
const sdk = process.env.PSIDE_SDK;
if (!sdk) throw Error("Set PSIDE_SDK to the compiled editor with Playwright.");
const load = (p: string) => import(pathToFileURL(resolve(sdk, p)).href);
const { chromium, webkit } = await load("node_modules/playwright-core/index.mjs");
const { serve } = await load("host.mjs");
const dir = mkdtempSync(join(tmpdir(), "listing-"));
const log = join(dir, "actions");
const psibase = join(dir, "psibase");
const cid = "bafybeibkfivcukrkfivcukrkfivcukrkfivcukrkfivcukrkfivcukrkfi";
try {
  writeFileSync(psibase, `#!/usr/bin/env node
const fs = require("node:fs");
const args = process.argv.slice(2);
if (args[0] === "push") {
  const actions = JSON.parse(fs.readFileSync(0, "utf8"));
  fs.appendFileSync(${JSON.stringify(log)},JSON.stringify(actions.map(a=>a.service+"."+a.method))+"\\n");
} else {
  const root = args.at(-1);
  const files = fs.readdirSync(root,{recursive:true}).map(p=>fs.statSync(root+"/"+p)).filter(s=>s.isFile());
  const bytes = files.reduce((n,f)=>n+f.size,0);
  console.log(root+": "+files.length+" files, "+bytes+" bytes, folder id ${cid}");
  console.log("Uploaded. shop"+args.at(-2)+" is now folder ${cid}");
}
`);
  chmodSync(psibase, 0o700);
  const server = await serve({ port:0, allowDeploy:true, psibase, node:"https://local.test", account:"shop" });
  try {
    const origin = "http://127.0.0.1:" + server.address().port;
    const { token } = await (await fetch(origin + "/target.json")).json();
    for (const list of ["false", 0, null, undefined]) {
      const res = await fetch(origin + "/publish", {
        method: "POST",
        headers: { "x-pside-session": token, origin, "content-type": "application/json" },
        body: JSON.stringify({ account:"shop", confirm:"shop", entries:[], list }),
      });
      assert.equal(res.status, 403);
    }
    for (const engine of [chromium, webkit]) {
      const browser = await engine.launch({ headless:true });
      try {
        const page = await browser.newPage();
        page.setDefaultTimeout(20000);
        const errors: string[] = [];
        page.on("pageerror", (e:Error) => errors.push(e.message));
        await page.goto(origin);
        await page.waitForSelector("#state.ok");
        await page.click("#new-project");
        await page.selectOption("#starter-type", "react");
        await page.fill("#app-name","shop");
        await page.click("#create button");
        await page.waitForSelector("#starter", {state:"hidden"});
        await page.waitForSelector("#state.ok");
        for (const list of [true, false]) {
          await page.click("#deploy");
          await page.waitForSelector("#match");
          assert.equal(await page.isChecked("#deploy-list"),false);
          assert.equal(await page.isVisible("#listing-preview"),false);
          if (list) {
            await page.fill("#match","shop");
            await page.check("#deploy-list");
            assert.equal(await page.inputValue("#match"),"");
            assert.equal(await page.isVisible("#listing-preview"),true);
          }
          await page.fill("#match","shop");
          await page.click("#apply");
          await page.waitForFunction(() => /Deployed|failed/.test(document.querySelector("#outcome")?.textContent ?? ""));
          const text = await page.textContent("#outcome");
          assert.match(text, list ? /updated its App Store listing/ : /without changing the App Store/);
          await page.click("#close");
        }
        assert.deepEqual(errors,[]);
        console.log(engine.name(),"listed and direct releases passed");
      } finally {
        await browser.close();
      }
    }
    const actions = readFileSync(log,"utf8").trim().split("\n").map(line => JSON.parse(line) as string[]);
    const direct = ["setcode.setEntry","ipfs.setPathIf","ipfs.deploy","ipfs.followEntry"];
    assert.deepEqual(actions, [0,1].flatMap(() => [[...direct,"appstore.list"],direct]));
  } finally { server.close(); }
} finally { rmSync(dir,{ recursive:true,force:true }); }
