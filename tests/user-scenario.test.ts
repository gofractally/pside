import { assert, suite } from "./spec.mjs";
import { actorAccount, fixtureDoor, readScenario, visibleTo } from "../ui/user-scenario.mts";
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

const row = { table: "shared/v1/Envelope", key: "0A", value: "AABB" };
const pub = { label: "enc", value: "02" + "AB".repeat(32) };
const key = { kind: "plain" as const, label: pub.label };
const first = { kind: "first-contact" as const };
const box = { eph: "03" + "CD".repeat(32), context: "DEAD" };
const item = { eph: box.eph.toLowerCase(), context: box.context.toLowerCase() };
const opening = { ...box, key, secret: "EF".repeat(32) };
const fixtures = {
  mac: { rows: [row], pub: [pub], decap: [opening] },
  phone: { decap: [{ ...opening, key: first, secret: "99".repeat(32) }] },
};

test("Home can seed one closed app and close another without sharing actor fixtures", () => {
  const steps = [
    { as: "phone", online: false },
    { as: "mac", seed: true },
    { as: "mac", status: { pluginLoaded: false } },
    { as: "phone", online: true },
    { as: "phone", status: { synced: true, pluginLoaded: false } },
    { as: "phone", call: "list" },
    { as: "phone", closeApp: true },
    { as: "phone", status: { online: true, pluginLoaded: false } },
    { as: "carol", introductions: 0 },
  ];
  const s = run({ ...deviceTest, fixtures, steps });
  assert.deepEqual(s.steps, steps);
  assert.deepEqual(s.fixtures, fixtures);
  assert.equal(s.fixtures?.phone.rows, undefined);
  assert.equal(s.fixtures?.carol, undefined);
});

test("seed and closeApp are separate Home controls bound to the selected actor", () => {
  const as = "mac";
  assert.throws(() => run({ fixtures }), /Home/);
  assert.throws(() => run({ steps: [{ as: "bob", closeApp: true }] }), /Home/);
  assert.throws(() => run({ ...deviceTest, fixtures: { alice: fixtures.mac } }), /Unknown field/);
  assert.throws(() => run({ ...deviceTest, steps: [{ as, seed: true }] }), /Home/);
  for (const step of [
    { as: "alice", seed: true },
    { as: "phone", seed: true },
    { as: "carol", seed: true },
    { as, seed: false },
    { as, seed: "yes" },
    { as, seed: true, rows: [row] },
    { as, seed: true, app: "other" },
    { as, seed: true, closeApp: true },
    { as, closeApp: false },
    { as, closeApp: 1 },
    { as, closeApp: true, online: false },
    { as, closeApp: true, call: "list" },
    { as, closeApp: true, expect: null },
  ])
    assert.throws(() => run({ ...deviceTest, fixtures, steps: [step] }));
});

const withFixture = (mac: object) => run({ ...deviceTest, fixtures: { mac } });

test("only distinct bounded shared keys can be seeded, with no grants or write overrides", () => {
  const rows = [row, { ...row, table: "shared/v1/Other" }];
  assert.deepEqual(withFixture({ rows }).fixtures?.mac.rows, rows);
  for (const patch of [
    { table: "Permission" },
    { table: "shared/v1/../Grant" },
    { table: "shared/v1/Has/slash" },
    { table: "shared/v1/" + "a".repeat(65) },
    { table: "\0stamp:shared/v1/Envelope" },
    { key: "00".repeat(513) },
    { key: "F" },
    { value: "12GG" },
    { value: null },
    { value: "00".repeat(2 * 1024 * 1024 + 1) },
    { check: false },
    { expect: null },
    { app: "other" },
  ])
    assert.throws(() => withFixture({ rows: [{ ...row, ...patch }] }));
  assert.throws(() => withFixture({ rows: [] }));
  assert.throws(
    () => withFixture({ rows: [row, { ...row, key: "0a", value: "01" }] }),
    /Duplicate/,
  );
  assert.throws(() => withFixture({ rows: Array(257).fill(row) }), /count/);
});

