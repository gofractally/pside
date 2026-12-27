import { assert, suite } from "./spec.mjs";
import { inspectSourceFork, prepareSourceFork } from "../ui/source-fork.mts";
import { fingerprint } from "../ui/files.mjs";
import { checkout } from "../ui/git.mjs";

const test = suite("Source links");
const cid = "bafybeibfz23hwy6dxx5s6ybynoyclj6m6oel4o2ffewurbaadt56qud6pu";
const bytes = (text: string) => new TextEncoder().encode(text);
const text = (data?: Uint8Array) => new TextDecoder().decode(data);
const project = () => new Map([
  ["pside.json", bytes(JSON.stringify({
    format:"units-v1",
    units:[{role:"service",root:"server"},{role:"query",root:"query"}],
    components:[{account:"book"},{account:"book+1"},{account:"contacts"}],
  }))],
  ["release/psibase.json", bytes('{"account":"book"}')],
  ["server/src/lib.rs", bytes('#[psibase::service(name = "book")]\nmod service {}')],
  ["query/src/lib.rs", bytes('#[psibase::service(name = "book+1")]\n// book+1')],
  ["README.md", bytes("https://example.com/book")],
]);

test("keeps the original Git tree and retargets declared service and query accounts", async () => {
  const original = project();
  const digest = await fingerprint(original);
  assert.equal((await inspectSourceFork(original, cid, digest)).account, "book");
  const { files, gitRepo } = await prepareSourceFork(original, cid, digest, "copy");
  assert.equal(gitRepo.history.length, 2);
  assert.deepEqual(await checkout(gitRepo, gitRepo.history[1].oid), project());
  assert.deepEqual(await checkout(gitRepo), files);
  assert.deepEqual(original, project());
  assert.equal(JSON.parse(text(files.get("release/psibase.json"))).account, "copy");
  assert.deepEqual(JSON.parse(text(files.get("pside.json"))).components,
    [{account:"copy"},{account:"copy+1"},{account:"contacts"}]);
  assert.equal(text(files.get("server/src/lib.rs")), '#[psibase::service(name = "copy")]\nmod service {}');
  assert.equal(text(files.get("query/src/lib.rs")), '#[psibase::service(name = "copy+1")]\n// book+1');
  assert.deepEqual(files.get("README.md"), original.get("README.md"));
});

test("rejects secret files, unverified changes and ambiguous query bindings", async () => {
  const files = project();
  const digest = await fingerprint(files);
  await assert.rejects(inspectSourceFork(files, cid, "0".repeat(64)), /fingerprint mismatch/);
  files.set("query/src/lib.rs", bytes('#[psibase::service(name = "other+1")]'));
  await assert.rejects(prepareSourceFork(files, cid, digest, "copy"), /fingerprint mismatch/);
  await assert.rejects(prepareSourceFork(files, cid, await fingerprint(files), "copy"), /retarget/);
  files.set("certs/private.PEM", bytes("fixture"));
  const unsafe = await fingerprint(files);
  await assert.rejects(inspectSourceFork(files, cid, unsafe), /key material/);
  await assert.rejects(prepareSourceFork(files, cid, unsafe, "copy"), /key material/);
});
