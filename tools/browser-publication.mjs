// Uses a test-only origin with intercepted requests. Each input comes from
// the local build. The browser never speaks to a live chain or a wallet.
import { createRequire } from "node:module";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

const [root, brokerPath, idePath, pluginsDir, fixture] = process.argv.slice(2);
const require = createRequire(import.meta.url);
const esbuild = require("esbuild");
const pw = require(process.env.PLAYWRIGHT_CORE || "playwright-core");
const files = new Map([
  ["broker", brokerPath],
  ["pside", idePath],
]);
for (const app of ["accounts", "ipfs", "appstore"])
  files.set(app, resolve(pluginsDir, app + "_client_plugin.wasm"));
const host = resolve(root, "packages/user/Supervisor/ui/src/host");
const cases = fileURLToPath(new URL("publication-cases.mjs", import.meta.url));
const js = (
  await esbuild.build({
    stdin: {
      contents: `
import {Broker} from "./broker";
import {startPlugin,compilePlugin} from "./wasm-module";
import {packTransaction} from "./transaction";
import {checkHostTransaction,sameActions} from "./consent";
import {publicationCases} from ${JSON.stringify(cases)};
globalThis.verify=async()=>{
 const assert={
 equal:(a,b)=>{if(a!==b)throw Error("expected "+b+" got "+a)},
 deepEqual:(a,b)=>assert.equal(JSON.stringify(a),JSON.stringify(b)),
 fail:(msg)=>{throw Error(msg)}};
 const read=async a=>(await fetch("/"+a+".wasm")).arrayBuffer();
 const core=await WebAssembly.compile(await read("broker"));
 const modules=new Map();
 for(const name of ["pside","accounts","ipfs","appstore"])
    modules.set(name,await compilePlugin(name,await read(name)));
 const releases=await (await fetch("/fixture.json")).json();
 const tests=[];
 const test=(name,fn)=>tests.push({name,fn});
 const checkSignedActions=async c=>{
    const actions=JSON.parse(c.json).actions.map(a=>({...a,sender:"alice",data:Uint8Array.from(a.data)}));
    const packed=packTransaction(actions);
    const fields={user:"alice",page:c.origin,opener:c.app,confirm:c.confirm,fuel:c.fuel||0,joined:c.joined,shell:"home"};
    const stores={enteredAs:async()=>"alice"};
    const checked=await checkHostTransaction(packed,fields,stores);
    if(!checked.ok)throw Error(checked.why);
    assert.equal(checked.checked.branch,"joined");
    assert.equal(sameActions(packed,checked.checked),true);
    const missing=await checkHostTransaction(packed,{...fields,joined:c.joined.slice(1)},stores);
    assert.equal(missing.ok,false);
 };
 publicationCases({test,assert,core,modules,releases,Broker,startPlugin,checkSignedActions});
 const result=[];
 for(const {name,fn} of tests){
   const time=performance.now();
   await fn();
   result.push([name,Math.round(performance.now()-time)]);
 }
 return result;
}`,
      resolveDir: host,
    },
    write: false,
    bundle: true,
    platform: "browser",
    format: "iife",
    target: "es2022",
  })
).outputFiles[0].text;
for (const name of ["chromium", "webkit"]) {
  const browser = await pw[name].launch({ headless: true });
  try {
    const page = await browser.newPage();
    await page.route("**/*", (route) => {
      const k = new URL(route.request().url()).pathname.slice(1);
      if (k === "")
        return route.fulfill({
          contentType: "text/html",
          body: "<!DOCTYPE html><script src='/test.js'></script>",
        });
      if (k === "test.js")
        return route.fulfill({ contentType: "text/javascript", body: js });
      if (k === "fixture.json") return route.fulfill({ path: fixture });
      const path = files.get(k.replace(/\.wasm$/, ""));
      if (!path) return route.abort();
      return route.fulfill({ contentType: "application/wasm", path });
    });
    await page.goto("https://verifier.test");
    console.log(
      name,
      browser.version(),
      JSON.stringify(await page.evaluate(() => globalThis.verify())),
    );
  } finally {
    await browser.close();
  }
}
