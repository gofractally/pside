import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = path => readFileSync(new URL("../" + path, import.meta.url), "utf8");

const entry = "ui/__APP__.tsx";
const description = read("app.toml");

test("the HTML loads the configured entry", () => {
  assert.ok(description.includes('entry = "' + entry + '"'));
  assert.ok(read(entry).trim());
  assert.ok(read("ui/index.html").includes('src="/' + entry + '"'));
});

test("the application declares its target and its store listing", () => {
  assert.ok(description.includes('account = "__ACCOUNT__"'));
  assert.ok(JSON.parse(read("appstore/profile.json")).name);
});

test("the browser module has a source and permission to run", () => {
  const source = read("services/__MODULE__.cpp");
  assert.ok(source.includes('extern "C"'));
  assert.ok(read(entry).includes('"pside:wasm"'));
  assert.ok(description.includes("'wasm-unsafe-eval'"));
  assert.ok(!description.includes("[service]"));
});
