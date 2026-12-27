// Pure scenario and event rules. These run before project compilation and
// again at the ledger boundary. Every step is data, never a script or method
// on the test driver.
export type Step = {
  advanceSeconds?: number;
  as?: string;
  call?: string;
  wait?: boolean;
  online?: boolean;
  shown?: boolean;
  backgroundAllowed?: boolean;
  closeApp?: true;
  seed?: true;
  status?: Partial<DeviceStatus>;
  background?: Partial<
    Record<
      | "received"
      | "notified"
      | "delivered"
      | "reads"
      | "offers"
      | "requests"
      | "bytes"
      | "events"
      | "mentions"
      | "mentionNotices"
      | "mentionAlerts"
      | "activeNotices"
      | "noticeCount"
      | "retained"
      | "rings"
      | "invites"
      | "receipts"
      | "messages"
      | "signals",
      number
    > & { pageOpen: boolean }
  >;
  frame?: string;
  presented?: boolean;
  introductions?: number;
  args?: Record<string, unknown>;
  reject?: string;
  reset?: boolean;
  event?: string;
  deliveries?: string;
  count?: number;
  expect?: Record<string, string | boolean | number | null> | null;
};
export type DeviceStatus = {
  online: boolean;
  peers: number;
  received: number;
  sent: number;
  pluginLoaded: boolean;
  synced: boolean;
};
// Test data only. Opaque PSSZ rows and captured, disposable Vault answers
// are scoped to one actor and the project, never another app or a real Vault.
export type Fixture = {
  local?: { table: string; key: string; value: string }[];
  rows?: { table: string; key: string; value: string }[];
  pub?: { label: string; value: string }[];
  decap?: {
    key: { kind: "plain"; label: string } | { kind: "first-contact" };
    eph: string;
    context: string;
    secret: string;
  }[];
};
export type Scenario = {
  fixtures?: Record<string, Fixture>;
  app: string;
  transport?: "pssz";
  bytes?: "binary";
  users: string[];
  devices?: Record<string, string>;
  home?: boolean;
  background?: {
    contacts: Record<string, string[]>;
    enabled: string[];
    receipts?: string[];
    muted?: string[];
    away?: string[];
    hidden?: string[];
    blocked?: Record<string, string[]>;
  };
  frame?: {
    entry: string;
    schema: string;
    contacts: Record<string, string[]>;
    artifacts?: string[];
    audio?: string[];
    supervisor?: true;
  };
  sync?: string;
  plugin?: string;
  services?: Record<string, string>;
  steps: Step[];
};
export type WireEvent = { service: string; kind: number; bytes: string; readers: string[] | null };
export function visibleTo(e: WireEvent, user: string, service: string) {
  return (
    e.kind === 0 &&
    e.service === service &&
    (e.readers === null ||
      (Array.isArray(e.readers) && e.readers.every(text) && e.readers.includes(user)))
  );
}
const text = (v: unknown): v is string => typeof v === "string" && v.trim().length > 0;
const record = (v: unknown): v is Record<string, unknown> =>
  !!v && typeof v === "object" && !Array.isArray(v);