test("a fixture cannot grant signing or define ambiguous key and box answers", () => {
  for (const fixture of [
    { sign: [{ secret: opening.secret }] },
    { pub: [{ ...pub, label: "" }] },
    { pub: [{ ...pub, label: "Too/Long" }] },
    { pub: [{ ...pub, label: "k".repeat(33) }] },
    { pub: [{ ...pub, value: "02" }] },
    { pub: [pub, { ...pub, value: "03" + "12".repeat(32) }] },
    { decap: [opening, { ...opening, ...item, secret: "12".repeat(32) }] },
    { decap: [{ ...opening, key: { kind: "first-contact", label: pub.label } }] },
    { decap: [{ ...opening, key: { ...key, kind: "child" } }] },
    { decap: [{ ...opening, key: { kind: "plain" } }] },
    { decap: [{ ...opening, key: { ...key, label: "-invalid" } }] },
    { decap: [{ ...opening, context: "" }] },
    { decap: [{ ...opening, context: "00".repeat(257) }] },
    { decap: [{ ...opening, eph: "01" }] },
    { decap: [{ ...opening, secret: "00".repeat(31) }] },
    { decap: [{ ...opening, app: "other" }] },
  ])
    assert.throws(() => withFixture(fixture));
});

const decap = { op: "ks/app-decap", app: "demo", key, items: [item] };
const getPub = { op: "ks/app-pub", app: "demo", label: pub.label };
const expected = pub.value.toLowerCase();

test("test boxes match the actor, key, ephemeral key and context in request order", async () => {
  const second = { ...opening, context: "00", secret: "11".repeat(32) };
  const mac = fixtureDoor("demo", { pub: [pub], decap: [opening, second] });
  const phone = fixtureDoor("demo", fixtures.phone);
  assert.deepEqual(await mac(getPub), { ok: true, value: { key: expected } });
  assert.deepEqual(await mac({ ...decap, expected, items: [{ ...item, context: "00" }, item] }), {
    ok: true,
    value: { secrets: [second.secret, opening.secret.toLowerCase()] },
  });
  assert.deepEqual(await phone({ ...decap, key: first }), {
    ok: true,
    value: { secrets: [fixtures.phone.decap[0].secret] },
  });
  await assert.rejects(phone(decap));
  await assert.rejects(phone(getPub));
  await assert.rejects(mac({ ...decap, key: first }));
  await assert.rejects(phone({ ...decap, key: first, expected }));
  await assert.rejects(phone({ ...decap, key: { ...first, label: pub.label } }));
});

test("a test key mismatch refuses the whole batch without returning any captured secrets", async () => {
  const other = { label: "alt", value: "03" + "ab".repeat(32) };
  const mac = fixtureDoor("demo", { ...fixtures.mac, pub: [pub, other] });
  for (const request of [
    { ...getPub, app: "other" },
    { ...getPub, label: "other" },
    { ...decap, app: "other" },
    { ...decap, op: "ks/app-sign" },
    { ...decap, op: "ks/app-xpub" },
    { ...decap, op: "ks/account-keys" },
    { ...decap, key: undefined },
    { ...decap, key: { ...key, kind: "child" } },
    { ...decap, key: { ...key, label: "other" } },
    { ...decap, expected: other.value },
    { ...decap, items: [] },
    { ...decap, items: [item, { ...item, context: "00" }] },
    { ...decap, items: [{ ...item, eph: expected }] },
  ])
    await assert.rejects(
      mac(request),
      /^Error: (Unexpected fixture (app|key)|Missing test (public key|box)|Unsupported test key request)$/,
    );
});

test("Home background permissions belong to actors and audiences name known accounts", () => {
  const permissions = {
    enabled: ["mac", "phone"],
    receipts: ["phone"],
    muted: ["mac"],
    contacts: { mac: ["carol"], phone: ["carol"], carol: [] },
    blocked: { phone: ["carol"] },
  };
  const steps = [{ as: "phone", background: { received: 0, notified: 0, pageOpen: false } }];
  assert.deepEqual(run({ ...deviceTest, background: permissions, steps }).steps, steps);
  assert.throws(() => run({ steps }));
  assert.throws(() => run({ background: permissions, steps }));
  for (const change of [
    { enabled: ["alice"] },
    { enabled: ["mac", "mac"] },
    { contacts: { mac: [] } },
    { muted: ["alice"] },
    { receipts: ["mallory"] },
    { blocked: { phone: ["mac"] } },
    { bypass: true },
  ])
    assert.throws(() => run({ ...deviceTest, background: { ...permissions, ...change }, steps }));
  for (const check of [
    {},
    { pageOpen: 1 },
    { received: -1 },
    { received: 1.2 },
    { strangers: 0 },
    { read: true },
  ]) {
    assert.throws(() =>
      run({ ...deviceTest, background: permissions, steps: [{ as: "mac", background: check }] }),
    );
  }
});

