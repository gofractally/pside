import { auditCLI } from "../ui/audit-cli.mjs";
import { assert, suite } from "./spec.mjs";
import { auditInput, reviewFiles, auditMessage, auditGuidance, codingStandards, layerResolver } from "../ui/ai-audit.mjs";
import { auditProject } from "../ui/audit-project.mjs";
const test = suite("Side auditor");
const bytes = (s: string) => new TextEncoder().encode(s);
const scan = (after: string, path = "src/serialization.rs", before = "") => reviewFiles(auditInput(
  new Map([[path, bytes(before)]]), new Map([[path, bytes(after)]]), [path],
));

test("PSSZ detects multiline Rust JSON aliases and reports the sink", () => {
  const r = scan("fn send() {\n let temporary = serde_json::to_vec(&fact)?;\n let packet = temporary.clone();\n psio::to_pssz(&(\n packet, extra\n ))\n}");
  assert.equal(r.count, 1);
  assert.equal(r.findings[0].line, 4);
  assert.match(auditMessage(r), /json-pssz/);
  assert.doesNotMatch(auditMessage(r), /temporary|packet|extra/);
});
test("Storage covers IndexedDB, local storage, typed wrappers and Files writes", () => {
  const ts = "const saved = JSON.stringify(record);\nstore.put(saved, k);\nlocalStorage.setItem(k, JSON.stringify(v));";
  assert.deepEqual(scan(ts,"ui/demo.ts").findings.map(f => f.rule), ["json-storage","json-storage"]);
  assert.equal(scan("JSON.parse(localStorage.getItem(name))", "src/view.js").findings[0].rule, "json-storage-read");
  assert.equal(scan("table.put(&Row { value: json!(body).to_string() });").count, 1);
  assert.equal(scan("files.app_write(name, serde_json::to_vec(&entry)?).await?;").count, 1);
});
test("Identify JSON strings in Rust query results", () => {
  const old = 'impl Query { fn info(&self) -> String {\n json!({"notes": notes}).to_string()\n} }';
  assert.equal(scan(old, "services/query.rs").findings[0].rule, "json-result");
  assert.equal(scan("impl Query { fn info(&self) -> Info { Info { notes } } }", "services/query.rs", old).count, 0);
});
test("External JSON, comments, typed results and clean reassignments stay quiet", () => {
  const text = [
    "const body = JSON.stringify(request);",
    "await fetch(url, {body});",
    "/* db.put(JSON.stringify(x)) */",
    'let note = "localStorage.setItem(k, JSON.stringify(x))";',
    "let value = JSON.stringify(x); value = typed; db.put(value);",
    "plugin.call('save', { value: structured });",
  ].join("\n");
  assert.equal(scan(text,"ui/main.ts").count, 0);
  assert.equal(scan('let request = serde_json::to_vec(&r)?; let result = client.post(request); to_pssz(&result);').count, 0);
});
test("Only new occurrences are reported and sensitive paths are excluded", () => {
  const old = 'localStorage.setItem("app", JSON.stringify(v));';
  assert.equal(scan("// unrelated\n" + old, "src/main.ts", old).count, 0);
  assert.equal(scan(old + "\n" + old, "src/main.ts", old).count, 1);
  assert.equal(scan(old, "src/secrets.ts").skipped, 1);
  assert.equal(scan(old, "vendor/lib.ts").checked, 0);
  assert.equal(scan(old, "client-plugin/src/tests.rs").checked, 0);
  assert.equal(scan(old, "ui/records.test.tsx").checked, 0);
  assert.equal(scan(old, "ui/contest.tsx").checked, 1);
  assert.equal(scan(old + " ".repeat(524288), "ui/large.ts").skipped, 1);
});
test("Private plugin operations can carry JSON through a raw Rust string", () => {
  const r = scan('pub async fn read() -> Result<String> {\nlet operation = r#"{"op":"history"}"#;\nprovider().execute(repo, grant, operation).await\n}', "rust/client-plugin/src/github.rs");
  assert.equal(r.blocking, 2);
  assert.equal(r.findings[0].rule, "json-pssz");
  assert.equal(r.findings[0].line, 3);
});
test("TypeScript typed storage stays quiet after a previous finding is removed", () => {
  const was = "const b = JSON.stringify(todo);\ndb.set(id, b);";
  const now = "const b = pack(todo);\ndb.set(id, b);";
  assert.equal(scan(was, "ui/db.ts").count, 1);
  assert.equal(scan(now, "ui/db.ts", was).count, 0);
});

