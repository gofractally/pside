import { setBuildThreads } from "./build-jobs.mjs";

onmessage = async ({ data }) => {
  if (data?.reply != null) return;
  try {
    setBuildThreads(data.buildThreads ?? "auto");
    // engine.mjs awaits its SDK dependency index during evaluation. Install
    // onmessage first so an early message cannot be lost to top-level await.
    const { compileTests } = await import("./test-compiler.mjs");
    const result = await compileTests(data.files, data.compileTests, (line) => postMessage({ line }));
    postMessage({ result });
  } catch (error) {
    postMessage({ error: String(error?.message || error) });
  }
};
