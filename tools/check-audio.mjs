// Exercise the real browser frame bootstrap, independent of any app or chain.
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
if (!process.argv[2]) throw Error("Supply the assembled PsiDE SDK directory.");
const root = resolve(process.argv[2]);
const load = file => import(pathToFileURL(resolve(root, file)));
const { serve } = await load("host.mjs");
const { withBrowser, isolatedPage } = await load("test-browser.mjs");
const { readScenario } = await load("user-scenario.mjs");
const require = createRequire(resolve(root, "package.json"));
const host = { serve, env: process.env, drivers: () => require(process.env.PLAYWRIGHT_CORE || "playwright-core") };
const users = ["alice", "bob", "carol"];
const scenario = audio => readScenario(JSON.stringify({
  app: "sample", users, steps: [{ as: "alice", frame: "begin" }],
  frame: { entry: "tests/sample.ts", schema: "site/message-schema", audio,
    contacts: { alice: ["bob"], bob: ["alice"], carol: [] } },
}));
for (const invalid of [null, true, [], ["alice", "alice"], ["unknown"]])
  assert.throws(() => scenario(invalid), /Audio needs/);
assert.equal(scenario(undefined).frame.audio, undefined);
assert.deepEqual(scenario(["bob"]).frame.audio, ["bob"]);
for (const engine of ["chromium", "webkit"]) {
  await withBrowser(host, engine, (browser, origin) => isolatedPage(browser, origin, false, async page => {
    const results = await page.evaluate(async users => {
      const { mountUser } = await import("./user-frame.mjs");
      const disposers = [];
      const intro = { bind: () => ({ from() {}, close() {} }) };
      // No capture, output device, account, service or user plugin.
      function sample() {
        return {
          async begin() {
            const context = new AudioContext();
            try {
              await context.resume();
              return context.state;
            } finally {
              await context.close();
            }
          }
        };
      }
      const src = "data:text/javascript;base64," + btoa("globalThis.__psideFrame=" + sample);
      try {
        const states = await Promise.all(users.map((name, i) => new Promise((resolve, reject) => {
          const { port1, port2 } = new MessageChannel();
          const timeout = setTimeout(() => reject(Error(name + " never started")), 20000);
          disposers.push(mountUser(name, port1, intro, src, i < 2), () => {
            clearTimeout(timeout);
            port2.close();
          });
          port2.onmessage = ({ data }) => {
            if (data.op === "ready") {
              if (i === 2) return resolve("no audio requested");
              port2.postMessage({ op: "step", frame: "begin", id: 1 });
            } else if (data.error) reject(Error(data.error));
            else if (data.op === "result") resolve(data.value);
          };
          port2.postMessage({ op: "start", user: name });
        })));
        for (const f of document.querySelectorAll("iframe")) {
          if (f.getAttribute("sandbox") !== "allow-scripts" ||
              !f.allow.includes("microphone 'none'") || !f.allow.includes("camera 'none'"))
            throw Error("Test frame permissions widened");
        }
        return states;
      } finally {
        for (const dispose of disposers) dispose();
      }
    }, users);
    assert.deepEqual(results, ["running", "running", "no audio requested"]);
    assert.equal(await page.evaluate(() => document.querySelectorAll("iframe").length), 0);
    console.log(engine, browser.version(), results.join(", "), "· frames removed");
  }));
}