test("Multiline binary calls check all arguments and generic packers", () => {
  assert.equal(scan("try_to_pssz::<Payload>(&serde_json::to_vec(&record)?)").findings[0].rule, "json-pssz");
  assert.equal(scan("PSSZ.encode<Row>(\n schema,\n JSON.stringify(row)\n);", "ui/edit.ts").count, 1);
  assert.equal(scan("pssz::pack(&row);\nserde_json::to_vec(&export)?;").count, 0);
});
test("A JSON field on an existing record is tracked through table writes", () => {
  const edited = "row.metadata = serde_json::to_string(&metadata)?;\n";
  assert.equal(scan(edited + "table.put(&row)?;").findings[0].line, 2);
  assert.equal(scan(edited + "row.metadata = typed;\ntable.put(&row)?;").count, 0);
  assert.equal(scan(edited + "to_pssz(&row.title);").count, 0);
});
const raw = (text: string) => new Map([["pside.json", new TextEncoder().encode(text)]]);
const project = (fields: Record<string, unknown>) => raw(JSON.stringify(fields));
test("unit roots are segment-scoped, shared libraries inherit strongest roles, cycles terminate", () => {
  const old = project({units:[
    {name:"outer",root:"rust/mint",role:"service",dependencies:["mid"]},
    {name:"display",root:"rust/dashboard",role:"plugin",dependencies:["shared","api"]},
    {name:"mid",root:"rust/mid",role:"library",dependencies:["shared"]},
    {name:"shared",root:"rust/both",role:"library",dependencies:["mid"]},
    {name:"api",root:"rust/helpers",role:"library"},
  ]});
  const resolve=layerResolver(old,project({units:[{root:"rust/mint",role:"plugin"},{root:"rust/new",role:"index"}]}));
  assert.equal(resolve("rust/mint/src/lib.rs"), "service");
  assert.equal(resolve("rust/minting/src/lib.rs"), "other");
  assert.equal(resolve("rust/dashboard/src/prefs.rs"), "plugin");
  assert.equal(resolve("rust/both/src/state.rs"), "service");
  assert.equal(resolve("rust/helpers/src/lib.rs"), "plugin");
  assert.equal(resolve("rust/new/src/lib.rs"), "service");
});
test("component roles bind exact files, not ambiguous account names or neighboring files", () => {
  const old = project({entry:"custom/main.mts",components:[
    {role:"service",source:"lib/save.cpp",account:"myapp"},
    {role:"plugin",source:"lib/actions.rs",account:"myapp",dependencies:["myapp"]},
    {role:"query",source:"lib/r.rs",account:"myapp+1"}
  ]});
  const resolve=layerResolver(old,raw("{"));
  assert.equal(resolve("custom/main.mts"),"ui");
  assert.equal(resolve("lib/save.cpp"),"service");
  assert.equal(resolve("lib/actions.rs"),"plugin");
  assert.equal(resolve("lib/r.rs"),"service");
  assert.equal(resolve("lib/other.rs"),"other");
});
test("conservative fallback and malformed project handling", () => {
  const resolve=layerResolver(project({units:[null,{role:"service",root:"../src",dependencies:"a"}],components:1}),raw(" ".repeat(200000)));
  for(const p of ["ui/form.tsx","src/app.js","site/js/session.mjs"]) assert.equal(resolve(p),"ui");
  for(const p of ["ui/native.rs","scripts/blob.js","server/src/handler.ts","rust/x/src/x.rs"]) assert.equal(resolve(p),"other");
  for(const s of ["#[psibase::service]","#[action]","impl Query {}"]) assert.equal(resolve("rust/x.rs",s),"service");
  for(const s of ["pcp::export! {}","#[psibase::client_plugin]","impl api::ApiHandler for App {}"]) assert.equal(resolve("rust/x.rs",s),"plugin");
  assert.equal(resolve("rust/pay-query/src/lib.rs"),"service");
  assert.equal(resolve("client-plugin/api/src/lib.rs"),"plugin");
  assert.equal(resolve("services/ledger.cpp"),"service");
});

