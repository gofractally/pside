import "../src/main";
import { attempt } from "../src/rules.mjs";
import steps from "../test/ui.json";
import { equal, find, run, test, turn } from "./test";

for (const [first, other] of [["Alice", "Bob"], ["Bob", "Alice"]]) {
  test("Seat rules", first + " reserves and only " + first + " can release", () => {
    const { owner, notice } = attempt(null, first, "reserve");
    equal(owner, first);
    equal(notice, first + " reserved the seat.");
    for (const guest of [first, other]) {
      const duplicate = attempt(owner, guest, "reserve");
      equal(duplicate.owner, first);
      equal(duplicate.notice, "Already reserved");
    }
    const refused = attempt(owner, other, "cancel");
    equal(refused.owner, first);
    equal(refused.notice, "Only the holder can cancel");
    const release = attempt(owner, first, "cancel");
    equal(release.owner, null);
    equal(release.notice, first + " released the seat.");
    equal(attempt(release.owner, other, "reserve").owner, other);
    equal(attempt(null, first, "cancel").owner, null);
  });
}

test("Seat rules", "Rejects an unknown action", () => {
  let error;
  try { attempt(null, "Alice", "transfer"); }
  catch (e) { error = String(e); }
  equal(error, "Error: Unknown action");
});

test("Workshop", "Starts available with both guests and an announced status", () => {
  // A hidden runner frame can omit the line break from innerText.
  const heading = find("h1");
  equal(heading.childNodes.length, 3);
  equal(heading.firstChild?.textContent, "Linocut");
  equal(heading.childNodes[1].nodeName, "BR");
  equal(heading.lastChild?.textContent, "workshop");
  equal(find("article").getAttribute("aria-label"), "Linocut workshop");
  equal(find("small").textContent, "Print studio");
  equal(find("#owner").textContent, "Available");
  equal(find("#owner").getAttribute("aria-labelledby"), "seat-label");
  equal(find("#seat-label").textContent, "Seat 01");
  equal(find("#notice").getAttribute("role"), "status");
  equal(find("#notice").textContent, "Choose a guest to reserve the seat.");
  for (const guest of ["Alice", "Bob"]) {
    const section = find('section[aria-label="' + guest + '"]');
    equal(section.querySelectorAll("button:enabled").length, 2);
  }
});

test("Workshop", "Replays the saved UI journey and releases Bob’s seat", async () => {
  for (const [click, selector, expected] of steps) {
    if (click) { find(click).click(); await turn(); }
    equal(find(selector).textContent, expected, selector);
  }
  find("#cancel-bob").click();
  await turn();
  equal(find("#owner").textContent, "Available");
  equal(find("#seat-label").textContent, "Seat 01");
  equal(find("#notice").textContent, "Bob released the seat.");
});

test("Workshop", "Bob can go first and Alice cannot cancel his reservation", async () => {
  for (const [id, owner, notice] of [
    ["reserve-bob", "Bob", "Bob reserved the seat."],
    ["cancel-alice", "Bob", "Only the holder can cancel"],
    ["reserve-bob", "Bob", "Already reserved"],
    ["cancel-bob", "Available", "Bob released the seat."],
  ]) {
    find("#" + id).click();
    await turn();
    equal(find("#owner").textContent, owner);
    equal(find("#notice").textContent, notice);
  }
});

await run();
