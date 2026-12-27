import { assert, suite } from "./spec.mjs";
import { actorAccount, readScenario, visibleTo } from "../ui/user-scenario.mts";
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
  const primary = { demo: "server/demo.wasm" };
  assert.deepEqual(run({ services: primary }).services, primary);
  assert.throws(() => run({ services: { "demo+1": "server/demo+1.wasm" } }), /Expected services/);
  assert.throws(
    () => run({ app: "tickets", services: { tickets: "server/tickets.wasm" } }),
    /Expected services/,
  );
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

const deviceTest = {
  users: ["mac", "phone", "carol"],
  devices: { mac: "alice", phone: "alice", carol: "carol" },
  home: true,
  steps: [
    { as: "mac", call: "add" },
    { as: "phone", online: false },
    { as: "phone", status: { online: false, peers: 0 } },
    { as: "phone", online: true },
    { as: "mac", status: { peers: 1, synced: true, pluginLoaded: true } },
    { as: "phone", status: { peers: 1, synced: true, pluginLoaded: false } },
    { as: "phone", call: "list", wait: true, expect: { length: 1 } },
    { as: "carol", status: { peers: 0, received: 0 } },
    { as: "carol", introductions: 0 },
    { as: "carol", call: "lookup", expect: null },
    { as: "phone", call: "lookup", expect: null, wait: true },
  ],
};

test("different devices can share an identity but not a test actor", () => {
  const s = run(deviceTest);
  assert.deepEqual(s.steps, deviceTest.steps);
  assert.deepEqual(
    s.users.map((actor) => actorAccount(s, actor)),
    ["alice", "alice", "carol"],
  );
  assert.throws(() => actorAccount(s, "alice"), /Unknown actor/);
  assert.throws(
    () => run({ ...deviceTest, steps: [{ as: "alice", call: "pay" }] }),
    /Unknown actor/,
  );
  assert.throws(() => run({ ...deviceTest, devices: { mac: "alice" } }), /missing account/);
  assert.throws(
    () => run({ ...deviceTest, devices: { ...s.devices, tablet: "alice" } }),
    /Unknown field/,
  );
  assert.throws(() => run({ ...deviceTest, devices: { ...s.devices, mac: 12 } }), /Invalid device/);
});

test("Home never accepts project scripts or arbitrary controls", () => {
  assert.throws(() => run({ ...deviceTest, frame }), /project frame/);
  assert.throws(() => run({ ...deviceTest, sync: "synced" }), /status step/);
  assert.throws(() => run({ ...deviceTest, devices: undefined }), /devices/);
  const as = "mac";
  for (const step of [
    { as, status: {} },
    { as, status: { peers: -1 } },
    { as, status: { online: 0 } },
    { as, status: { pluginLoaded: 1 } },
    { as, status: { sentTo: "bob" } },
    { as, status: { peers: 0 }, online: true },
    { as, online: "yes" },
    { as, online: false, call: "delete" },
    { as, call: "write", wait: true },
    { as, call: "read", wait: 100, expect: { length: 2 } },
    { as, call: "read", user: "bob" },
  ])
    assert.throws(() => run({ ...deviceTest, steps: [step] }));
});

test("device aliases also work in ordinary peer scenarios with account contacts", () => {
  const f = { ...frame, contacts: { mac: ["carol"], phone: [], carol: ["alice"] } };
  const options = { ...deviceTest, home: undefined, frame: f, steps: [{ presented: true }] };
  assert.deepEqual(run(options).frame, f);
  for (const contact of ["mac", "phone", "carol"])
    assert.throws(() =>
      run({ ...options, frame: { ...f, contacts: { ...f.contacts, carol: [contact] } } }),
    );
});
