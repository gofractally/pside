import "../ui/main";
import { initial, apply } from "./preview.mjs";
import steps from "./ui.json";
import { equal, find, run, test, turn } from "./test";

function rejects(op: () => unknown, expected: RegExp) {
  let failure = "";
  try { op(); }
  catch (error) { failure = String(error); }
  equal(expected.test(failure), true, "refused for the expected reason");
}

test("Funding rules", "A payment moves the same integer amount to the recipient and the receipt", () => {
  const state = initial();
  const next = apply(state, "donate", { id: 1, amount: 555 });
  equal(next.balances.bob, 9445);
  equal(next.balances.alice, 10555);
  equal(next.receipts[0].amount, 555);
  equal(next.campaigns[0].raised, Number(state.campaigns[0].raised) + 555);
});

test("Funding rules", "Invalid and overdrawn payments leave the ledger intact", () => {
  const state = initial();
  for (const amount of [-1, 0, .5, NaN, 10001, Number.MAX_SAFE_INTEGER]) {
    rejects(() => apply(state, "donate", { id: 1, amount }), /Check the amount|Insufficient test PSI/);
  }
  equal(state.receipts.length, 0);
  equal(state.balances.bob, 10000);
  equal(state.balances.alice, 10000);
  equal(state.campaigns[0].raised, 78400);
});

test("Funding rules", "Only the organizer can close and a closed campaign refuses new gifts", () => {
  const state = initial();
  rejects(() => apply(state, "close", { id: 1 }), /Only the organizer/);
  const owner = apply(state, "switch", { name: "alice" });
  rejects(() => apply(owner, "donate", { id: 1, amount: 1 }), /own campaign/);
  const closed = apply(owner, "close", { id: 1 });
  const guest = apply(closed, "switch", { name: "bob" });
  rejects(() => apply(guest, "donate", { id: 1, amount: 5 }), /Campaign closed/);
});

test("Funding rules", "Reaching the goal closes a new campaign and excess is refused", () => {
  const state = apply(initial(), "create", { title: "Clinic", story: "Our cause", goal: 502 });
  const guest = apply(state, "switch", { name: "alice" });
  rejects(() => apply(guest, "donate", { id: 4, amount: 503 }), /Check the amount/);
  const done = apply(guest, "donate", { id: 4, amount: 502 });
  equal(done.campaigns[0].closed, true);
  equal(done.balances.bob, 10502);
});

test("Funding preview", "Review, cancel, complete a donation and switch accounts", async () => {
  for (const [button, selector, expected] of steps) {
    if (button) {
      const element = find<HTMLButtonElement>(button);
      equal(element.disabled, false, button + " enabled");
      // The sandbox disallows native form submission. Deliver the submit event
      // to the real form and require React to cancel browser navigation.
      if (element.type === "submit" && element.form) {
        const submit = new SubmitEvent("submit", { bubbles: true, cancelable: true, submitter: element });
        element.form.dispatchEvent(submit);
        equal(submit.defaultPrevented, true, "review stays on this page");
      } else {
        element.click();
      }
      await turn();
    }
    for (let i = 0; i < 50 && document.querySelector(selector)?.textContent !== expected; i++) {
      await turn();
    }
    equal(find(selector).textContent, expected, selector);
  }
});

await run();
