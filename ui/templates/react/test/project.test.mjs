import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = path => readFileSync(new URL("../" + path, import.meta.url), "utf8");

const entry = "src/main.tsx";
const description = read("app.toml");

test("the HTML loads the configured entry", () => {
  assert.ok(description.includes('entry = "' + entry + '"'));
  assert.ok(read(entry).trim());
  assert.ok(read("index.html").includes('src="/' + entry + '"'));
});

test("the application declares its target and its store listing", () => {
  assert.ok(description.includes('account = "__ACCOUNT__"'));
  assert.ok(JSON.parse(read("profile.json")).name);
});
