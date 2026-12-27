// Pure scenario and event rules. These run before project compilation and
// again at the ledger boundary. Every step is data, never a script or method
// on the test driver.
export type Step = {
  as?: string;
  call?: string;
  frame?: string;
  presented?: boolean;
  introductions?: number;
  args?: Record<string, unknown>;
  reject?: string;
  reset?: boolean;
  event?: string;
  deliveries?: string;
  count?: number;
  expect?: Record<string, string | boolean | number | null>;
};
export type Scenario = {
  app: string;
  users: string[];
  frame?: {
    entry: string;
    schema: string;
    contacts: Record<string, string[]>;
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
export function readScenario(script: string): Scenario {
  const s: Scenario = JSON.parse(script);
  fields(s, ["app", "users", "steps", "plugin", "services", "sync", "frame"], "scenario");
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
  if (s.frame !== undefined) {
    const f = s.frame;
    fields(f, ["entry", "schema", "contacts"], "frame");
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
          list.every((other) => other !== user && s.users.includes(other)) &&
          new Set(list).size === list.length,
        "Invalid contact list for " + user,
      );
    }
  }
  if (s.services !== undefined) {
    const names = [s.app, s.app + "+1"];
    if (s.app === "tickets") names.push("verify-tkt");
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
  for (const [i, step] of s.steps.entries()) {
    const where = "step " + (i + 1);
    required(record(step), "Invalid " + where);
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
    if (step.introductions !== undefined) {
      fields(step, ["as", "introductions"], where);
      required(
        !!s.frame && Number.isSafeInteger(step.introductions) && step.introductions >= 0,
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
          step.reject === undefined ? "expect" : "reject",
        ],
        where,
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
    if (step.expect !== undefined)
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
