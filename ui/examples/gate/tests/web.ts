import "../src/main";
import wasm from "pside:wasm";
import { equal, find, run, test, turn } from "./test";

const fresh = (now: number, issued: number) => Boolean(wasm.fresh(now, issued));

test("Rust timing rule", "Allows five seconds of clock skew and rejects six", () => {
  equal(fresh(994, 1000), false);
  equal(fresh(995, 1000), true);
  equal(fresh(1000, 1000), true);
});
test("Rust timing rule", "Expires at exactly sixty seconds", () => {
  equal(fresh(1059, 1000), true);
  equal(fresh(1060, 1000), false);
  equal(fresh(1061, 1000), false);
});
test("Rust timing rule", "Handles both ends of the unsigned 32-bit clock", () => {
  const end = 0xffff_ffff;
  equal(fresh(0, 0), true);
  equal(fresh(0, 5), true);
  equal(fresh(0, 6), false);
  equal(fresh(end, end), true);
  equal(fresh(end, end - 59), true);
  equal(fresh(end, end - 60), false);
  equal(fresh(0, end), false);
});

const slider = () => find<HTMLInputElement>('input[type="range"][aria-label="Age"]');
function check(age: number, valid: boolean) {
  equal(slider().valueAsNumber, age, "slider");
  equal(find("strong").textContent, String(age), "seconds shown");
  equal(find("h1").textContent, valid ? "In time" : "Outside window", "gate");
}

test("Gate controls", "Shows 59 seconds on opening", () => {
  equal(slider().min, "-10");
  equal(slider().max, "70");
  check(59, true);
});
test("Gate controls", "Preset buttons update the age and gate verdict", async () => {
  for (const [index, age] of [[1, -6], [3, 60], [2, 59]]) {
    find("footer button:nth-child(" + index + ")").click();
    await turn();
    check(age, age === 59);
  }
});
test("Gate controls", "Dragging across either boundary uses the Rust result", async () => {
  const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
  for (const age of [-10, -6, -5, 0, 59, 60, 70, 59]) {
    setValue.call(slider(), String(age));
    slider().dispatchEvent(new Event("input", { bubbles: true }));
    await turn();
    check(age, fresh(1000 + age, 1000));
  }
});

await run();