test("Storage defaults to development even with a release folder or manifest claiming deployment", () => {
  const path = "ui/settings.ts", source = 'localStorage.setItem(key, JSON.stringify(value));\nJSON.parse(localStorage.getItem(key));';
  const tree = new Map([["pside.json",bytes('{"deployed":true,"migrate":true}')], ["release/psibase.json",bytes("{}")], [path,bytes(source)]]);
  for (const value of [undefined, false, "true", 1]) {
    // Test the JavaScript boundary where callers can supply invalid flags.
    const confirmation = value as boolean | undefined;
    const r = reviewFiles(auditInput(new Map(),tree,[path],confirmation));
    assert.equal(r.count,2);
    assert.equal(r.blocking,0);
    assert.match(auditMessage(r),/Do not add a legacy reader/);
    assert.doesNotMatch(auditMessage(r),/temporary reader/);
    assert.match(auditGuidance(confirmation),/Deployment is unconfirmed/);
  }
  const live = reviewFiles(auditInput(new Map(),tree,[path],true));
  assert.match(auditMessage(live),/temporary reader outside plugins and services/);
  assert.match(auditMessage(live),/remove the reader/);
  assert.match(auditGuidance(true),/Never dual-write JSON/);
});
test("UI HTTP JSON stays local, but a plugin call in either direction is a violation", () => {
  assert.equal(scan("const row = JSON.parse(body); fetch(url, {body:JSON.stringify(row)});", "ui/load.ts").count, 0);
  assert.equal(scan("plugin.call('send', {data:JSON.stringify(row)})", "ui/load.ts").blocking, 1);
  assert.equal(scan("const text = await plugin.call('query', {});\nJSON.parse(text);", "ui/load.ts").blocking, 1);
  assert.equal(scan("JSON.parse(await plugin.callAs(user, 'query', {}))", "ui/load.ts").blocking, 1);
});
test("Chain services and client plugins reject codecs without a PSSZ sink, even during migration", () => {
  const sources: [string, string, "error" | "critical"][] = [
    ["client-plugin/src/read.rs", "let data = serde_json::from_str(&body)?;", "error"],
    ["client/data.rs", "let v = json!({});", "error"],
    ["services/types.rs", "pub network_json: String,", "critical"],
    ["services/contract.cpp", "auto payload = psio::from_json(data);", "critical"],
    ["rust/mint/src/lib.rs", "#[psibase::service]\nfn read() { serde_json::from_slice(&packet) }", "critical"]
  ];
  for (const [path,code,severity] of sources) {
    const r = reviewFiles(auditInput(new Map(),new Map([[path,bytes(code)]]),[path],true));
    assert.equal(r.blocking,1);
    assert.equal(r.findings[0].severity,severity);
    assert.equal(scan(code, path,code).count,0);
    assert.equal(scan("// " + code.replaceAll("\n"," "),path).count,0);
  }
  assert.equal(scan("#[derive(JsonText, PsszPack)] struct Row {value: u32}", "services/types.rs").count,0);
});
test("Service findings sort above many local warnings, even when the agent edits the project role", () => {
  const path = "rust/mint/src/lib.rs", ui = "ui/cache.ts";
  const old = project({units:[{root:"rust/mint",role:"service"}]});
  const tree = project({units:[{root:"rust/mint",role:"library"}]});
  tree.set(ui,bytes("db.put(JSON.stringify(x));\n".repeat(30)));
  tree.set(path,bytes("let value = serde_json::to_vec(&x)?;"));
  const r = reviewFiles(auditInput(old,tree,[ui,path]));
  assert.equal(r.count,31);
  assert.equal(r.blocking,1);
  assert.equal(r.findings.length,24);
  assert.equal(r.findings[0].severity,"critical");
  assert.match(auditMessage(r,1),/json-service/);
});
test("Focused and on-device prompts require explicit confirmation for legacy data", async () => {
  const path = "src/main.tsx", files = new Map([[path,bytes("hello")]]);
  const {makePrompt} = await import("../ui/ai-core.mjs");
  for (const onDevice of [true,false]) {
    const prompt = (migrate: boolean) => makePrompt(files,new Set([path]),"Change the storage",[],onDevice,migrate);
    assert.match(prompt(false), /Deployment is unconfirmed/);
    assert.match(prompt(true), /confirmed deployed records/);
    assert.match(prompt(true), /Never pass JSON/);
  }
});
test("Binding an existing library to a service and using a renamed client both trigger review", () => {
  const path = "rust/account/src/main.rs";
  const old = project({units:[{root:"rust/account",role:"library"}]});
  const now = project({units:[{root:"rust/account",role:"service"}]});
  for (const tree of [old,now]) tree.set(path, bytes("let x = serde_json::from_str(&event)?;"));
  const r = reviewFiles(auditInput(old,now,["pside.json"]));
  assert.equal(r.blocking,1);
  assert.equal(r.findings[0].path,path);
  assert.equal(scan("const api = clientPlugin<Methods>(); api.call('set',JSON.stringify(x));","ui/plugin.ts").blocking,1);
  assert.equal(scan("const display = JSON.stringify(data);","ui/plugin.ts").count,0);
});

