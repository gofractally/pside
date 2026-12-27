import { appAccount } from "./developer.mjs";
import { byteCount, fingerprint, safePath } from "./files.mjs";
import { commit, type Tree } from "./git.mjs";

const utf8 = new TextDecoder("utf-8", { fatal: true });
const encode = (value: string) => new TextEncoder().encode(value);
function manifest(source: Tree, path: string): Record<string, unknown> {
  const value: unknown = JSON.parse(utf8.decode(source.get(path)));
  if (!value || typeof value !== "object" || Array.isArray(value)) throw Error("Invalid " + path);
  return Object.fromEntries(Object.entries(value));
}

// Only the service attribute in a declared unit entry is an address. Dependency
// names, historical references, descriptions and publisher URLs stay untouched.
function bindUnit(files: Tree, item: unknown, old: string, next: string) {
  if (!item || typeof item !== "object") throw Error("Invalid Rust unit.");
  const unit = Object.fromEntries(Object.entries(item));
  if (unit.role !== "service" && unit.role !== "query") return;
  if (typeof unit.root !== "string") throw Error("Missing Rust unit directory.");
  const path = safePath(unit.root + "/src/lib.rs");
  const data = files.get(path);
  if (!data) throw Error("Missing " + path);
  const suffix = unit.role === "query" ? "+1" : "";
  const input = utf8.decode(data);
  let matches = 0;
  const output = input.replace(/^(\s*#\[psibase::service\s*\(\s*name\s*=\s*")([^"]+)(")/gm,
    (line: string, start: string, name: string, end: string) => {
      if (name !== old + suffix) return line;
      ++matches;
      return start + next + suffix + end;
    });
  if (matches !== 1)
    throw Error("Cannot automatically retarget " + path + ". Review this project's account bindings first.");
  files.set(path, encode(output));
}

async function readSource(source: Tree, cid: string, digest: string) {
  if (!/^bafybei[a-z2-7]{51}[aeimquy4]$/.test(cid) || !/^[a-f0-9]{64}$/.test(digest))
    throw Error("Expected a Files folder CID and source fingerprint.");
  if (source.size > 4096 || byteCount(source) > 32 * 1024 * 1024) throw Error("Project exceeds the local import limit.");
  const files: Tree = new Map();
  for (const [name, bytes] of source) {
    if (/\.(pem|key|p12|pfx)$/i.test(name)) throw Error("Remove key material before importing.");
    files.set(safePath(name), new Uint8Array(bytes));
  }
  if (await fingerprint(files) !== digest) throw Error("Source fingerprint mismatch. Nothing was imported.");
  if (!files.has("pside.json")) throw Error("This folder has no root pside.json.");
  const project = manifest(files, "pside.json");
  const path = files.has("psibase.json") ? "psibase.json" : "release/psibase.json";
  const app = manifest(files, path);
  const old = app.account;
  if (typeof old !== "string" || !appAccount(old)) throw Error("Invalid source account.");
  if (project.selfHost || project.format === "network-v1")
    throw Error("Use the dedicated package workflow for this system project.");
  return { files, app, project, path, old };
}

export async function inspectSourceFork(source: Tree, cid: string, digest: string) {
  return { account: (await readSource(source, cid, digest)).old };
}

export async function prepareSourceFork(source: Tree, cid: string, digest: string, next: string) {
  if (!appAccount(next)) throw Error("Choose a primary app account.");
  const { files, app, project, path, old } = await readSource(source, cid, digest);
  if (old === next) throw Error("Choose a different account for this fork.");
  const initial = await commit(files, null, "Import source from Files\n\n" + cid + "\n" + digest, "PsiDE Import");
  const save = (path: string, value: unknown) => files.set(path, encode(JSON.stringify(value, null, 2) + "\n"));
  app.account = next;
  save(path, app);
  if (project.format === "units-v1") {
    if (!Array.isArray(project.units)) throw Error("Missing project units.");
    for (const unit of project.units) bindUnit(files, unit, old, next);
  }
  if (Array.isArray(project.components)) {
    for (const part of project.components) {
      if (part?.account === old || part?.account === old + "+1")
        part.account = next + part.account.slice(old.length);
    }
    save("pside.json", project);
  }
  const gitRepo = await commit(files, initial, "Fork @" + old + " as @" + next);
  return { files, gitRepo };
}
