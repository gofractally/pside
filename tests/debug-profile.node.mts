// PSIDE_SDK=/path/to/kit node --test tests/debug-profile.node.mts
// The two crates deliberately have identically named src/lib.rs files.
import assert from "node:assert/strict";
import test from "node:test";
import process from "node:process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

const caller = "rust/speaker/src/lib.rs";
const helper = "rust/checker/src/lib.rs";
const bytes = (s: string) => new TextEncoder().encode(s);
const encode = (v: unknown) => bytes(JSON.stringify(v));
const project = (format: string) => new Map([
  ["pside.json", encode({
    format, name: "speaker",
    ...(format === "network-v1" ? { network: { name: "Speaker" } } : {}),
    units: [
      { name: "checker", root: "rust/checker", dependencies: [], role: "library" },
      { name: "speaker", root: "rust/speaker", dependencies: ["checker"],
        role: "worker", output: "site/speaker.wasm" },
    ],
  })],
  ["psibase.json", encode({ account: "speaker", site: { "content-policy": "default-src 'none'" } })],
  ["site/index.html", bytes("<!DOCTYPE html><title>Debug test</title>")],
  ["site/_csp", bytes("default-src 'none'")],
  [caller, bytes(`#[no_mangle]
pub extern "C" fn speak(input: u32) -> u32 {
    checker::check(input)
}
`)],
  [helper, bytes(`#[inline(never)]
pub fn check(input: u32) -> u32 {
    if input == 13 {
        core::arch::wasm32::unreachable()
    }
    input
}
`)],
]);

for (const format of ["units-v1", "network-v1"]) {
  test(format + " reports a real source line for a breakpoint and a Wasm trap", async () => {
    const sdk = process.env.PSIDE_SDK;
    if (!sdk) throw Error("Set PSIDE_SDK to the installed PsiDE kit.");
    const installed = (name: string) => pathToFileURL(resolve(sdk, name)).href;
    const { debugSession } = await import(installed("debug-session.mjs"));
    const { compileDebug } = await import(installed("debug-compile.mjs"));
    const { sourceLocation } = await import(installed("debug-probes.mjs"));
    const { localInput } = await import(installed("project.mjs"));
    const { lockPath } = await import(installed("pinned.mjs"));
    const files = project(format);
    files.set("pside.lock", await localInput(lockPath(files)));
    const prior = process.env.PSIDE_CACHE_DIR;
    const cache = mkdtempSync(join(tmpdir(), "pside-dwarf-"));
    process.env.PSIDE_CACHE_DIR = cache;
    try {
      const { wasm } = await compileDebug(files, { target: caller });
      const log: string[] = [];
      const session = await debugSession(
        files, { path: caller, method: "speak", args: [13] },
        (line: string) => log.push(line),
      );
      assert.match(log.join("\n"), /Cache +Hit speaker/);
      const state = await session.run({ action: "launch", breakpoints: [{ path: helper, line: 4 }] });
      assert.equal(state.reason, "breakpoint");
      assert.equal(state.frames[0].path, helper);
      assert.equal(state.frames[0].line, 4);
      assert.equal(state.frames[1].path, caller);
      let error = "";
      try { await session.run({ action: "continue" }); } catch (e) { error = String(e); }
      assert.match(error, /rust\/checker\/src\/lib\.rs:4/);

      // VM addresses refer to the original module, before inserting probes.
      const guest = await WebAssembly.instantiate(await WebAssembly.compile(wasm));
      const invoke = guest.exports.speak as (x: number) => number;
      assert.equal(invoke(7), 7);
      let stack = "";
      try { invoke(13); } catch (e) { stack = (e as Error).stack ?? ""; }
      const snapshot = new Map([...files].map(([k, v]) => ["source/" + k, v]));
      const mapped = [];
      for (const match of stack.matchAll(/wasm-function\[\d+\]:0x([0-9a-f]+)/g)) {
        const address = parseInt(match[1], 16);
        try {
          const { path, line } = await sourceLocation(wasm, snapshot, address);
          mapped.push([path, line]);
        } catch (e) {
          // A trap may first report the standard library's unreachable intrinsic.
          assert.match(String(e), /No project statement/);
        }
      }
      assert.deepEqual(mapped, [[helper, 4], [caller, 3]]);
    } finally {
      if (prior === undefined) delete process.env.PSIDE_CACHE_DIR;
      else process.env.PSIDE_CACHE_DIR = prior;
      rmSync(cache, { recursive: true, force: true });
    }
  });
}
