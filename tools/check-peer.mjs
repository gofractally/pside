#!/usr/bin/env node
// node tools/check-peer.mjs /path/to/assembled/ide [path/to/chat/site/message-schema]
// Uses the trusted SDK and installed Playwright engines exclusively. No chain,
// login, app process, network provider or externally hosted assets required.
import { createRequire } from "node:module";
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { brotliDecompressSync } from "node:zlib";
if (!process.argv[2]) throw Error("Pass the path of an assembled PsiDE SDK.");
const root = resolve(process.argv[2]);
const modules = createRequire(join(root, "package.json"));
const browsers = modules(process.env.PLAYWRIGHT_CORE || "playwright-core");
const source = process.argv[3] ? await readFile(process.argv[3]) : null;
const results = {};
async function asset(path) {
  try {
    return await readFile(path);
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
    return brotliDecompressSync(await readFile(path + ".br"));
  }
}
async function exercise(
  { createPeerIntro, createDeviceIntro, createIntroAuthority, MessageEnvelope, ticketWhose, createPeerDock },
  schema,
) {
  const checks = [];
  function check(value, label) {
    if (!value) throw Error(label);
    checks.push(label);
  }
  const rejects = async (f, code) => {
    try {
      await f();
    } catch (e) {
      check(
        code instanceof RegExp ? code.test(e.message) : code === e.code,
        "reject " + code,
      );
      return;
    }
    throw Error("Expected rejection " + code);
  };
  const key = () =>
    crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, false, [
      "sign",
      "verify",
    ]);
  const aliceKey = await key(),
    bobKey = await key();
  let time = 1;
  const authority = createIntroAuthority(
    new Map([
      ["alice", aliceKey.publicKey],
      ["bob", bobKey.publicKey],
    ]),
    () => time,
  );
  check(!aliceKey.privateKey.extractable, "private signer nonextractable");
  await rejects(() => authority.ticket("alice", bobKey.privateKey), /proof rejected/);
  await rejects(
    () => authority.ticket("alice", aliceKey.privateKey, "https://other.invalid"),
    /provider/,
  );
  const request = await authority.ticket("alice", aliceKey.privateKey);
  const url = request.socket + "?ticket=" + request.ticket;
  check(authority.redeem(url) === "alice", "signed session");
  await rejects(() => authority.redeem(url), /expired peer ticket/);
  const expired = await authority.ticket("bob", bobKey.privateKey);
  time += 30001;
  await rejects(
    () => authority.redeem(expired.socket + "?ticket=" + expired.ticket),
    /expired peer ticket/,
  );
  const closed = await authority.ticket("alice", aliceKey.privateKey);
  authority.close();
  await rejects(
    () => authority.redeem(closed.socket + "?ticket=" + closed.ticket),
    /expired peer ticket/,
  );
  check(
    !ticketWhose("chat", { app: "chat" }, "bob", { as: "bob" }, () => "").ok,
    "Supervisor blocks direct app ticket",
  );
  check(
    !ticketWhose("home", { app: "home" }, "alice", { as: "bob" }, () => "").ok,
    "Supervisor blocks account change",
  );
  const users = ["alice", "bob", "carol"];
  await rejects(() => createPeerIntro({ users, app: "other", schema }), /message-schema/);
  await rejects(
    () => createPeerIntro({ users: ["alice", "alice"], app: "chat", schema }),
    /duplicate/,
  );
  const lab = await createPeerIntro({
    users,
    app: "chat",
    schema,
    contacts: { alice: ["bob"], bob: ["alice"] },
  });
  const channels = [],
    pages = [],
    payload = (type = "mail", sealed = true, id = null, app = "chat") =>
      MessageEnvelope.encodeChecked({
        app,
        type,
        sealed,
        id,
        version: 1,
        body: new Uint8Array([14, 16, 10]),
      });
  function actor(name) {
    const { port1, port2 } = new MessageChannel();
    const messages = [];
    channels.push(port1, port2);
    const page = lab.bind(name, (data) => port1.postMessage(data));
    pages.push(page);
    port1.onmessage = (event) => page.from(event.data);
    const peer = createPeerDock(port2);
    peer.onMessage((x) => messages.push(x));
    return { peer, messages, page };
  }
  const until = async (f) => {
    const until = performance.now() + 3000;
    while (!f()) {
      if (performance.now() > until) throw Error("Timeout: " + JSON.stringify(lab.stats()));
      await new Promise((resolve) => setTimeout(resolve, 2));
    }
  };
  try {
    const a = actor("alice"),
      b = actor("bob"),
      c = actor("carol");
    await rejects(() => lab.bind("unknown", () => {}), /Unknown peer page/);
    await Promise.all([
      a.peer.present(),
      b.peer.present(),
      c.peer.present(),
      lab.ready(4000),
    ]);
    const ia = await a.peer.instance(),
      ib = await b.peer.instance();
    check(
      lab.stats().authenticated === 3 && lab.stats().presented === 3,
      "three signed sessions presented",
    );
    check(ia !== ib && /^[0-9a-f]{16}$/.test(ia), "distinct socket identities");
    check(await a.peer.isPresent("bob"), "mutual contact answers");
    check(
      await a.peer.iceServers().then((x) => !x.stun.length && !x.turn.length),
      "no STUN or TURN",
    );
    // Page-provided FROM fields and page-supplied app labels must be ignored.
    a.page.from({
      dock: 1,
      type: "peer",
      op: "send",
      account: "bob",
      id: 909,
      from: "carol",
      app: "other",
      sender: ib,
      data: payload(),
    });
    await until(() => b.messages.length === 1);
    check(
      b.messages[0].from === "alice" && b.messages[0].instance === ia,
      "sender and instance come from authenticated socket",
    );
    check(
      lab.stats().inbound.carol === 0 && c.messages.length === 0,
      "Carol receives nothing from Alice to Bob",
    );
    await rejects(() => a.peer.send("bob", new Uint8Array([1, 2, 3])), "bad-envelope");
    await rejects(
      () => a.peer.send("bob", payload("mail", true, null, "other")),
      "bad-envelope",
    );
    await rejects(() => a.peer.send("bob", payload("mail", false)), "unknown-type");
    await rejects(() => a.peer.send("bob", payload("unknown", true)), "unknown-type");
    await rejects(() => a.peer.send("bob", new Uint8Array(4097)), "too-large");
    await rejects(() => a.peer.send("bob", payload(), ia), "no-instance");
    await rejects(
      () => a.peer.send("bob", payload("welcome", false, 777n), ib),
      "unsolicited-reply",
    );
    const request = a.peer.call("bob", payload("knock", false, 999n), {
      instance: ib,
      onReply() {
        request.close();
      },
    });
    await until(() => b.messages.length === 2);
    await b.peer.send("alice", payload("welcome", false, 999n), ia);
    const replies = await request.replies;
    check(
      replies.length === 1 && replies[0].from === "bob" && replies[0].instance === ib,
      "paired PSSZ reply",
    );
    await rejects(
      () => b.peer.send("alice", payload("welcome", false, 999n), ia),
      "unsolicited-reply",
    );
    check(
      lab.stats().inbound.alice === 1 &&
        lab.stats().inbound.bob === 2 &&
        lab.stats().inbound.carol === 0,
      "counts include paired replies and exclude refused payloads",
    );
    for (let i = 0; i < 4; i++) await a.peer.send("carol", payload());
    await until(() => c.messages.length === 3);
    check(lab.stats().inbound.carol === 3, "non-contact request quota");
    await c.peer.send("alice", payload());
    await a.peer.send("carol", payload());
    await until(() => c.messages.length === 4);
    check(lab.stats().inbound.carol === 4, "answer after a noncontact responds");
    b.page.close();
    check(
      !b.page.from({ dock: 1, type: "peer", op: "present", id: 1 }),
      "closed page cannot rejoin",
    );
    await a.peer.send("bob", payload());
    check(lab.stats().inbound.bob === 2, "unaddressed presence remains private");
    await rejects(() => a.peer.send("bob", payload(), ib), "no-instance");
    const burst = await Promise.allSettled(
      Array.from({ length: 25 }, () => a.peer.send("nobody", payload())),
    );
    check(
      burst.some((x) => x.status === "rejected" && x.reason.code === "rate"),
      "account burst is limited",
    );
    check(
      !burst.some((x) => x.status === "rejected" && x.reason.code !== "rate"),
      "unknown account status remains private",
    );
    await c.peer.send("alice", payload());
    check(lab.stats().inbound.bob === 2, "separate account allowance");
    const original = lab.stats();
    check(
      original.types.mail > 0 && original.wireBytesIn > 0 && original.wireBytesOut > 0,
      "PSSZ counters",
    );
    lab.close();
    check(
      lab.stats().active === 0 && lab.stats().presented === 0,
      "teardown closed all sessions",
    );
    await rejects(() => lab.ready(), /closed/);
    // Three devices of one account exercise both forms of XIntro addressing.
    // A different account must see nothing even with an active listener.
    const devices = await createDeviceIntro({
      mac: "alice",
      phone: "alice",
      tablet: "alice",
      carol: "carol",
    });
    try {
      const got = { mac: [], phone: [], tablet: [], carol: [] };
      const listen = (actor) =>
        devices.openIntro(actor, (instance, data) =>
          got[actor].push({ instance, data }),
        );
      await rejects(() => listen("alice"), /Unknown peer device/);
      const [mac, phone, tablet, carol] = await Promise.all(
        Object.keys(got).map(listen),
      );
      await rejects(() => listen("mac"), /already connected/);
      check(
        new Set([mac, phone, tablet, carol].map((item) => item.instance))
          .size === 4,
        "distinct simultaneous device identities",
      );
      await mac.send(new Uint8Array([1, 2, 3]));
      await until(() => got.phone.length === 1 && got.tablet.length === 1);
      check(
        got.phone[0].instance === mac.instance &&
          got.tablet[0].instance === mac.instance,
        "broadcast to sibling devices only",
      );
      check(
        got.phone[0].data[2] === 3 &&
          got.phone[0].data.buffer !== got.tablet[0].data.buffer,
        "independent byte payloads",
      );
      await tablet.send(new Uint8Array([7]), phone.instance);
      await until(() => got.phone.length === 2);
      check(
        got.phone[1].instance === tablet.instance && got.phone[1].data[0] === 7,
        "target one sibling",
      );
      check(
        got.mac.length === 0 &&
          got.tablet.length === 1 &&
          got.carol.length === 0,
        "no echo, duplicate or cross-account notification",
      );
      await rejects(
        () => carol.send(new Uint8Array([5]), phone.instance),
        /no-instance/,
      );
      await rejects(
        () => phone.send(new Uint8Array([6]), carol.instance),
        /no-instance/,
      );
      phone.close();
      await rejects(
        () => mac.send(new Uint8Array([9]), phone.instance),
        /no-instance/,
      );
      const fresh = await listen("phone");
      check(
        fresh.instance !== phone.instance,
        "reconnect changes ephemeral identity",
      );
      await rejects(
        () => mac.send(new Uint8Array([9]), phone.instance),
        /no-instance/,
      );
      await mac.send(new Uint8Array([10]), fresh.instance);
      await until(() => got.phone.length === 3);
      check(
        got.phone[2].data[0] === 10 &&
          got.carol.length === 0 &&
          devices.stats().inbound.carol === 0,
        "Carol receives zero introductions",
      );
      await carol.send(new Uint8Array([23]));
      check(
        devices.stats().delivered === 4,
        "absent sibling fanout discloses no presence",
      );
      const throttled = await Promise.allSettled(
        Array.from({ length: 24 }, (_, i) =>
          (i % 2 === 0 ? mac : fresh).send(
            new Uint8Array([i]),
            tablet.instance,
          ),
        ),
      );
      const refused = throttled.filter((r) => r.status === "rejected");
      check(
        refused.length > 0 && refused.every((r) => r.reason.message === "rate"),
        "all sibling sockets share one account rate limit",
      );
      devices.close();
      check(devices.stats().active === 0, "device teardown closes sockets");
    } finally {
      devices.close();
    }
    return { passed: checks.length, checks, stats: original };
  } finally {
    lab.close();
    for (const port of channels) port.close();
  }
}

