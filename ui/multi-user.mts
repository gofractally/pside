// A MessagePort is the authority for one disposable client. Only the ledger
// worker gets the full event stream. Project scripts run only in the sandboxed frames.
import { createRuntime } from "./chain-runtime.mjs";
import { openPage } from "./live.mjs";
import { bytes } from "./sdk/input.mjs";
import { failure, fromHex, toHex, memoryBackend } from "./sdk/live-host.mjs";
import { isAccountName } from "./sdk/account-codec.mjs";
import type { SourceFiles } from "./typecheck.mjs";

import { actorAccount, fixtureDoor, readScenario, required, visibleTo } from "./user-scenario.mjs";
import type { DeviceStatus, Fixture, Step, WireEvent } from "./user-scenario.mjs";

type Start = {
  transport?: "pssz";
  bytes?: "binary";
  account: string;
  actor: string;
  user: string;
  session: number;
  chain: string;
  block: number;
  time: number;
  plugin?: Uint8Array;
  fixture?: Fixture;
  verifiers: string[];
};
type Raw = { body: Uint8Array; block: number };
type Receipt = { id: string; block: number; floor: number };
type Sink = {
  state(state: { status: string; reason: string }): void;
  head(block: number, time: number): void;
  answer(id: number, block: number, status: number, body: Uint8Array): void;
  ended(id: number, reason: string): void;
  events(id: number, block: number, time: number, bodies: Uint8Array[]): void;
};
type Commit = {
  actions: { service: string; method: string; data: Uint8Array }[];
  evidence?: { verifyService: string; claim: Uint8Array; proof: Uint8Array }[];
};
type Reply = { type: string; error?: string; value?: unknown; id?: number; message?: string };
const digest = async (data: Uint8Array) =>
  toHex(new Uint8Array(await crypto.subtle.digest("SHA-256", data.slice())));
