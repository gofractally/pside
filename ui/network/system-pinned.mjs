// Additive profile. Existing network and unit releases keep their own
// byte-for-byte compiler, inputs and receipts.
import * as previous from "./network-pinned.mjs";
import { fingerprint, safePath } from "./files.mjs";
import { localInput } from "./project.mjs";
export { recordText } from "./network-pinned.mjs";
const json = b => JSON.parse(new TextDecoder("utf-8",{fatal:true}).decode(b));
function system(m) {
  return m.format === "network-v1" && (m.network?.interfaces !== undefined || m.network?.cpp !== undefined);
}
export function profile(files) {
  return system(json(files.get("pside.json"))) ? "system" : previous.profile(files);
}
export async function record(files, ...args) {
  return {...await previous.record(files, ...args), profile:profile(files)};
}
export async function checkPinned(files, read=localInput) {
  if(profile(files)!=="system") return previous.checkPinned(files,read);
  const lock=json(files.get("pside.lock"));
  if(lock.format!==1 || lock.algorithm!=="sha256-file-list-v1" || lock.profile!=="pside-system")
    throw Error("Expected a pinned system SDK in pside.lock.");
  const paths=json(await read("sdk/system-inputs.json"));
  const actual=await fingerprint(new Map(await Promise.all(paths.map(async p=>[safePath(p),await read(p)]))));
  if(actual!==lock.sdk) throw Error("Install the system SDK matching pside.lock.");
  return actual;
}
export function toolchain(files) {
  const m=files?.get("pside.json") ?? files?.get("source/pside.json");
  return m && system(json(m)) ? import("./system-project.mjs") : previous.toolchain(files);
}
