import { assert, suite } from "./spec.mjs";
import { probe } from "./fixture-probe.ts";
import text from "./fixture-probe.ts?raw";
import bytes from "./fixture-probe.ts?bytes";

const test = suite("Test fixtures");
// Whichever file the folder picker returns first, the other must read the
// original module specifiers, even after the compiler assigned fixture URLs.
test("text and byte imports always see the checked-in source", () => {
  for (const [pair, name] of [[probe, "fixture-probe"], [{ text, bytes }, "fixture-imports.test"]] as const) {
    assert.equal(new TextDecoder().decode(pair.bytes), pair.text);
    for (const suffix of ["raw", "bytes"]) {
      assert.ok(pair.text.includes(`from "./${name}.ts?${suffix}"`));
    }
  }
});