export function required(b: boolean, reason: string): asserts b {
  if (!b) throw Error(reason);
}
function fields(v: unknown, keys: string[], where: string) {
  required(record(v), "Expected object in " + where);
  for (const key of Object.keys(v))
    required(keys.includes(key), "Unknown field " + key + " in " + where);
}
function checkFixture(f: Fixture) {
  fields(f, ["local", "rows", "pub", "decap"], "fixture");
  const hex = (v: unknown, min: number, max = min) =>
    typeof v === "string" &&
    v.length >= min * 2 &&
    v.length <= max * 2 &&
    v.length % 2 === 0 &&
    !/[^a-fA-F0-9]/.test(v);
  const label = (v: unknown) => text(v) && /^[a-z0-9][a-z0-9._-]{0,31}$/.test(v);
  for (const v of Object.values(f))
    required(Array.isArray(v) && v.length > 0 && v.length <= 256, "Invalid fixture count");
  let size = 0;
  const seen = new Set<string>();
  for (const { table, key, value } of f.local ?? []) {
    required(
      typeof table === "string" &&
        /^[A-Za-z][A-Za-z0-9_]{0,63}$/.test(table) &&
        hex(key, 0, 512) &&
        hex(value, 0, 2097152),
      "Invalid local fixture",
    );
    const id = table + "/" + key.toLowerCase();
    required(
      !seen.has(id) && (size += value.length) <= 8388608,
      "Duplicate or oversized local fixture",
    );
    seen.add(id);
  }
  for (const row of f.local ?? []) fields(row, ["table", "key", "value"], "local row");
  for (const { table, key, value } of f.rows ?? []) {
    required(
      typeof table === "string" &&
        /^shared\/v1\/[A-Za-z][A-Za-z0-9_]{0,63}$/.test(table) &&
        hex(key, 0, 512) &&
        hex(value, 0, 2097152),
      "Invalid shared fixture row",
    );
    const id = table + "/" + key.toLowerCase();
    required(
      !seen.has(id) && (size += value.length) <= 8388608,
      "Duplicate or oversized fixture rows",
    );
    seen.add(id);
  }
  for (const row of f.rows ?? []) fields(row, ["table", "key", "value"], "row");
  for (const item of f.pub ?? []) {
    fields(item, ["label", "value"], "pub");
    required(label(item.label) && hex(item.value, 33), "Invalid public key fixture");
    const id = "pub:" + item.label;
    required(!seen.has(id), "Duplicate public key fixture");
    seen.add(id);
  }
  for (const item of f.decap ?? []) {
    fields(item, ["key", "eph", "context", "secret"], "decap");
    const k = item.key;
    fields(k, k?.kind === "plain" ? ["kind", "label"] : ["kind"], "key");
    required(
      (k.kind === "first-contact" || (k.kind === "plain" && label(k.label))) &&
        hex(item.eph, 33) &&
        hex(item.context, 1, 256) &&
        hex(item.secret, 32),
      "Invalid decap fixture",
    );
    const id = [
      "decap",
      k.kind,
      k.kind === "plain" ? k.label : "",
      item.eph.toLowerCase(),
      item.context.toLowerCase(),
    ].join(":");
    required(!seen.has(id), "Duplicate decap fixture");
    seen.add(id);
  }
}
// Selections refer to an actor, never an account supplied by a frame.
// The worker, event filter and introduction provider all use this mapping.
export function actorAccount(s: Scenario, actor: string): string {
  required(s.users.includes(actor), "Unknown actor " + actor);
  return s.devices ? s.devices[actor] : actor;
}
export function readScenario(script: string): Scenario {
  const s: Scenario = JSON.parse(script);
  fields(
    s,
    [
      "app",
      "transport",
      "bytes",
      "users",
      "steps",
      "plugin",
      "services",
      "sync",
      "frame",
      "devices",
      "home",
      "background",
      "fixtures",
    ],
    "scenario",
  );
  required(s.transport === undefined || s.transport === "pssz", "Invalid page transport");
  required(s.bytes === undefined || (s.transport === "pssz" && s.bytes === "binary"), "Binary page bytes require PSSZ transport");
  required(
    text(s.app) && /^[a-z]/.test(s.app) && !["supervisor", "home", "cli"].includes(s.app),
    "Invalid test app",
  );
  required(
    Array.isArray(s.users) &&
      s.users.length >= 2 &&
      s.users.length <= 5 &&
      s.users.every(text) &&
      new Set(s.users).size === s.users.length,
    "Choose 2 to 5 distinct test users",
  );
  required(s.sync === undefined || text(s.sync), "Provide the event name for sync");
  if (s.devices !== undefined) {
    fields(s.devices, s.users, "devices");
    for (const actor of s.users)
      required(
        /^[a-z][a-z0-9_-]{0,31}$/.test(actor) &&
          Object.hasOwn(s.devices, actor) &&
          text(s.devices[actor]) &&
          /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(s.devices[actor]),
        "Invalid device or missing account for " + actor,
      );
  }
  required(
    s.home === undefined || (s.home === true && !!s.devices && s.frame === undefined),
    "Home tests require devices and cannot run a project frame",
  );
  required(
    !s.home || !s.sync,
    "A Home-only session starts without a plugin. Use a status step instead of a page sync event.",
  );
  if (s.background !== undefined) {
    const b = s.background;
    fields(
      b,
      ["enabled", "contacts", "receipts", "muted", "blocked", "away", "hidden"],
      "background",
    );
    required(
      !!s.home || s.frame?.supervisor === true,
      "Background callbacks require Home or a Supervisor frame",
    );
    for (const names of [b.enabled, b.receipts ?? [], b.muted ?? [], b.away ?? [], b.hidden ?? []])
      required(
        Array.isArray(names) &&
          new Set(names).size === names.length &&
          names.every((n) => s.users.includes(n)),
        "Invalid background permissions",
      );
    for (const map of [b.contacts, b.blocked ?? {}]) {
      fields(map, s.users, "background audience");
      for (const names of Object.values(map))
        required(
          Array.isArray(names) &&
            new Set(names).size === names.length &&
            names.every((n) => (s.devices ? Object.values(s.devices) : s.users).includes(n)),
          "Unknown peer",
        );
      if (map === b.contacts)
        required(
          s.users.every((actor) => Array.isArray(map[actor])),
          "Each actor needs a contact list",
        );
    }
  }
  if (s.fixtures !== undefined) {
    required(!!s.home, "Fixtures require Home test devices");
    fields(s.fixtures, s.users, "fixtures");
    for (const f of Object.values(s.fixtures)) checkFixture(f);
  }
  if (s.frame !== undefined) {
    const f = s.frame;
    fields(f, ["entry", "schema", "contacts", "audio", "supervisor", "artifacts"], "frame");
    required(
      f.supervisor === undefined || (f.supervisor === true && !!s.background),
      "Supervisor peers require explicit background permissions",
    );
    if (f.artifacts !== undefined)
      required(
        Array.isArray(f.artifacts) &&
          f.artifacts.length > 0 &&
          f.artifacts.length <= 4 &&
          f.artifacts.every((path) => text(path) && /^site\/[\w-]{1,80}\.wasm$/.test(path)) &&
          new Set(f.artifacts).size === f.artifacts.length,
        "Expected distinct site Wasm artifacts",
      );
    if (f.audio !== undefined)
      required(
        Array.isArray(f.audio) &&
          f.audio.length > 0 &&
          f.audio.every((actor) => s.users.includes(actor)) &&
          new Set(f.audio).size === f.audio.length,
        "Audio needs a list of distinct test users",
      );
    required(
      text(f.entry) && /^tests?\/(?:[\w-]+\/)*[\w.-]+\.tsx?$/.test(f.entry),
      "Expected a TypeScript frame entry in tests/",
    );
    required(
      text(f.schema) && /^(?:[\w-]+\/)*[\w-]+(?:\.[\w-]+)?$/.test(f.schema),
      "Invalid message schema path",
    );
    fields(f.contacts, s.users, "contacts");
    for (const user of s.users) {
      const list = f.contacts[user];
      required(
        Array.isArray(list) &&
          list.every(
            (other) =>
              other !== actorAccount(s, user) &&
              s.users.some((actor) => actorAccount(s, actor) === other),
          ) &&
          new Set(list).size === list.length,
        "Invalid contact list for " + user,
      );
    }
  }
  if (s.services !== undefined) {
    required(record(s.services), "Expected services");
    const names = [s.app];
    if (s.app === "tickets") names.push(s.app + "+1", "verify-tkt");
    else if (Object.hasOwn(s.services, s.app + "+1")) names.push(s.app + "+1");
    fields(s.services, names, "services");
    required(
      names.every((name) => text(s.services![name])),
      "Expected services for " + names.join(", "),
    );
  }
  if (s.plugin !== undefined) required(text(s.plugin), "Invalid plugin path");
  for (const path of [s.plugin, ...Object.values(s.services ?? {})]) {
    if (path !== undefined)
      required(
        /^(?!source\/)(?:[\w+-]+\/)*[\w+-]+\.wasm$/.test(path),
        "Invalid build output " + path,
      );
  }
  required(
    Array.isArray(s.steps) && s.steps.length > 0 && s.steps.length <= 1000,
    "Expected 1 to 1,000 steps",
  );
  let advanced = 0;
  for (const [i, step] of s.steps.entries()) {
    const where = "step " + (i + 1);
    required(record(step), "Invalid " + where);
    if (step.advanceSeconds !== undefined) {
      fields(step, ["advanceSeconds"], where);
      required(
        Number.isSafeInteger(step.advanceSeconds) && step.advanceSeconds >= 0,
        "Expected whole nonnegative chain seconds",
      );
      advanced += step.advanceSeconds;
      required(advanced <= 86400, "Test clock may advance at most one day");
      continue;
    }
    if (step.reset === true) {
      fields(step, ["reset"], where);
      continue;
    }
    if (step.presented === true) {
      fields(step, ["presented"], where);
      required(!!s.frame, "Peer check needs a frame");
      continue;
    }
    required(text(step.as) && s.users.includes(step.as), "Unknown actor in " + where);
    if (step.closeApp !== undefined || step.seed !== undefined) {
      const seeding = step.seed !== undefined;
      fields(step, ["as", seeding ? "seed" : "closeApp"], where);
      required(
        !!s.home &&
          (seeding
            ? step.seed === true && !!s.fixtures?.[step.as]?.rows?.length
            : step.closeApp === true),
        "Invalid Home app control in " + where,
      );
      continue;
    }
    if (step.shown !== undefined || step.backgroundAllowed !== undefined) {
      const key = step.shown !== undefined ? "shown" : "backgroundAllowed";
      fields(step, ["as", key], where);
      required(!!s.frame?.supervisor && typeof step[key] === "boolean", "Invalid Supervisor control in " + where);
      continue;
    }
    if (step.online !== undefined) {
      fields(step, ["as", "online"], where);
      required((!!s.home || !!s.frame?.supervisor) && typeof step.online === "boolean", "Invalid Home connection in " + where);
      continue;
    }
    if (step.background !== undefined) {
      fields(step, ["as", "background"], where);
      fields(
        step.background,
        [
          "received",
          "notified",
          "delivered",
          "reads",
          "pageOpen",
          "offers",
          "requests",
          "bytes",
          "events",
          "mentions",
          "mentionNotices",
          "mentionAlerts",
          "activeNotices",
          "noticeCount",
          "retained",
          "rings",
          "invites",
          "receipts",
          "messages",
          "signals",
        ],
        where,
      );
      required(
        !!s.background &&
          Object.keys(step.background).length > 0 &&
          Object.entries(step.background).every(([k, v]) =>
            k === "pageOpen"
              ? typeof v === "boolean"
              : typeof v === "number" && v >= 0 && Number.isSafeInteger(v),
          ),
        "Invalid background check",
      );
      continue;
    }
    if (step.status !== undefined) {
      fields(step, ["as", "status"], where);
      fields(step.status, ["online", "peers", "synced", "received", "sent", "pluginLoaded"], where);
      required(
        !!s.home &&
          Object.keys(step.status).length > 0 &&
          Object.entries(step.status).every(([key, value]) =>
            key === "online" || key === "synced" || key === "pluginLoaded"
              ? typeof value === "boolean"
              : typeof value === "number" && Number.isSafeInteger(value) && value >= 0,
          ),
        "Invalid Home status in " + where,
      );
      continue;
    }
    if (step.introductions !== undefined) {
      fields(step, ["as", "introductions"], where);
      required(
        (!!s.frame || !!s.home) &&
          Number.isSafeInteger(step.introductions) &&
          step.introductions >= 0,
        "Invalid peer count in " + where,
      );
      continue;
    }
    if (text(step.call) || text(step.frame)) {
      required(!step.frame || !!s.frame, "Browser method needs a frame");
      fields(
        step,
        [
          "as",
          step.frame ? "frame" : "call",
          "args",
          "wait",
          step.reject === undefined ? "expect" : "reject",
        ],
        where,
      );
      required(
        step.wait === undefined ||
          (!!s.home && step.wait === true && step.expect !== undefined && !!step.call),
        "Waiting requires a Home read with assertions in " + where,
      );
      required(step.args === undefined || record(step.args), "Invalid arguments in " + where);
      required(step.reject === undefined || text(step.reject), "Expected refusal text in " + where);
    } else {
      const event = text(step.event);
      fields(
        step,
        event ? ["as", "event", "count", "expect"] : ["as", "deliveries", "count"],
        where,
      );
      required(event || text(step.deliveries), "Missing operation in " + where);
      required(Number.isSafeInteger(step.count) && step.count! >= 0, "Invalid count in " + where);
      required(
        !(event && step.count === 0 && !s.sync),
        "A zero page event count needs a sync event",
      );
      required(
        step.count !== 0 || step.expect === undefined,
        "Cannot check the contents of an absent event",
      );
    }
    if (step.expect === null) required(!!step.call, "Null assertions need a call");
    else if (step.expect !== undefined)
      required(
        record(step.expect) &&
          Object.keys(step.expect).length > 0 &&
          Object.values(step.expect).every(
            (v) => v === null || ["string", "boolean", "number"].includes(typeof v),
          ),
        "Expect field paths and scalar values in " + where,
      );
  }
  return s;
}

