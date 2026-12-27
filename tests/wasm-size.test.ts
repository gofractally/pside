import { assert, suite } from "./spec.mjs";
import { wasmSizeCheck } from "../ui/wasm-size.mts";

const test = suite("Wasm release budgets");
const client = "client/client-plugin.wasm";
const service = "server/demo+1.wasm";
const bytes = new Uint8Array(512);
const files = new Map([
  [service, bytes.subarray(75, 175)],
  [client, bytes.subarray(0, 20)],
  ["source/test.wasm", bytes],
  ["site/tool.wasm.br", bytes],
  ["site/app.js", bytes],
]);
const budget = (text: string) =>
  wasmSizeCheck(new Map([["wasm-size.json", new TextEncoder().encode(text)]]));
const check = (value: unknown) => budget(JSON.stringify(value))(files, () => {});

test("reports sorted raw views once without a budget or a copied snapshot", () => {
  const lines: string[] = [];
  wasmSizeCheck(new Map())(files, line => lines.push(line));
  assert.deepEqual(lines, [
    "Wasm  " + client + " · 20 bytes",
    "Wasm  " + service + " · 100 bytes",
    "Wasm  Total · 120 bytes",
  ]);
  assert.equal(files.get(client)?.buffer, bytes.buffer);
});
test("accepts exact limits and identifies per-file and total overruns", () => {
  check({ total: 120, artifacts: { [client]: 20 } });
  assert.throws(() => check({ total: 119 }), /Total · 120 bytes · limit 119 · 1 byte over/);
  assert.throws(() => check({ total: 120, artifacts: { [service]: 90 } }),
    /server\/demo\+1\.wasm · 100 bytes · limit 90 · 10 bytes over/);
});
test("fails for removed targets and counts new modules toward the total", () => {
  assert.throws(() => check({ artifacts: { "cli/cli.wasm": 10 } }),
    /Missing release artifact cli\/cli.wasm/);
  const build = budget('{"total":120}');
  build(files, () => {});
  assert.throws(() => build(new Map([...files, ["server/more.wasm", bytes]]), () => {}),
    /Total · 632 bytes/);
});
test("rejects ambiguous, misspelled and invalid budgets before compiling", () => {
  for (const text of [
    "{}", "[]", "{", '{"total":-1}', '{"total":"2"}', '{"total":1.4}', '{"total":1e99}',
    '{"max":10}', '{"artifacts":{}}', '{"artifacts":{"../bad.wasm":1}}',
    '{"artifacts":{"source/a.wasm":1}}', '{"artifacts":{"site/a.js":1}}',
    '{"total":1,"total":2}', '{"artifacts":{"a.wasm":1,"\\u0061.wasm":2}}',
  ]) assert.throws(() => budget(text), /wasm-size\.json/);
});