const server = createServer(async (req, res) => {
  if (req.url === "/") {
    res.setHeader("content-type", "text/html");
    res.end("<!doctype html><title>Private provider test</title>");
    return;
  }
  try {
    if (
      !/^\/(?:(?:peer-home|peer-intro|peer-dock|check|sdk\/account-codec)\.mjs|sdk\/pql\/[a-z0-9-]+\.js)$/.test(
        req.url,
      )
    )
      throw Error("denied");
    const data =
      req.url === "/check.mjs"
        ? "export " + exercise.toString()
        : await asset(join(root, req.url));
    res.setHeader("content-type", "application/javascript");
    res.end(data);
  } catch {
    res.writeHead(404);
    res.end();
  }
});
await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
const url = "http://127.0.0.1:" + server.address().port + "/";
try {
  for (const engine of ["chromium", "webkit"]) {
    const browser = await browsers[engine].launch({
      headless: true,
      ...(engine === "chromium" ? { chromiumSandbox: true } : {}),
    });
    try {
      const context = await browser.newContext({ serviceWorkers: "block" });
      await context.route("**/*", (route) =>
        route.request().url().startsWith(url) ? route.continue() : route.abort(),
      );
      const page = await context.newPage();
      page.on("pageerror", (e) => console.error(e));
      await page.goto(url);
      const report = await page.evaluate(
        async (bytes) => {
          const { exercise } = await import("./check.mjs");
          const { createPeerIntro, createDeviceIntro, createIntroAuthority } =
            await import("./peer-intro.mjs");
          const { createPeerDock } = await import("./peer-dock.mjs");
          const { MessageEnvelope, MessageSchema, ticketWhose } =
            await import("./peer-home.mjs");
          // A routing fixture only. Its bodies stay opaque to Home.
          const schema = bytes
            ? new Uint8Array(bytes)
            : MessageSchema.encodeChecked({
                app: "chat",
                version: 1,
                messages: ["mail", "knock", "welcome"].map((name) => ({
                  name,
                  sealed: name === "mail",
                  inside: "",
                  schema: new Uint8Array(),
                })),
                calls: [{ name: "knock", request: "knock", reply: "welcome" }],
              });
          const report = await exercise(
            {
              createPeerIntro,
              createDeviceIntro,
              createIntroAuthority,
              MessageEnvelope,
              ticketWhose,
              createPeerDock,
            },
            schema,
          );
          const lab = await createPeerIntro({
            app: "chat",
            schema,
            users: ["alice", "bob"],
            contacts: { bob: ["alice"] },
          });
          const ports = [],
            frames = [];
          try {
            const received = new Promise((resolve, reject) => {
              const timer = setTimeout(() => reject(Error("isolation timeout")), 3000);
              window.addEventListener("message", (e) => {
                if (e.source !== frames[1]?.contentWindow || !e.data?.received) return;
                clearTimeout(timer);
                resolve(e.data);
              });
            });
            for (const name of ["alice", "bob"]) {
              const frame = document.createElement("iframe");
              const { port1, port2 } = new MessageChannel();
              ports.push(port1);
              frames.push(frame);
              frame.setAttribute("sandbox", "allow-scripts");
              frame.srcdoc =
                "<script>const createPeerDock=" +
                createPeerDock.toString() +
                ';addEventListener("message",event=>{if(event.source!==parent||event.ports.length!==1)return;const peer=createPeerDock(event.ports[0]);peer.onMessage(({from,instance,data})=>parent.postMessage({received:true,from,instance,size:data.length},"*"));peer.present();addEventListener("message",e=>{if(e.source===parent&&e.data?.framesReady)peer.send("bob",e.data.framesReady)})},{once:true});</script>';
              const page = lab.bind(name, (data) => port1.postMessage(data));
              port1.onmessage = (e) => page.from(e.data);
              const load = new Promise((resolve) => (frame.onload = resolve));
              document.body.append(frame);
              await load;
              frame.contentWindow.postMessage({ start: true }, "*", [port2]);
            }
            await lab.ready(2000);
            frames[0].contentWindow.postMessage(
              {
                framesReady: MessageEnvelope.encodeChecked({
                  app: "chat",
                  type: "mail",
                  version: 1,
                  sealed: true,
                  body: new Uint8Array([1]),
                  id: null,
                }),
              },
              "*",
            );
            const message = await received;
            if (
              message.from !== "alice" ||
              message.size !== 30 ||
              lab.stats().inbound.bob !== 1
            )
              throw Error("invalid frame message " + JSON.stringify(message));
            report.frames = lab.stats();
            return report;
          } finally {
            lab.close();
            for (const frame of frames) frame.remove();
            for (const port of ports) port.close();
          }
        },
        source ? Array.from(source) : null,
      );
      results[engine] = { version: browser.version(), ...report };
    } finally {
      await browser.close();
    }
  }
} finally {
  server.close();
}
console.log(JSON.stringify(results, null, 2));
