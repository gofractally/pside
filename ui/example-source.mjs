// Resolve only local files shipped with this SDK. The repository URL is
// provenance, never a runtime network dependency or a mutable branch.
import { localInput } from "./project.mjs";
import { fingerprint, safePath } from "./files.mjs";

export async function exampleSource(item, read = localInput) {
  if (!item) throw Error("Missing the project in the local examples catalog.");
  const base = "examples/" + safePath(item.folder) + "/";
  const files = new Map(await Promise.all(item.files.map(async path => [
    safePath(path), await read(base + path),
  ])));
  const pin = item.source;
  if (files.size !== item.files.length || (item.folder === "tickets" && !pin) ||
      (pin && (!/^[0-9a-f]{40}$/.test(pin.commit) || await fingerprint(files) !== pin.fingerprint))) {
    throw Error("The cached " + item.name + " example does not match this SDK. Reinstall the SDK.");
  }
  return files;
}
