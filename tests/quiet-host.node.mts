import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { dirname, resolve } from "node:path";
import process from "node:process";
import test from "node:test";

const cwd = dirname(resolve(process.env.PSIDE_CLI || "site/pside.mjs"));
function launch(quiet: boolean) {
  const script = `
    import { serve } from "./host.mjs";
    const server = await serve({port: 0, quiet: ${quiet}});
    server.close();
  `;
  const run = spawnSync(process.execPath, ["--input-type=module", "-e", script], {
    cwd, encoding: "utf8", timeout: 10000, env: process.env,
  });
  assert.ifError(run.error);
  assert.equal(run.status, 0, run.stderr);
  return run.stdout;
}

test("the test host leaves stdout available for a single JSON report", () => {
  assert.equal(launch(true), "");
  assert.match(launch(false), /PsiDE  http:\/\/127\.0\.0\.1:\d+\//);
});
