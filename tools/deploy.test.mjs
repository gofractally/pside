// PSIDE_SDK=/path/to/PsiDE node --test tools/deploy.test.mjs
// Uses only the SDK's readers. No chain, signing material or network.
import { after, test } from "node:test";
import assert from "node:assert/strict";
import {
  copyFile,
  mkdir,
  mkdtemp,
  readFile,
  rm,
  symlink,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

const tmp = await mkdtemp(join(tmpdir(), "pside-deploy-"));
after(() => rm(tmp, { recursive: true, force: true }));
// A source checkout keeps the SDK outside the project.
const sdk = process.env.PSIDE_SDK || resolve(import.meta.dirname, "../ui");
await symlink(join(resolve(sdk), "sdk"), join(tmp, "sdk"), "junction");
for (const name of [
  "deploy",
  "publish",
  "schema",
  "files",
  "interface-project",
  "interface-compat",
  "interface-bindings",
]) {
  await copyFile(
    new URL("../ui/" + name + ".mjs", import.meta.url),
    join(tmp, name + ".mjs"),
  );
}
await copyFile(join(sdk, "build-profiles.mjs"), join(tmp, "build-profiles.mjs"));
const { deploy, deployedCodeHash } = await import(
  pathToFileURL(join(tmp, "deploy.mjs"))
);

test("stored code matches next's psibase::app_deploy::deployed_code_hash across block boundaries", () => {
  for (const [size, expected] of [
    [0, "67586e98fad27da0b9968bc039a1ef34c939b9b8e523a8bef89d478608c5ecf6"],
    [1, "3fc9ce7f186bc6f464d2ffc1690c4ff12c00437f0191aac07158beb6be3341af"],
    [65535, "888c2610341af18ce1d70be5d687f37ab5fd2f3ad52edaedf66d030fa7d185de"],
    [65536, "2802b222db753ab0801a18e414643752acd22a3fec3ae2dd66c943206d814093"],
    [65537, "094f8d35b35b99ac36862f26ca941c33c6ed0bf90d4b0d2c825ac72c356313bd"],
    [
      131072,
      "7ea6507c9c7fecd5321a42a3c7ef56e1c320321304d2d2e0b030c41cd9de61e3",
    ],
    [
      131073,
      "aba98f5999a72397c7a2a6e9c8574087c9c768609457e08bb720abbbbf61b68f",
    ],
  ])
    assert.equal(deployedCodeHash(Buffer.alloc(size, 42)), expected);
});

const { embedSchemas } = await import(pathToFileURL(join(tmp, "schema.mjs")));
const cid = "bafybeibkfivcukrkfivcukrkfivcukrkfivcukrkfivcukrkfivcukrkfi";
const wasm = Buffer.from([0, 97, 115, 109, 1, 0, 0, 0]);
const profile = {
  name: "Store",
  summary: "Shop with friends",
  category: "games",
};

async function fixture(n, options = {}) {
  const dir = await mkdtemp(join(tmp, "case-"));
  const root = join(dir, "release");
  const out = join(dir, "calls");
  const psibase = join(dir, "psibase");
  await mkdir(join(root, "site"), { recursive: true });
  await writeFile(join(root, "site/index.html"), "hello");
  if (options.profile !== false) await writeFile(
    join(root, "profile.json"),
    JSON.stringify(options.profile ?? profile),
  );
  const code = {};
  if (n) await mkdir(join(root, "server"));
  if (options.units) {
    await mkdir(join(root, "source"));
    await mkdir(join(root, "schema"));
    const units = ["service", "query"].slice(0, n).map(role => ({ role }));
    await writeFile(join(root, "source/pside.json"), JSON.stringify({ format: "units-v1", units }));
  }
  for (let i = 0; i < n; i++) {
    if (options.units) {
      const service = i ? "alice+1" : "alice";
      const schema = { service, types: {}, actions: i || options.self ? { serveSys:{} } : {} };
      const server = i ? null : n === 2 ? "alice+1" : options.self ? "alice" : null;
      const record = Buffer.from(JSON.stringify({flags:[], server, schema}));
      const code = embedSchemas(wasm, new Map([["service.schema.json", record]]));
      await writeFile(join(root, "server/" + service + ".wasm"), code);
      await writeFile(join(root, "schema/alice" + (i ? "-rpc" : "") + ".json"), record);
      continue;
    }
    const stem = "server/" + (i ? "query" : "service");
    code[stem + ".wasm"] = i ? "+1" : "";
    await writeFile(join(root, stem + ".wasm"), wasm);
    await writeFile(
      join(root, stem + ".schema.json"),
      JSON.stringify({
        service: i ? "alice+1" : "alice",
        types: {},
        actions: i ? { serveSys: {} } : {},
      }),
    );
  }
  await writeFile(
    join(root, "psibase.json"),
    JSON.stringify(options.units ? {account:"alice"} : {account:"alice", code}),
  );
  const opts = { account: "alice", node: "https://local.test", psibase };
  const plan = await deploy(root, opts);
  // Exercise the executable boundary. Log only generated test arguments.
  await writeFile(
    psibase,
    [
      "#!/usr/bin/env node",
      "const fs = require('node:fs');",
      "const args = process.argv.slice(2);",
      "const output = " + JSON.stringify(out) + ";",
      "const input = fs.readFileSync(0, 'utf8');",
      "fs.appendFileSync(output, JSON.stringify({args, input}) + '\\n');",
      "if (args[0] === 'push') {",
      options.fail
        ? "console.log('sensitive diagnostic'); process.exit(1);"
        : "process.exit(0);",
      "}",
      "console.log(args.at(-1) + " +
        JSON.stringify(
          ": " +
            plan.files +
            " files, " +
            plan.bytes +
            " bytes, folder id " +
            (options.cid ?? cid),
        ) +
        ");",
      "console.log(" +
        JSON.stringify(
          options.receipt ?? "Uploaded. alice/release is now folder " + cid,
        ) +
        ");",
      options.edit
        ? "fs.writeFileSync(args.at(-1) + '/site/index.html', 'other');"
        : "",
    ].join("\n"),
    { mode: 0o700 },
  );
  const calls = async () =>
    (await readFile(out, "utf8"))
      .trim()
      .split("\n")
      .map((line) => JSON.parse(line));
  const run = (extra) => deploy(root, { ...opts, dryRun: false, ...extra });
  return { calls, out, plan, run, root };
}

test("dry run and invalid inputs never start a child", async () => {
  const { out, plan, run, root } = await fixture(2, {
    profile: { ...profile, category: "unknown" },
  });
  assert.equal(plan.dryRun, true);
  assert.equal(plan.services[0].codeHash, deployedCodeHash(wasm));
  await assert.rejects(run({ list: true }), /category/);
  await assert.rejects(run({ list: "false" }), /boolean/);
  await assert.rejects(run({ folder: "site" }), /separate/);
  await assert.rejects(run({ sign: join(root, "profile.json") }), /outside/);
  await assert.rejects(
    run({ node: "https://user:secret@localhost/" }),
    /credentials/,
  );
  await assert.rejects(readFile(out), { code: "ENOENT" });
});

for (const n of [0, 1, 2]) {
  for (const list of [false, true]) {
    test(
      n +
        " modules, listing " +
        list +
        " — one signed transaction after staging",
      async () => {
        const { calls, run } = await fixture(n);
        const result = await run({ list });
        const log = await calls();
        assert.deepEqual(
          log.map(({ args }) => args[0]),
          ["files", "push"],
        );
        assert.equal(log[0].args[1], "upload");
        assert.equal(log[1].args.at(-1), "-");
        const actions = JSON.parse(log[1].input);
        const steps = [
          ...(n === 2
            ? [
                "accounts.preapproveAcc",
                "auth-delg.newAccount",
                "http.registerServer",
              ]
            : []),
          ...Array(n).fill("setcode.authCode"),
          ...(n ? ["ipfs.deploy", "packages.setSchema"] : []),
          ...(n === 2 ? ["auth-delg.actAs"] : []),
          "setcode.setEntry",
          "ipfs.setPathIf",
          "ipfs.deploy",
          "ipfs.followEntry",
          ...(list ? ["appstore.list"] : []),
        ];
        assert.deepEqual(result.steps, ["upload", ...steps]);
        assert.deepEqual(
          actions.map((a) => a.service + "." + a.method),
          steps,
        );
        assert.ok(actions.every((a) => a.sender === "alice"));
        const data = (method) => actions.find((a) => a.method === method).data;
        if (n) {
          assert.equal(data("authCode").codeHash, deployedCodeHash(wasm));
          assert.equal(data("deploy").site, false);
        }
        if (n === 2) {
          assert.deepEqual(data("actAs"), {
            account: "alice+1",
            actions: [
              {
                sender: "alice+1",
                service: "packages",
                method: "setSchema",
                data: {
                  schema: {
                    service: "alice+1",
                    types: {},
                    actions: { serveSys: {} },
                  },
                },
              },
            ],
          });
        }
        assert.deepEqual(data("setEntry"), {
          account: "alice",
          kind: 1,
          hash: "2a".repeat(32),
        });
        assert.deepEqual(data("setPathIf"), {
          path: "/release",
          id: cid,
          was: cid,
        });
        assert.deepEqual(actions.at(list ? -3 : -2).data, {
          folder: "/release",
          code: [],
          site: true,
        });
        assert.deepEqual(data("followEntry"), { account: "alice" });
        if (list)
          assert.deepEqual(data("list"), {
            folder: "/site",
            name: "Store",
            line: profile.summary,
            category: "games",
          });
      },
    );
  }
}

test("bad local CID, changed receipt, equal-sized edit or stale dependencies stop after upload", async () => {
  for (const input of [
    { cid: cid.slice(0, -1) + "b" },
    { cid: "bafybei" + "a".repeat(52) },
    { receipt: "wrong target" },
    { edit: true },
    { stale: true },
  ]) {
    const { calls, run } = await fixture(1, input);
    await assert.rejects(
      run(
        input.stale
          ? {
              beforeRelease: () => {
                throw Error("stale");
              },
            }
          : {},
      ),
      /CID|zero entry|confirm|changed|stale/,
    );
    assert.equal((await calls()).length, 1);
  }
});

test("listing rejection does not retry without the listing or echo subprocess output", async () => {
  const { calls, run } = await fixture(2, { fail: true });
  await assert.rejects(
    run({ list: true }),
    (error) =>
      /remains staged/.test(error.message) && !/sensitive/.test(error.message),
  );
  const log = await calls();
  assert.equal(log.length, 2);
  assert.equal(JSON.parse(log[1].input).at(-1).method, "list");
});

test("deployment client declarations preserve fixed CID byte counts", async () => {
  await copyFile(
    new URL("../ui/client-schema.mjs", import.meta.url),
    join(tmp, "client-schema.mjs"),
  );
  const { pssz } = await import(pathToFileURL(join(tmp, "client-schema.mjs")));
  const { clientTypes } = await import("../ui/typed-interfaces.mjs");
  const description = (len) =>
    pssz(
      {
        types: [],
        interfaces: [
          {
            name: "files",
            funcs: [
              {
                name: "publish",
                params: [
                  {
                    name: "id",
                    type: {
                      value: {
                        Custom: {
                          id: "hex",
                          type: {
                            value: {
                              Array: {
                                len,
                                type: {
                                  value: { Int: { isSigned: false, bits: 8 } },
                                },
                              },
                            },
                          },
                        },
                      },
                    },
                  },
                ],
              },
            ],
          },
        ],
      },
      new Map(),
    );
  const api = description("36");
  assert.equal(api.methods[0].args[0].type, "[u8; 36]");
  assert.match(clientTypes(api), /readonly length: 36/);
  for (const len of [null, -1, 3.5, "36] | unknown", "18446744073709551615"])
    assert.throws(() => description(len), /array length/);
});

test("Home sends the listing once and reports an unsuccessful commit as a failure", async () => {
  const { publishWithHome } = await import(
    pathToFileURL(join(tmp, "publish.mjs"))
  );
  const { fingerprint } = await import(pathToFileURL(join(tmp, "files.mjs")));
  const utf8 = (value) => new TextEncoder().encode(value);
  const files = new Map([
    ["psibase.json", utf8('{"account":"shop"}')],
    [
      "profile.json",
      utf8('{"name":"Shop","summary":"Test store","category":"tools"}'),
    ],
    ["site/index.html", utf8("test release")],
  ]);
  const result = { account: "shop", files, hash: await fingerprint(files) };
  const calls = [];
  const plugin = {
    state: () => ({ user: "shop" }),
    async callAs(user, method, args) {
      calls.push({ user, method, args });
      if (method === "publishListing") throw Error("listing rejected");
    },
  };
  await assert.rejects(
    publishWithHome(plugin, result, { current: () => true, list: true }),
    /listing rejected/,
  );
  assert.deepEqual(
    calls.map((c) => c.method),
    ["stage", "stage", "stage", "publishListing"],
  );
  assert.ok(
    calls.every((c) => c.user === "shop" && c.args.name === "r-" + result.hash),
  );
  assert.equal(calls.at(-1).args.title, "Shop");
});

test("an unlisted release needs no store profile, including on the CLI", async () => {
  const { run, calls } = await fixture(1, { profile: false });
  await assert.rejects(run({ list: true }), /Missing profile.json/);
  await run({});
  const log = await calls();
  assert.deepEqual(log.map(({ args }) => args[0]), ["files", "push"]);
  const actions = JSON.parse(log.at(-1).input);
  assert.ok(actions.some(({ method }) => method === "setEntry"));
  assert.ok(actions.every(({ service }) => service !== "appstore"));
});

test("Home defaults to an account deployment and never sends listing details without opt-in", async () => {
  const { publishWithHome } = await import(pathToFileURL(join(tmp, "publish.mjs")));
  const { fingerprint } = await import(pathToFileURL(join(tmp, "files.mjs")));
  for (const metadata of [undefined, { ...profile, category: "unknown" }, profile]) {
    const files = new Map([
      ["psibase.json", Buffer.from('{"account":"shop"}')],
      ["site/index.html", Buffer.from("test release")],
    ]);
    if (metadata) files.set("profile.json", Buffer.from(JSON.stringify(metadata)));
    const result = { account: "shop", files, hash: await fingerprint(files) };
    const calls = [];
    const plugin = {
      state: () => ({ user: "shop" }),
      async callAs(user, method, args) {
        calls.push({ user, method, args });
        if (method === "publish") return cid;
      },
    };
    const send = list => publishWithHome(plugin, result, { current: () => true, list });
    if (metadata !== profile) await assert.rejects(send(true), /profile.json|category/);
    await assert.rejects(send("false"), /whether to list/);
    assert.equal(calls.length, 0);
    assert.equal((await send()).cid, cid);
    assert.deepEqual(calls.map(c => c.method), [...Array(files.size).fill("stage"), "publish"]);
    assert.deepEqual(calls.at(-1).args, { account: "shop", name: "r-" + result.hash });
  }
});

test("unlisted Home publication cannot bypass account, source, service, role or release checks", async () => {
  const { homePublisher } = await import(pathToFileURL(join(tmp, "publish.mjs")));
  const { fingerprint } = await import(pathToFileURL(join(tmp, "files.mjs")));
  let acting = false, signedIn = "shop";
  const calls = [];
  const bridge = homePublisher({
    inRole: () => acting,
    plugin: {
      onState() {},
      state: () => ({ user: signedIn }),
      async callAs(_user, method) {
        calls.push(method);
        signedIn = "other";
      },
    },
  });
  async function run(manifest, extra = [], change = false) {
    const files = new Map([
      ["psibase.json", Buffer.from(JSON.stringify(manifest))],
      ["site/index.html", Buffer.from("test release")],
      ...extra,
    ]);
    const hash = await fingerprint(files);
    if (change) files.set("site/index.html", Buffer.from("switched"));
    return bridge.publish({ account: "shop", files, hash }, { current: () => true });
  }
  const app = { account: "shop" };
  await assert.rejects(run({ account: "other" }), /selected account/);
  await assert.rejects(run(app, [], true), /release changed/);
  await assert.rejects(run({ ...app, code: { "server/service.wasm": "" } }), /matching Wasm/);
  await assert.rejects(run(app, [["server/shop.wasm", wasm]]), /Run in Home/);
  await assert.rejects(run(app, [["build-profile.json", Buffer.from('{"name":"debug"}')]]), /Expected release/);
  acting = true;
  await assert.rejects(run(app), /own sign-in/);
  assert.deepEqual(calls, []);
  acting = false;
  await assert.rejects(run(app), /Account or build changed/);
  assert.deepEqual(calls, ["stage"]);
});

for (const [n, self] of [[1,false], [1,true], [2,false]]) {
  test("Rust units activate the exact reviewed folder with " + n + " services and self route " + self, async () => {
    const { calls, plan, root, run } = await fixture(n, { units:true, self });
    const names = ["alice","alice+1"].slice(0,n);
    const targets = names.map((account,sub) => ({ sub, name:"server/" + account + ".wasm" }));
    assert.deepEqual(plan.services.map(m => m.account),names);
    const result = await run({list:n === 2});
    const [stage, push] = await calls();
    assert.deepEqual(stage.args.flatMap((v,i) => v === "--objective" ? [stage.args[i+1]] : []),
      targets.map(m => m.name));
    const actions = JSON.parse(push.input);
    assert.deepEqual(["upload", ...actions.map(a => a.service + "." + a.method)],result.steps);
    assert.deepEqual(actions.find(a => a.method === "deploy").data.code, targets);
    assert.equal(actions.find(a => a.method === "registerServer")?.data.server,
      n === 2 ? "alice+1" : self ? "alice" : undefined);
    assert.equal(actions.find(a => a.method === "setSchema").data.schema.service,"alice");
    if (n === 2) assert.equal(actions.find(a => a.method === "actAs").data.actions[0].data.schema.service,"alice+1");
    for (const { sub, name } of targets) {
      assert.equal(result.services[sub].codeHash,deployedCodeHash(await readFile(join(root,name))));
    }
  });
}

test("missing Rust code, mismatched sidecars and missing declared components never stage a site", async () => {
  const { root, run, out } = await fixture(2, {units:true});
  await writeFile(join(root, "schema/alice-rpc.json"), '{"schema":{}}');
  await assert.rejects(run(), /embedded schema/);
  await rm(join(root, "server"), {recursive:true});
  await rm(join(root, "schema"), {recursive:true});
  await assert.rejects(run(), /exactly the declared/);
  await writeFile(join(root, "source/pside.json"), '{"components":[{"role":"service"}]}');
  await assert.rejects(run(), /Missing or unsupported service/);
  await assert.rejects(readFile(out), {code:"ENOENT"});
});

test("Home refuses Rust unit services before requesting any staging permission", async () => {
  const { publishWithHome } = await import(pathToFileURL(join(tmp, "publish.mjs")));
  const { fingerprint } = await import(pathToFileURL(join(tmp, "files.mjs")));
  const { root } = await fixture(2, {units:true});
  const files = new Map();
  for (const name of ["psibase.json","source/pside.json","site/index.html","schema/alice.json",
                      "schema/alice-rpc.json","server/alice.wasm","server/alice+1.wasm"])
    files.set(name, await readFile(join(root,name)));
  const result = {account:"alice", files, hash:await fingerprint(files)};
  const plugin = {state:() => ({user:"alice"}), callAs:() => assert.fail("requested a plugin call")};
  await assert.rejects(publishWithHome(plugin, result, { current:() => true }), /clpsi pside deploy/);
});
