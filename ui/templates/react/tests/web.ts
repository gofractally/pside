import "../src/main";
import steps from "../test/ui.json";
import { equal, find, run, test, turn } from "./test";

function check(done: number) {
  const meter = find<HTMLProgressElement>("progress");
  equal(meter.max, 3, "number of tasks");
  equal(meter.value, done, "tasks completed");
  equal(document.querySelectorAll("input:checked").length, done, "checked inputs");
  equal(find("#progress").textContent, done + " / 3");
  equal(find("h1").textContent, done === 3 ? "Ready to build." : "Your first app");
}

test("Checklist", "Completing and clearing tasks updates the heading and progress meter", async () => {
  const boxes = Array.from(document.querySelectorAll<HTMLInputElement>('input[type="checkbox"]'));
  equal(boxes.length, 3);
  check(1);
  for (const i of [1, 2, 1, 2]) {
    boxes[i].click();
    await turn();
    check(boxes.filter(box => box.checked).length);
  }
});

test("Checklist", "The recorded preview steps reset the checklist twice", async () => {
  for (const [button, selector, expected] of steps) {
    if (button) {
      find(button).click();
      await turn();
    }
    equal(find(selector).textContent, expected);
  }
  check(0);
});

await run();
