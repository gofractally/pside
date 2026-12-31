// A project's Rust tests, on the tester its tester.lock names. Of the project
// only its test libraries run here, as WebAssembly holding the tester's
// imports and nothing else: no page, no network and no storage.
import { testerGlue } from "./test-chain.mjs";

// One library runs a crate's tests, so the chain they start from is booted
// once. A failed test leaves its library where it stopped, and the next test
// opens another. The libraries share one code store. Each test's result is
// told as it ends, so a test that never ends costs only what follows it.
onmessage = async ({ data: { tester, env, files, crates } }) => {
  try {
    const { openLibrary } = await import("data:text/javascript;charset=utf-8," + encodeURIComponent(testerGlue));
    tester = await WebAssembly.compile(tester);
    let store = [];
    const ran = [];
    for (const { module, tests } of crates) {
      const code = await WebAssembly.compile(module);
      const results = [];
      let library, said;
      for (const name of tests) {
        const result = {}, begin = performance.now();
        try {
          said = "";
          library ??= openLibrary({
            tester, module: code, env, files: [...files, ...store],
            stdout() {}, stderr(text) { said += text; },
          });
          const running = library;
          library = undefined;
          const status = running.run(name);
          store = running.files(env.CARGO_PSIBASE_CODE_STORE);
          if (status) throw Error(said.trim() || "The test ended with status " + status);
          library = running;
        } catch (e) {
          result.error = String(e?.message || e).slice(-1600);
        }
        result.ms = performance.now() - begin;
        results.push(result);
        postMessage({ done: [ran.length, results.length - 1], result });
      }
      ran.push(results);
    }
    postMessage({ ran, store });
  } catch (e) {
    postMessage({ error: String(e?.message || e).slice(0, 1600) });
  }
};
