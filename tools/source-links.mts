// PSIDE_SDK=/absolute/path/to/newly-built/ide node tools/source-links.mts
// Serve a real three-file UnixFS directory. Only the HTTP peer is simulated.
// The editor verifies every byte and opens the project in a fresh browser profile.
import assert from "node:assert/strict";
import process from "node:process";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

const sdk = process.env.PSIDE_SDK;
if (!sdk) throw Error("Set PSIDE_SDK to the compiled editor with Playwright.");
const load = (path: string) => import(pathToFileURL(resolve(sdk, path)).href);
const { chromium, webkit } = await load("node_modules/playwright-core/index.mjs");
const { serve } = await load("host.mjs");
const files = [
  ["main.ts", "bafkreifbvmuny2l6ycjfvjhfnjbus7a55kuhulkkrr73ect3aydc4x5izq", 'throw Error("source must stay inert");'],
  ["psibase.json", "bafkreigroyuibh2w7xeryczqbj4wtyc24mgcseqsscrymhamg5sq7piucy", '{"account":"book"}'],
  ["pside.json", "bafkreidxsacz5poknnxn3it2wcyl2qrmvqj5z4qsajj7qv4vybjmdkehyy", '{"entry":"main.ts","components":[{"account":"book"}]}'],
];
const cid = "bafybeibfz23hwy6dxx5s6ybynoyclj6m6oel4o2ffewurbaadt56qud6pu";
const digest = "2768a4e82ef7dbe7b15b5c61429f820042225fe34a0aa78ae09514522c018628";
const link = "#fork=" + cid + "&digest=" + digest;
const entries = files.map(([name, handle, data]) => ({name, handle, size:data.length, kind:"file", encoding:""}));
const folder = JSON.stringify({id:cid, count:entries.length, hasNextPage:false, entries});
const server = await serve({port:0, allowDeploy:true, node:"https://local.test", account:"sample"});
try {
  const origin = "http://127.0.0.1:" + server.address().port;
  for (const engine of [chromium, webkit]) {
    const browser = await engine.launch({headless:true});
    try {
      const page = await browser.newPage();
      page.setDefaultTimeout(12000);
      const errors: string[] = [];
      let reads = 0, corrupt = false;
      page.on("pageerror", (e:Error) => errors.push(e.message));
      await page.route("**/*", async (route: {request(): {url():string; method():string}; continue():Promise<unknown>;
        fulfill(response: {status:number; headers:Record<string,string>; body:string}):Promise<unknown>; abort():Promise<unknown>}) => {
        const request = route.request();
        const url = new URL(request.url());
        if (url.origin === origin && url.pathname !== "/publish") return route.continue();
        const id = url.pathname.substring(6);
        const item = files.find(row => row[1] === id);
        if (url.origin !== "https://ipfs.local.test" || !url.pathname.startsWith("/ipfs/") ||
            request.method() !== "GET" || !(item || id === cid)) {
          errors.push("Unexpected request " + url.href);
          return route.abort();
        }
        ++reads;
        const data = id === cid ? folder : item![2];
        return route.fulfill({status:200, headers:{"access-control-allow-origin":origin},
          body:corrupt && item?.[0] === "main.ts" ? data.replace("must","that") : data});
      });
      await page.goto(origin + "/" + link);
      await page.waitForSelector("#dev-import[open]");
      assert.equal(reads,4);
      assert.match(await page.textContent("#fork-source"),/@book · 3 files/);
      assert.ok((await page.textContent("#fork-source")).includes(digest));
      assert.equal(await page.inputValue("#fork-account"),"");
      const count = () => page.locator("#project option").count();
      const before = await count();
      assert.equal(await page.textContent("#state"),"Ready");
      await page.click("#fork-review summary");
      await page.selectOption("#fork-path","main.ts");
      assert.equal(await page.textContent("#fork-preview"),files[0][2]);
      await page.click("#fork-cancel");
      assert.equal(await count(),before);

      const paste = async (value:string) => {
        await page.fill("#dev-account",value);
        await page.click("#dev-read");
      };
      for (const bad of ["https://home.other.test/@pside/" + link, "https://home.local.test/@other/" + link,
                         link + "&extra=1", link.replace(digest,digest.toUpperCase())]) {
        await paste(bad);
        await page.waitForFunction(() => /source link/.test(document.querySelector("#dev-status")?.textContent ?? ""));
        assert.equal(reads,4);
      }
      await paste(link.replace(digest,"0".repeat(64)));
      await page.waitForFunction(() => /fingerprint mismatch/.test(document.querySelector("#dev-status")?.textContent ?? ""));
      corrupt = true;
      await paste("https://pside.local.test/" + link);
      await page.waitForFunction(() => /File CID mismatch/.test(document.querySelector("#dev-status")?.textContent ?? ""));
      corrupt = false;
      assert.equal(await count(),before);
      await paste("https://home.local.test/@pside/" + link);
      await page.waitForSelector("#dev-import[open]");
      await page.fill("#fork-account","book");
      await page.click("#fork-create");
      await page.waitForFunction(() => /different account/.test(document.querySelector("#fork-error")?.textContent ?? ""));
      assert.equal(await count(),before);
      await page.fill("#fork-account","mybook");
      await page.click("#fork-create");
      await page.waitForSelector("#developer",{state:"hidden"});
      assert.equal(await count(),before+1);
      assert.equal(await page.textContent("#project option:checked"),"mybook");
      assert.equal(await page.textContent("#state"),"Ready");
      assert.equal(new URL(page.url()).hash,"");
      await page.goto(origin + "/" + link);
      await page.waitForSelector("#dev-import[open]");
      assert.equal(await count(),before+1);
      assert.deepEqual(errors,[]);
      console.log(engine.name(), "direct link, Files verification, cancel, paste, explicit local fork and reopen passed");
    } finally { await browser.close(); }
  }
} finally { server.close(); }
