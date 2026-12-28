// Each lock names the canonical, sorted per-file inventory by its Files
// handle. The fingerprint also keys the local compiler cache.
import { localInput } from "./project.mjs";
import { createFilesVerifier } from "./files-handle.mjs";
import { fingerprint, safePath } from "./files.mjs";
export const core = createFilesVerifier(await localInput("files-handle.wasm"));
export function inventoryBytes(profile, entries) {
  const files = Object.fromEntries([...entries].sort(([a],[b])=>a<b?-1:a>b?1:0));
  return new TextEncoder().encode(JSON.stringify({profile,files},null,2)+"\n");
}
const known = new Map();
export async function profileIdentity(kind, inputs, save) {
  const profile = "pside-" + kind, sdk = await fingerprint(inputs);
  const key = profile + "/" + sdk;
  if (!save && known.has(key)) return known.get(key);
  const entries = [...inputs].map(([name,bytes]) => [
    safePath(name), {handle:core.handle(bytes),bytes:bytes.byteLength},
  ]);
  const inventory = inventoryBytes(profile, entries);
  if (save) await save(inventory);
  const lock = Object.freeze({format:2,profile,sdk,handle:core.handle(inventory)});
  known.set(key,lock);
  return lock;
}