test("New JavaScript modules and tests require TypeScript with the matching source extension", () => {
  for (const [path, target] of [["ui/main.js","ui/main.ts"], ["src/Card.jsx","src/Card.tsx"], ["backend/lib.cjs","backend/lib.ts"], ["ui/main.mjs","ui/main.mts"], ["tests/foo.test.mjs","tests/foo.test.mts"]]) {
    const tree = new Map([[path,bytes("export const n = 0;")]]);
    const r = reviewFiles(auditInput(new Map(),tree,[path]));
    assert.equal(r.findings[0].rule,"typescript-required");
    assert.equal(r.blocking,1);
    assert.ok(r.findings[0].message.includes(target));
    assert.equal(reviewFiles(auditInput(tree,tree,[path])).count,0);
    assert.equal(reviewFiles(auditInput(tree,new Map(),[path])).count,0);
    assert.equal(scan("export const n = 0;",target).count,0);
  }
  assert.equal(scan("export const n = 1;", "ui/old.js","export const n = 0;").findings[0].severity,"warning");
  assert.match(auditGuidance(),/Write TypeScript/);
});
test("Compiler output, vendored files and JavaScript import specifiers are excluded", () => {
  for (const path of ["dist/site.js","out/app.js","build/index.mjs","src/generated/types.js","vendor/lib.js","release/site/index.js","ui/react.min.js","node_modules/a.js"]) {
    assert.equal(scan("export const foo = 1;",path).count,0);
  }
  assert.equal(scan('import { doIt } from "./worker.mjs"; doIt();', "ui/app.mts").count,0);
});

test("New PJSON writers ask for a typed design first, including in a service", () => {
  for (const [path, code] of [
    ["services/x.rs", "let b = psio::to_pjson(&document);"],
    ["client-plugin/src/lib.rs", "pjson::encode(&value, &mut buffer);"],
    ["services/x.cpp", "auto bytes = psio::to_pjson_checked(doc);"],
    ["services/x.rs", "let bytes = psio::pjson::try_to_pjson(&doc)?;"],
    ["ui/view.ts", "const data = pjsonEncodeChecked(fields);"],
    ["ui/docs.ts", "const encoded = pjsonEncode(props);"]
  ]) {
    const r = scan(code,path);
    assert.equal(r.count,1);
    assert.equal(r.blocking,0);
    assert.equal(r.findings[0].rule,"pjson-review");
    assert.match(auditMessage(r),/typed, evolvable schema/);
    assert.equal(scan(code,path,code).count,0);
  }
});
test("Typed fields, PJSON readers and canonicalization do not introduce a dynamic schema", () => {
  assert.equal(scan("psio::to_pssz(&typed);","services/x.rs").count,0);
  assert.equal(scan("let doc = psio::from_pjson(data)?; // to_pjson(&doc)","services/x.rs").count,0);
  assert.equal(scan("pjsonValidate(data); pjsonCanonicalize(data); pjsonDecode(data);","ui/read.ts").count,0);
  assert.match(auditGuidance(),/Only use PJSON.*impractical/);
});
test("Encoding raw JSON in PJSON still blocks a service draft", () => {
  const r = scan("let x = to_pjson(&serde_json::to_string(&data)?);","services/x.rs");
  assert.equal(r.blocking,1);
  assert.equal(r.findings[0].rule,"json-service");
  assert.equal(r.findings[1].rule,"pjson-review");
});

test("Agent guidance explains the six standards in development and migration mode", () => {
  assert.equal(codingStandards.length, 6);
  for (const { title, why } of codingStandards) {
    assert.ok(title.length > 0 && why.length > 0);
    for (const migrate of [false, true]) {
      const prompt = auditGuidance(migrate);
      assert.ok(prompt.includes(title) && prompt.includes(why));
    }
  }
});