// This adapter is installed only inside a disposable client worker. Match
// every requested item. There is no fallback to a browser or system Vault.
export function fixtureDoor(app: string, fixture: Fixture) {
  type Request = {
    app: string;
    op: string;
    expected?: string;
    label?: string;
    key?: { kind: string; label?: string };
    items?: { eph: string; context: string }[];
  };
  return async (r: Request) => {
    required(r.app === app, "Unexpected fixture app");
    if (r.expected !== undefined)
      required(
        r.op === "ks/app-decap" &&
          r.key?.kind === "plain" &&
          !!fixture.pub?.some(
            (p) => p.label === r.key?.label && p.value.toLowerCase() === r.expected,
          ),
        "Unexpected fixture key",
      );
    if (r.op === "ks/app-pub") {
      const row = fixture.pub?.find((p) => p.label === r.label);
      required(!!row, "Missing test public key");
      return { ok: true, value: { key: row.value.toLowerCase() } };
    }
    required(r.op === "ks/app-decap" && !!r.items?.length, "Unsupported test key request");
    const secrets = r.items.map(({ eph, context }) => {
      const row = fixture.decap?.find(
        (d) =>
          d.key.kind === r.key?.kind &&
          (d.key.kind === "plain" ? d.key.label === r.key.label : r.key.label === undefined) &&
          d.eph.toLowerCase() === eph &&
          d.context.toLowerCase() === context,
      );
      required(!!row, "Missing test box");
      return row.secret.toLowerCase();
    });
    return { ok: true, value: { secrets } };
  };
}