test("isolated foreground sessions can use Supervisor with explicit per-device privacy", () => {
  const contacts = { alice: ["bob"], bob: ["alice"], carol: [] };
  const frame = {
    entry: "tests/run.ts",
    schema: "site/message-schema",
    contacts,
    supervisor: true,
  };
  const background = {
    enabled: ["bob"],
    contacts,
    away: ["alice"],
    hidden: ["bob"],
    receipts: ["alice"],
    blocked: { bob: ["carol"] },
  };
  const steps = [
    { as: "bob", background: { rings: 1, invites: 0, pageOpen: false } },
    { as: "bob", frame: "open" },
    { as: "bob", online: false },
    { as: "bob", online: true },
  ];
  assert.deepEqual(run({ frame, background, steps }).steps, steps);
  assert.throws(() => run({ frame, steps }));
  assert.throws(() => run({ frame: { ...frame, supervisor: false }, background, steps }));
  assert.throws(() => run({ frame, background: { ...background, away: ["dan"] }, steps }));
  assert.throws(() =>
    run({ frame, background, steps: [{ as: "bob", background: { rings: -1 } }] }),
  );
});

test("frames request distinct built site Wasm by name", () => {
  const validate = (artifacts: string[]) => run({ frame: { ...frame, artifacts } });
  const paths = ["site/worker.wasm"];
  assert.deepEqual(validate(paths).frame?.artifacts, paths);
  for (const invalid of [[], [...paths, ...paths], ["client/client-plugin.wasm"], ["site/../bad.wasm"], ["site/code.js"]])
    assert.throws(() => validate(invalid), /site Wasm/);
});

test("chain time advances explicitly and stays independent of client commands", () => {
  const steps = [{ advanceSeconds: 0 }, { advanceSeconds: 599 }, { advanceSeconds: 1 }];
  assert.deepEqual(run({ steps }).steps, steps);
  for (const advanceSeconds of [-1, 0.5, 86401, "30"])
    assert.throws(() => run({ steps: [{ advanceSeconds }] }));
  assert.throws(() => run({ steps: [{ advanceSeconds: 86400 }, ...steps] }));
  assert.throws(() => run({ steps: [{ as: "alice", advanceSeconds: 30 }] }));
});

test("packed clients and Home-only permissions are explicit fixture choices", () => {
  const supervisor = { ...frame, supervisor: true };
  const background = { enabled: ["bob"], contacts: frame.contacts };
  const steps = [
    {as:"bob", shown:false},
    {as:"bob", background:{retained:1, mentions:3, mentionNotices:1, mentionAlerts:1, activeNotices:1, noticeCount:3}},
    {as:"bob", backgroundAllowed:false},
    {as:"bob", background:{retained:0}},
  ];
  const setup = { transport:"pssz", frame:supervisor, background, steps };
  assert.equal(run(setup).transport,"pssz");
  assert.throws(() => run({...setup,transport:"auto"}),/transport/);
  assert.throws(() => run({steps}),/Supervisor/);
  assert.throws(() => run({...setup,steps:[{as:"bob", shown:false,backgroundAllowed:true}]}),/Unknown field/);
  for (const key of ["mentions","mentionNotices","mentionAlerts","activeNotices","noticeCount"])
    assert.throws(() => run({...setup,steps:[{as:"bob", background:{[key]:-1}}]}),/background/);
});

test("binary page bytes require the packed plugin transport", () => {
  assert.equal(run({ transport: "pssz", bytes: "binary" }).bytes, "binary");
  assert.throws(() => run({ bytes: "binary" }), /require PSSZ/);
  assert.throws(() => run({ transport: "pssz", bytes: "text" }), /require PSSZ/);
});