test("Reports explain each finding and keep agent feedback bounded across repeated violations", () => {
  const path = "services/ledger.rs";
  const r = scan("let data = serde_json::to_vec(&privateInput)?;\n".repeat(10), path);
  assert.equal(r.count, 10);
  assert.ok(r.findings.every(f => f.why.includes("network throughput")));
  const message = auditMessage(r);
  assert.equal(message.split(r.findings[0].why).length, 2);
  assert.match(message, /ledger\.rs:6 /);
  assert.match(message, /4 more findings/);
  assert.doesNotMatch(message, /privateInput/);
  assert.match(scan("export const n = 1", "ui/main.js").findings[0].why, /contract/);
});

test("A whole project keeps every finding across batches and ranks the final service first", async () => {
  const tree = project({ units: [{ root: "z/ledger", role: "service" }] });
  for (let n = 0; n < 70; n++) tree.set("ui/" + n + ".ts", bytes("db.put(JSON.stringify(entry));"));
  tree.set("z/ledger/src/lib.rs", bytes("// persisted data\nlet raw = serde_json::to_vec(&entry)?;"));
  const progress: number[] = [];
  const r = await auditProject(tree, { progress: checked => progress.push(checked) });
  assert.deepEqual(progress, [64, 71]);
  assert.deepEqual([r.checked, r.skipped, r.blocking, r.warnings, r.omitted], [71, 0, 1, 70, 0]);
  assert.equal(r.count, 71);
  assert.equal(new Set(r.findings.map(f => f.path)).size, 71);
  const first = r.findings[0];
  assert.deepEqual([first.severity, first.path, first.line], ["critical", "z/ledger/src/lib.rs", 2]);
});

test("A project scan keeps private inputs out and requires explicit migration confirmation", async () => {
  const tree = project({ deployed: true, migrate: true });
  tree.set("src/secrets.ts", bytes("db.put(JSON.stringify(secretData));"));
  tree.set("ui/settings.ts", bytes("localStorage.setItem(name, JSON.stringify(storedData));"));
  const before = await auditProject(tree);
  const migration = await auditProject(tree, { migrate: true });
  assert.equal(before.mode, "development");
  assert.match(before.findings[0].message, /Do not add a legacy reader/);
  assert.equal(migration.mode, "migration");
  assert.match(migration.findings[0].message, /remove the reader/);
  for (const result of [before, migration]) {
    assert.deepEqual([result.checked, result.skipped, result.warnings], [1, 1, 1]);
    assert.doesNotMatch(JSON.stringify(result), /secrets\.ts|secretData|storedData/);
  }
});

test("Cancellation between project batches rejects the incomplete scan", async () => {
  const tree = project({});
  for (let n = 0; n < 65; n++) tree.set("ui/" + n + ".ts", bytes("export const label = 1;"));
  const controller = new AbortController();
  const progress: number[] = [];
  await assert.rejects(auditProject(tree, {
    signal: controller.signal,
    progress: checked => { progress.push(checked); controller.abort(); },
  }), { name: "AbortError" });
  assert.deepEqual(progress, [64]);
  await assert.rejects(auditProject(tree, { signal: controller.signal }), { name: "AbortError" });
});

test("Missing, malformed, non-object and oversized audit manifests cannot produce a clean report", async () => {
  await assert.rejects(auditProject(new Map()), /pside\.json/);
  await assert.rejects(auditProject(raw("{")), /Invalid pside\.json/);
  await assert.rejects(auditProject(raw("[]")), /object in pside\.json/);
  await assert.rejects(auditProject(raw(" ".repeat(128 * 1024) + "{}")), /128 KiB/);
});

test("CLI output includes the same locations, guidance and severity as the editor", async () => {
  const tree = project({});
  tree.set("services/book.rs", bytes("// record\nlet raw = serde_json::to_vec(&entry)?;"));
  const read = async (path: string) => { assert.equal(path, "."); return tree; };
  const expected = await auditProject(tree);
  const machine = await auditCLI(["--json"], read);
  assert.equal(machine.code, 1);
  assert.deepEqual(JSON.parse(machine.text), expected);
  const plain = await auditCLI([], read);
  assert.equal(plain.code, 1);
  assert.ok(plain.text.includes("services/book.rs:2"));
  assert.ok(plain.text.includes(expected.findings[0].why));
  tree.set("src/secrets.ts", bytes("private"));
  assert.equal((await auditCLI([], read)).code, 2);
});

