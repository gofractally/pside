import "../ui/__APP__";
import wasm from "pside:wasm";
import steps from "./ui.json";
import { equal, find, run, test, turn } from "./test";

test("Table planner", "A partial group needs a table, an empty group does not", () => {
  equal(wasm.tables(0, 8), 0);
  equal(wasm.tables(1, 8), 1);
  equal(wasm.tables(16, 8), 2);
  equal(wasm.tables(17, 8), 3);
  equal(wasm.tables(17, 0), 0);
});

test("Table planner", "Large guest counts round up without overflowing", () => {
  // WebAssembly i32 results enter JavaScript signed. Read the exported u32 bits.
  equal(wasm.tables(0xffff_ffff, 2) >>> 0, 0x8000_0000);
  equal(wasm.tables(0xffff_ffff, 0xffff_ffff), 1);
});

test("Table planner", "The preview displays each chosen table size and the required count", async () => {
  const guests = find<HTMLInputElement>("#guests").valueAsNumber;
  for (const [button, selector, expected] of steps) {
    if (button) {
      find(button).click();
      await turn();
      equal(find(button).getAttribute("aria-pressed"), "true", "seat count selected");
    }
    const selected = find('button[aria-pressed="true"]');
    const seats = Number(selected.id.slice("size-".length));
    equal(find(selector).textContent, expected);
    equal(parseInt(expected, 10), Math.ceil(guests / seats));
  }
});

await run();