const human = (e: unknown) => (e instanceof Error ? e.message : String(e)).slice(0, 800);
const encode = (s: string) => new TextEncoder().encode(s);
const own = (v: unknown, k: string) => v !== null && typeof v === "object" && Object.hasOwn(v, k);
// This function runs in a fresh dedicated worker, including its own JS globals.
// Each client instantiates the broker and plugins with private memories.
export function serveUser(
  port: MessagePort,
  frame?: MessagePort,
  device?: MessagePort,
  background?: MessagePort,
) {
  required(!!frame, "Missing client frame");
  const ui = frame;
  let dispatch: (request: { id: number }) => void;
  const events = new Map<number, { name: string; value: unknown }>();
  let eventId = 0;
  let shared:
    | Awaited<ReturnType<typeof import("./sdk/device-sync.mjs").createDeviceClient>>
    | undefined;
  let closeApp: () => void, seed: () => Promise<void>;
  let page: ReturnType<typeof openPage> | undefined, sink: Sink | undefined;
  let seq = 0,
    block = 0,
    time = 0;
  const subscriptions = new Map<number, string>();
  const pending = new Map<
    number,
    { resolve: (v: Raw | Receipt) => void; reject: (error: Error) => void }
  >();
  const ask = <T extends Raw | Receipt = Raw>(data: object) =>
    new Promise<T>((resolve, reject) => {
      pending.set(++seq, { resolve: (value) => resolve(value as T), reject });
      port.postMessage({ ...data, seq });
    });
  const raw = (service: string, path: string, body = new Uint8Array()) =>
    ask({ op: "query", service, path, body });
  function localEvents(_: unknown, on: Sink) {
    sink = on;
    let starting = false;
    const start = () => {
      if (starting) return;
      starting = true;
      queueMicrotask(() => {
        on.state({ status: "live", reason: "" });
        on.head(block, time);
      });
    };
    const unsubscribe = (id: number) => {
      if (subscriptions.delete(id)) port.postMessage({ op: "unsubscribe", id });
    };
    return {
      start,
      prepare: start,
      moment() {},
      register() {},
      unsubscribe,
      stop() {
        for (const id of subscriptions.keys()) unsubscribe(id);
        sink = undefined;
      },
      subscribe(
        id: number,
        service: string,
        query: string | Uint8Array,
        target?: { target: string },
      ) {
        start();
        subscriptions.set(id, service);
        void ask({
          op: "subscribe",
          id,
          service,
          path: target?.target ?? "/graphql",
          body: typeof query === "string" ? encode(query) : query,
        }).then(
          (ans) => {
            if (subscriptions.has(id)) on.answer(id, ans.block, 200, ans.body);
          },
          (e) => {
            if (subscriptions.delete(id)) on.ended(id, failure("refused", human(e)));
          },
        );
      },
    };
  }
  async function open(config: Start) {
    block = config.block;
    time = config.time;
    const { account, plugin } = config;
    const lock = JSON.parse(new TextDecoder().decode(await bytes("live.lock")));
    const mods = new Map<string, WebAssembly.Module>();
    await Promise.all(
      ["supervisor", "tokens", "nft"].map(async (name) => {
        if (name === account && plugin) return;
        const data = await bytes(name + ".wasm");
        required((await digest(data)) === lock[name]?.sha256, "Local module mismatch: " + name);
        mods.set(name, await WebAssembly.compile(data));
      }),
    );
    if (plugin) mods.set(account, await WebAssembly.compile(plugin.slice()));
    required(mods.has(account), "Missing project plugin for " + account);
    if (device) {
      const { createDeviceClient } = await import("./sdk/device-sync.mjs");
      shared = await createDeviceClient({
        app: account,
        user: config.user,
        device: config.actor,
        port: device,
        chain: config.chain,
        backend: memoryBackend(),
        async onChange(app, tables, keys) {
          try {
            await page?.sharedChanged(app, tables, keys);
            port.postMessage({ op: "changed" });
          } catch (error) {
            port.postMessage({ op: "error", error: human(error) });
          }
        },
      });
    }
    const { fixture } = config;
    const create = () =>
      openPage({
        appKeys: fixture?.pub || fixture?.decap ? fixtureDoor(account, fixture) : undefined,
        onPluginLoad: (name: string) => {
          if (device && name === account) port.postMessage({ op: "pluginLoaded" });
        },
        tables: shared?.tables,
        home: !!device,
        ...config,
        mods,
        block: () => block,
        raw,
        localEvents,
        commit: ({ actions, evidence = [] }: Commit) =>
          ask<Receipt>({
            op: "submit",
            actions: actions.map((a) => ({
              service: a.service,
              method: a.method,
              bytes: toHex(a.data),
            })),
            evidence: evidence.map((e) => ({
              service: e.verifyService,
              claim: toHex(e.claim),
              proof: toHex(e.proof),
            })),
          }).catch((e) => {
            throw Error(failure("chain", human(e)));
          }),
        log: (line: string) => port.postMessage({ op: "log", line }),
        send: (message: Reply) => {
          if (message.type === "reply") ui.postMessage({ op: "reply", ...message });
          else if (message.type === "approval") port.postMessage({ op: "page", message });
        },
        onEvent: (name: string, value: unknown) => {
          // Count the original payload only after it reached this user's page.
          events.set(++eventId, { name, value });
          ui.postMessage({ op: "event", id: eventId, name, value });
        },
      });
    if (!device) page = create();
    if (fixture?.local?.length) {
      required(
        !!shared &&
          (await shared.tables.apply(
            account,
            fixture.local.map(({ table, key, value }) => ({
              table,
              key: fromHex(key),
              value: fromHex(value),
              check: true,
              expect: null,
            })),
          )),
        "Local fixture write failed",
      );
    }
    if (background) {
      required(!!device, "Background callbacks need Home");
      background.onmessage = async ({ data: m }) => {
        try {
          if (
            !Number.isSafeInteger(m.id) ||
            typeof m.method !== "string" ||
            !(m.body instanceof Uint8Array)
          )
            throw Error("Bad host callback");
          page ??= create();
          const body = await page.peerCall(m.method, m.body);
          background.postMessage({ id: m.id, body });
        } catch (e) {
          background.postMessage({ id: m.id, error: human(e) });
        }
      };
      background.postMessage({ start: true });
    }
    seed = async () => {
      required(!!shared && !!fixture?.rows?.length && !page, "Seed only a closed app");
      required(
        await shared.tables.apply(
          account,
          fixture.rows.map(({ table, key, value }) => ({
            table,
            key: fromHex(key),
            value: fromHex(value),
            check: true,
            expect: null,
          })),
        ),
        "Fixture row already exists",
      );
    };
    closeApp = () => {
      required(!!device && !!page && active === undefined, "No idle app to close");
      page.close();
      page = undefined;
      background?.postMessage({ page: false });
      required(!subscriptions.size, "App subscriptions survived close");
    };
    // Only expose this page's call interface. Identity, session, the ledger,
    // raw queries, decisions and transaction submission stay in the worker.
    let active: number | undefined;
    ui.onmessage = async ({ data: m }) => {
      try {
        if (m.op === "ready") port.postMessage({ op: "opened" });
        else if (m.op === "error") throw Error(m.error);
        else if (m.op === "plugin") {
          required(
            Number.isSafeInteger(m.id) && m.id > 0 && typeof m.method === "string",
            "Invalid plugin call",
          );
          required(active !== undefined || !device, "No Home app request");
          page ??= create();
          background?.postMessage({ page: true });
          await page.handle({
            type: "call",
            session: config.session,
            id: m.id,
            method: m.method,
            args: m.args,
          });
        } else if (m.op === "seen") {
          const event = events.get(m.id);
          required(!!event, "Unknown event");
          events.delete(m.id);
          port.postMessage({ op: "event", ...event });
        } else if (m.op === "result") {
          required(active !== undefined && active === m.id, "Unsolicited frame result");
          background?.postMessage({ flush: true });
          port.postMessage({
            op: "page",
            message: { type: "reply", id: active, value: m.value, error: m.error },
          });
          active = undefined;
        }
      } catch (e) {
        port.postMessage({ op: "error", error: human(e) });
      }
    };
    dispatch = (request) => {
      required(active === undefined, "Overlapping steps");
      active = request.id;
      ui.postMessage({ op: "step", ...request });
    };
    ui.postMessage({ op: "start", user: config.user });
  }
  port.onmessage = async ({ data: m }) => {
    try {
      if (m.op === "init") await open(m.config);
      else if (m.op === "page") dispatch(m.request);
      else if (m.op === "closeApp" || m.op === "seed") {
        if (m.op === "closeApp") closeApp();
        else await seed();
        port.postMessage({ op: "controlled", id: m.id });
      } else if (m.op === "response") {
        const p = pending.get(m.seq);
        pending.delete(m.seq);
        if (m.error) p?.reject(Error(m.error));
        else p?.resolve(m.answer);
      } else if (m.op === "block") {
        block = m.block;
        time = m.time;
        // Count what crossed the port, including late messages for a
        // subscription the plugin dropped. A quiet plugin cannot hide a leak.
        const counts = new Map<string, number>();
        for (const { id, service, bodies } of m.groups) {
          counts.set(service, (counts.get(service) ?? 0) + bodies.length);
          if (subscriptions.get(id) === service) sink?.events(id, block, time, bodies);
        }
        sink?.head(block, time);
        port.postMessage({ op: "received", block, counts });
      } else if (m.op === "close") {
        page?.close();
        shared?.close();
        ui.close();
        port.close();
      }
    } catch (e) {
      port.postMessage({ op: "error", error: human(e) });
    }
  };
}