test("CLI standards are available without a project and invalid flags never read source", async () => {
  const read = async () => { throw Error("Unexpected read"); };
  const manual = await auditCLI(["--standards", "--json"], read);
  assert.equal(manual.code, 0);
  assert.deepEqual(JSON.parse(manual.text).standards, codingStandards);
  const result = await auditCLI(["--deploy"], read);
  assert.equal(result.code, 2);
  assert.match(result.text, /Unknown audit option/);
});

test("Local review checks secret-bearing source without putting source or secrets in worker messages", () => {
  const path = "rust/mail-client-plugin/src/lib.rs";
  const text = 'let secret = "do-not-forward-123456789";\nlet s = serde_json::from_str(&answer);';
  const input = auditInput(new Map(),new Map([[path, bytes(text)]]),[path]);
  assert.doesNotMatch(JSON.stringify(input),/do-not-forward|from_str|let secret/);
  const report = reviewFiles(input);
  assert.deepEqual([report.checked,report.skipped,report.findings[0]?.line],[1,0,2]);
  assert.equal(scan("fn key() { let raw = serde_json::to_vec(&a); }","rust/m-client-plugin/src/keys.rs").blocking,1);
});

test("Rust tests never hide findings in adjacent production code", () => {
  const code = '#[cfg(test)]\nmod checks { fn a() { serde_json::to_vec(&x); } }\n#[test] fn b() { json!({}); }\n' +
               '#[cfg(not(test))] fn production() { serde_json::to_vec(&x); }';
  assert.deepEqual(scan(code,"rust/a-client-plugin/src/lib.rs").findings.map(x=>x.line),[4]);
  assert.equal(scan(code,"native/plugin-tests/events.rs").count,0);
  const path = "rust/chat-core/src/checks/bounds.rs";
  const tree = new Map([[path,bytes(code)],["rust/chat-core/src/lib.rs",bytes("#[cfg(test)]\nmod checks;")]]);
  assert.equal(reviewFiles(auditInput(new Map(),tree,[path])).count,0);
  assert.equal(scan(code,"rust/plugin/src/runtime_checks.rs").count,1);
});

test("Flag text query replies and projected hex while allowing binary PQL and UI display", () => {
  const path = "rust/chat-client-plugin/src/lib.rs";
  const r = scan('fn load() { host::read(query); host::subscribe(query); host::query(q); }\nfn id() { let id = hex(&bytes); psio::to_pssz(&id); }',path);
  assert.equal(r.findings.filter(x=>x.rule==="text-query").length,3);
  assert.equal(r.findings.some(x=>x.rule==="hex-binary" && x.line===2),true);
  assert.equal(scan("fn load() { host::query_as(host::PQL, bytes); host::subscribe_pql(q); host::proxy().read(Query::pql(b)); }",path).count,0);
  assert.equal(scan("let id = psio::hex::to_hex_lower(&row.id);","rust/r-chat/src/query.rs").findings[0]?.rule,"hex-conversion");
  assert.equal(scan('const display = id.toString(16);',"ui/display.ts").count,0);
  assert.equal(scan('const data = toHex(blob); plugin.call("save",{data});',"ui/src/store.ts").findings[0]?.rule,"hex-binary");
  assert.equal(scan('const id = bytes.toHex(); db.put(id);',"ui/src/store.ts").findings[0]?.rule,"hex-binary");
});

test("check file contents separately from textual paths and catch both encodings on one line", () => {
  const file = "rust/example-client-plugin/src/lib.rs";
  const errors = (body: string) => scan(body, file).findings.filter(x=>x.severity!=="warning").map(x=>x.rule);
  assert.deepEqual(errors('files().app_write(format!("f/{}/{}", hex(&team), hex(&file)), sealed).await?;'),[]);
  assert.deepEqual(errors('files().app_write(format!("f/{}", hex(&team)), hex(&file)).await?;'),["hex-binary"]);
  const result = scan('plugin.call("post", {id: toHex(id), body: JSON.stringify(row)});',"ui/src/page.ts");
  assert.equal(result.findings.some(x=>x.rule==="json-pssz"),true);
  assert.equal(result.findings.some(x=>x.rule==="hex-binary"),true);
});
