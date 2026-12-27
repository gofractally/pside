import { assert, suite } from "./spec.mjs";
import { readScenario, visibleTo } from "../ui/user-scenario.mts";
import type { WireEvent } from "../ui/user-scenario.mts";
const test = suite("Multi-user tests");
const event: WireEvent = { kind: 0, service: "demo", bytes: "01", readers: ["alice", "bob"] };
const run = (patch: object) =>
  readScenario(
    JSON.stringify({
      app: "demo",
      users: ["alice", "bob", "carol"],
      steps: [{ as: "bob", call: "pay" }],
      ...patch,
    }),
  );

test("the audience determines delivery even for a non-sender", () => {
  assert.equal(visibleTo(event, "alice", "demo"), true);
  assert.equal(visibleTo(event, "bob", "demo"), true);
  assert.equal(visibleTo(event, "carol", "demo"), false);
  assert.equal(visibleTo(event, "bob", "other"), false);
  assert.equal(visibleTo({ ...event, kind: 1 }, "alice", "demo"), false);
});

test("only an explicit public audience delivers to everyone", () => {
  assert.equal(visibleTo({ ...event, readers: null }, "carol", "demo"), true);
  for (const readers of [[], undefined, "carol", ["carol", null]]) {
    assert.equal(visibleTo({ ...event, readers } as WireEvent, "carol", "demo"), false);
  }
});

test("rejects a duplicate user and an attempt to override the actor", () => {
  assert.throws(() => run({ users: ["alice", "alice"] }), /distinct/);
  assert.throws(() => run({ steps: [{ as: "dan", call: "pay" }] }), /Unknown actor/);
  assert.throws(() => run({ steps: [{ as: "alice", call: "pay", user: "bob" }] }), /Unknown field/);
});

test("a negative page event assertion needs a synchronization point", () => {
  const steps = [{ as: "carol", event: "changed", count: 0 }];
  assert.throws(() => run({ steps }), /sync/);
  assert.equal(run({ steps, sync: "synced" }).steps.length, 1);
  assert.throws(() => run({ steps: [{ as: "carol", deliveries: "demo", count: -1 }] }), /count/);
});

test("validates all service paths and refuses source or host files", () => {
  assert.throws(() => run({ services: { demo: "server/demo.wasm" } }), /Expected services/);
  assert.throws(() => run({ plugin: "source/test.wasm" }), /build output/);
  assert.throws(() => run({ plugin: "../app.wasm" }), /build output/);
  const services = { demo: "server/demo.wasm", "demo+1": "server/demo+1.wasm" };
  assert.deepEqual(run({ services }).services, services);
});

test("each step has exactly one operation and checks cannot be silently dropped", () => {
  const as = "alice";
  for (const step of [
    { as, call: "go", expect: {} },
    { as, call: "go", event: "changed" },
    { as, call: "go", reject: "bad", expect: { ok: true } },
    { as, reset: true },
    { as, call: "go", expects: { ok: true } },
  ]) {
    assert.throws(() => run({ steps: [step] }));
  }
});

const frame = {
  entry: "tests/peer.ts",
  schema: "site/message-schema",
  contacts: { alice: ["bob"], bob: ["alice"], carol: [] },
};

test("peer adapters, presence barriers and per-actor counts are explicit", () => {
  const steps = [
    { as: "alice", frame: "start", args: { to: "bob" } },
    { presented: true },
    { as: "carol", introductions: 0 },
  ];
  assert.deepEqual(run({ frame, steps }).steps, steps);
  for (const step of steps) assert.throws(() => run({ steps: [step] }));
});

test("a frame step cannot choose the sender, combine actions or skip an assertion", () => {
  const as = "bob";
  for (const step of [
    { as, frame: "start", from: "alice" },
    { as, frame: "start", call: "pay" },
    { as, frame: "start", introductions: 0 },
    { as, presented: true },
    { as, introductions: -1 },
    { as, introductions: 0.5 },
    { as, introductions: 0, expect: { value: true } },
  ])
    assert.throws(() => run({ frame, steps: [step] }));
});

test("a browser adapter must be local TypeScript with an explicit contact policy", () => {
  for (const patch of [
    { entry: "tests/../peer.ts" },
    { entry: "tests/peer.js" },
    { entry: "https://app.invalid/peer.ts" },
    { schema: "../site/message-schema" },
    { contacts: { alice: [], bob: [] } },
    { contacts: { ...frame.contacts, alice: ["alice"] } },
    { contacts: { ...frame.contacts, alice: ["bob", "bob"] } },
    { contacts: { ...frame.contacts, alice: ["stranger"] } },
    { contacts: { ...frame.contacts, stranger: ["alice"] } },
    { iceServers: ["stun:external.invalid"] },
  ])
    assert.throws(() => run({ frame: { ...frame, ...patch } }));
});