function stepLabel(step: Step) {
  if (step.advanceSeconds !== undefined) return "Advance chain clock by " + step.advanceSeconds + "s";
  if (step.reset) return "Clear observations";
  if (step.presented) return "Authenticated dock.peer presence";
  const actor = step.as + " · ";
  if (step.seed) return actor + "Seed shared rows";
  if (step.closeApp) return actor + "Close app, keep Home open";
  if (step.status) return actor + "Home sync";
  if (step.background) return actor + "Home WebRTC";
  if (step.shown !== undefined) return actor + (step.shown ? "Show app" : "Hide app");
  if (step.backgroundAllowed !== undefined) return actor + (step.backgroundAllowed ? "Allow background access" : "Revoke background access");
  if (step.online !== undefined) return actor + (step.online ? "Reconnect" : "Disconnect");
  if (step.introductions !== undefined) return actor + "inbound introductions";
  return actor + (step.frame ?? step.call ?? step.event ?? step.deliveries + " deliveries");
}
function expected(value: unknown, fields: Step["expect"]) {
  if (fields === null) return required(value === null, "Expected null");
  for (const [path, want] of Object.entries(fields ?? {})) {
    let got = value;
    for (const key of path === "$" ? [] : path.split(".")) {
      required(own(got, key), "Missing field " + path);
      got = (got as Record<string, unknown>)[key];
    }
    required(
      Object.is(got, want),
      path + " expected " + JSON.stringify(want) + ", got " + String(got).slice(0, 140),
    );
  }
}
type Check = { name: string; ok: boolean; error?: string };
function artifact(files: SourceFiles | undefined, path: string) {
  const wasm = files?.get(path);
  required(
    typeof path === "string" &&
      path.endsWith(".wasm") &&
      !path.startsWith("source/") &&
      !!wasm &&
      wasm.length >= 8 &&
      wasm.length <= 8 << 20,
    "Missing or invalid build output " + path,
  );
  return wasm;
}
export async function runUsers(
  script: string,
  ports: MessagePort[],
  files?: SourceFiles,
  peerControl?: MessagePort,
) {
  const s = readScenario(script);
  required(isAccountName(s.app), "Invalid test account");
  required(ports.length === s.users.length, "One worker required per user");
  const plugin = s.plugin ? artifact(files, s.plugin) : undefined;
  const run = await createRuntime();
  // Opt-in virtual chain time affects only this scenario’s ledger. Timers
  // in browser frames, WebRTC and test deadlines keep using real time.
  let clock = s.steps.some((step) => step.advanceSeconds !== undefined)
    ? Math.floor(Date.now() / 1000)
    : undefined;
  const rpc = (request: object) => {
    const response = run(
      "chain_live",
      JSON.stringify({ ...request, now: clock ?? Math.floor(Date.now() / 1000) }),
    );
    if (!response.ok) throw Error(response.error || "Chain request failed");
    return response;
  };
  const tickets = s.app === "tickets";
  let hashes: string[] | undefined;
  const names = tickets
    ? [s.app, s.app + "+1", "verify-tkt"]
    : s.services?.[s.app + "+1"]
      ? [s.app, s.app + "+1"]
      : [s.app];
  if (s.services) {
    const modules = names.map((name) => artifact(files, s.services![name]));
    run.stageServices(modules, s.app);
    hashes = await Promise.all(modules.map(digest));
  }
  const info = rpc({
    op: "boot",
    app: hashes && !tickets ? s.app : undefined,
    services: hashes,
    seed: false,
  });
  for (const [i, sha] of (hashes ?? []).entries())
    required(
      info.services.some(
        (row: { account: string; sha256: string; source: string }) =>
          row.account === names[i] && row.source === "project" && row.sha256 === sha,
      ),
      "Service mismatch: " + names[i],
    );
  let head: number = info.block;
  let notify = () => {},
    fatal = "",
    serial = 0;
  const clients = s.users.map((actor, i) => {
    const user = actorAccount(s, actor);
    required(own(info.accounts, user), "Unknown test user " + user);
    return {
      actor,
      user,
      changes: 0,
      pluginLoaded: false,
      controlled: 0,
      session: i + 1,
      port: ports[i],
      opened: false,
      synced: 0,
      received: head,
      log: "",
      subscriptions: new Map<number, { service: string; from: number }>(),
      events: new Map<string, unknown[]>(),
      deliveries: new Map<string, number>(),
      replies: new Map<number, Reply>(),
    };
  });
  const results: Check[] = [];
  required(!!peerControl === !!(s.frame || s.home), "Missing peer controls");
  type PeerStats = {
    status?: DeviceStatus;
    authenticated: number;
    presented: number;
    inbound: Record<string, number>;
  };
  let peerStats: PeerStats | undefined;
  const latestStats = () => peerStats;
  if (peerControl)
    peerControl.onmessage = ({ data }) => {
      if (data.error) fatal = data.error;
      else peerStats = data.stats;
      notify();
    };
  async function until(
    test: () => boolean,
    label: string,
    deadline = performance.now() + (peerControl ? 30000 : 12000),
  ) {
    while (!test() && !fatal) {
      const left = deadline - performance.now();
      required(
        left > 0,
        "Timed out waiting for " +
          label +
          " · " +
          clients.map((c) => c.actor + " @" + c.synced + " " + c.log).join(" / "),
      );
      await new Promise<void>((resolve) => {
        const timer = setTimeout(resolve, left);
        notify = () => {
          clearTimeout(timer);
          resolve();
        };
      });
    }
    if (fatal) throw Error(fatal);
  }
  // The same operation takes the snapshot and records its watermark. There
  // is no await between them, or between committing and routing a block.
  function distribute(r: { block: number; clock: number; events: WireEvent[] }) {
    head = r.block;
    for (const c of clients) {
      const groups = [];
      for (const [id, sub] of c.subscriptions) {
        if (head <= sub.from) continue;
        const bodies = r.events
          .filter((e) => visibleTo(e, c.user, sub.service))
          .map((e) => fromHex(e.bytes));
        if (!bodies.length) continue;
        groups.push({ id, service: sub.service, bodies });
      }
      // No unauthorized payloads, audience lists, transaction trace or
      // cross-user balances ever cross the client's port. Everyone gets head.
      c.port.postMessage({ op: "block", block: head, time: r.clock, groups });
    }
  }
  try {
    for (const c of clients) {
      const { user, session, port } = c;
      port.onmessage = ({ data: m }) => {
        try {
          if (m.op === "opened") c.opened = true;
          if (m.op === "changed") c.changes++;
          if (m.op === "controlled") {
            c.controlled = m.id;
            c.pluginLoaded = false;
          }
          if (m.op === "pluginLoaded") c.pluginLoaded = true;
          if (m.op === "error") throw Error(m.error);
          if (m.op === "log") c.log = String(m.line).slice(0, 250);
          if (m.op === "received") {
            required(m.block > c.received && m.block <= head, "Unexpected delivery watermark");
            c.received = m.block;
            for (const [service, n] of m.counts)
              c.deliveries.set(service, (c.deliveries.get(service) ?? 0) + n);
          }
          if (m.op === "event") {
            const items = c.events.get(m.name) ?? [];
            items.push(m.value);
            c.events.set(m.name, items);
            if (s.sync && m.name === s.sync && Number.isSafeInteger(m.value?.block))
              c.synced = Math.max(c.synced, Math.min(head, m.value.block));
          }
          if (m.op === "page") {
            const p = m.message;
            if (p.type === "reply") c.replies.set(p.id, p);
            if (p.type === "approval") throw Error("Scenario needs an approval decision");
          }
          if (m.op === "unsubscribe") c.subscriptions.delete(m.id);
          if (m.op === "query" || m.op === "subscribe") {
            const r = rpc({
              op: "query",
              user,
              service: m.service,
              path: m.path,
              body: toHex(m.body),
            });
            required(r.status === 200, m.service + " " + m.path + " (" + r.status + ")");
            if (m.op === "subscribe")
              c.subscriptions.set(m.id, { service: m.service, from: r.block });
            port.postMessage({
              op: "response",
              seq: m.seq,
              answer: { body: fromHex(r.body), block: r.block },
            });
          }
          if (m.op === "submit") {
            const r = rpc({ op: "submit", user, actions: m.actions, evidence: m.evidence });
            distribute(r);
            port.postMessage({
              op: "response",
              seq: m.seq,
              answer: { id: r.id, block: head, floor: head },
            });
          }
        } catch (e) {
          if (m.seq) port.postMessage({ op: "response", seq: m.seq, error: human(e) });
          else fatal = c.actor + " · " + human(e);
        }
        notify();
      };
      port.postMessage({
        op: "init",
        config: {
          account: s.app,
          transport: s.transport,
          bytes: s.bytes,
          actor: c.actor,
          fixture: s.fixtures && own(s.fixtures, c.actor) ? s.fixtures[c.actor] : undefined,
          user,
          session,
          chain: info.chainId,
          plugin,
          block: head,
          time: info.clock,
          verifiers: tickets ? ["verify-tkt"] : [],
        },
      });
    }
    await until(() => clients.every((c) => c.opened), "client workers");
    const sync = async () => {
      await until(
        () => clients.every((c) => c.received === head),
        "all clients to receive block " + head,
      );
      if (s.sync)
        await until(() => clients.every((c) => c.synced >= head), s.sync + " at block " + head);
    };
    await sync();
    let baseline: Record<string, number> = {};
    const observePeers = async (label: string, ready = false, device?: Step) => {
      peerStats = undefined;
      peerControl!.postMessage({ ready, device });
      await until(() => !!latestStats(), label);
      return latestStats()!;
    };
    for (const step of s.steps) {
      const label = stepLabel(step);
      let name = label;
      try {
        if (step.advanceSeconds !== undefined) {
          clock = clock! + step.advanceSeconds;
        } else if (step.background) {
          await observePeers(label, false, step);
          name +=
            " · " +
            Object.entries(step.background)
              .map(([k, v]) => k + " = " + v)
              .join(", ");
        } else if (step.status || step.online !== undefined || step.shown !== undefined || step.backgroundAllowed !== undefined) {
          const stats = await observePeers(label, false, step);
          if (step.status) {
            const client = clients.find((client) => client.actor === step.as)!;
            expected({ ...stats.status, pluginLoaded: client.pluginLoaded }, step.status);
            name +=
              " · " +
              Object.entries(step.status)
                .map(([k, v]) => k + " = " + v)
                .join(", ");
          }
        } else if (step.presented || step.introductions !== undefined) {
          const stats = await observePeers(label, step.presented);
          if (step.presented) {
            required(
              stats.authenticated === clients.length && stats.presented === clients.length,
              "Some clients did not present",
            );
            name += " × " + clients.length;
          } else {
            const count = stats.inbound[step.as!] - (baseline[step.as!] ?? 0);
            required(
              count === step.introductions,
              "Expected " + step.introductions + ", got " + count,
            );
            name += " × " + count;
          }
        } else if (step.reset === true) {
          if (peerControl) baseline = (await observePeers(label)).inbound;
          for (const c of clients) {
            c.events.clear();
            c.deliveries.clear();
          }
        } else {
          const c = clients.find((v) => v.actor === step.as);
          required(!!c, "Unknown actor " + step.as);
          if (step.closeApp || step.seed) {
            const id = ++serial;
            c.port.postMessage({ op: step.seed ? "seed" : "closeApp", id });
            await until(() => c.controlled === id, label);
          } else if (step.call || step.frame) {
            const before = head,
              deadline = performance.now() + 30000;
            for (;;) {
              const id = ++serial,
                revision = c.changes;
              c.port.postMessage({
                op: "page",
                request: {
                  type: "call",
                  id,
                  frame: step.frame,
                  method: step.call,
                  args: step.args ?? {},
                },
              });
              await until(() => c.replies.has(id), label, deadline);
              const reply = c.replies.get(id)!;
              c.replies.delete(id);
              if (step.reject) {
                required(
                  !!reply.error && reply.error.includes(step.reject),
                  "Expected refusal " + step.reject + ", got " + (reply.error ?? "success"),
                );
                required(head === before, "A refused call committed a transaction");
                name += " refused";
              } else {
                if (reply.error) throw Error(reply.error);
                try {
                  expected(reply.value, step.expect);
                } catch (error) {
                  // A waiting probe is retried only after a real remote
                  // change, never on a timer or after a chain mutation.
                  if (!step.wait || head !== before) throw error;
                  await until(() => c.changes > revision, label + " · " + human(error), deadline);
                  continue;
                }
              }
              break;
            }
            await sync();
            if (head > before) name += " · block " + head;
          } else {
            if (step.event && step.count! > 0 && !s.sync)
              await until(() => (c.events.get(step.event!)?.length ?? 0) >= step.count!, label);
            const items = c.events.get(step.event ?? "") ?? [];
            const count = step.event
              ? items.length
              : (c.deliveries.get(step.deliveries ?? "") ?? 0);
            required(
              !!(step.event || step.deliveries) && count === step.count,
              "Expected " + step.count + ", got " + count,
            );
            expected(items.at(-1), step.expect);
            name += " × " + count;
          }
        }
        if (step.expect === null) name += " · null";
        else if (step.expect)
          name +=
            " · " +
            Object.entries(step.expect)
              .map(
                ([k, v]) =>
                  k +
                  " = " +
                  (typeof v === "string" && v.length > 100
                    ? v.length + " characters verified"
                    : String(v)),
              )
              .join(", ");
        results.push({ name, ok: true });
      } catch (e) {
        results.push({ name, ok: false, error: human(e) });
        break;
      }
    }
  } finally {
    peerControl?.close();
    for (const p of ports) {
      p.postMessage({ op: "close" });
      p.close();
    }
  }
  return { results };
}
