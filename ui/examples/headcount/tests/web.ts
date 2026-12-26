import "../src/main";
import { equal, find, run, test, turn } from "./test";

const leave = () => find<HTMLButtonElement>("footer button:first-child");
const admit = () => find<HTMLButtonElement>("footer button:last-child");

function check(total: number) {
  const meter = find<HTMLProgressElement>("progress");
  equal(meter.max, 64, "capacity");
  equal(meter.value, total, "progress");
  equal(find("section strong").textContent, String(total), "occupancy");
  equal(find("section div").textContent, total === 64 ? "At capacity" : (64 - total) + " places left");
  equal(leave().disabled, total === 0, "leave button");
  equal(admit().disabled, total === 64, "admit button");
}

async function click(button: HTMLButtonElement, times = 1) {
  for (let i = 0; i < times; i++) {
    button.click();
    await turn();
  }
}

test("Headcount", "Opens the late show at 28 of 64", () => {
  equal(find("h1").textContent, "Late show");
  equal(leave().textContent, "− Leave");
  equal(admit().textContent, "+ Admit");
  check(28);
});

test("Headcount", "Admitting and leaving update the count and remaining places", async () => {
  await click(admit());
  check(29);
  await click(leave());
  check(28);
});

test("Headcount", "A full room refuses entry until a guest leaves", async () => {
  await click(admit(), 36);
  check(64);
  await click(admit());
  check(64);
  await click(leave());
  check(63);
  await click(leave(), 35);
  check(28);
});

test("Headcount", "An empty room stays at zero and can reopen", async () => {
  await click(leave(), 28);
  check(0);
  await click(leave());
  check(0);
  await click(admit());
  check(1);
  await click(admit(), 27);
  check(28);
});

await run();
