// Route only the new profile here. Retain the original locked toolchain
// and the original file lists for existing application releases.
import * as stock from "./pinned.mjs";
import { profile as baseProfile, record as baseRecord } from "./provenance.mjs";
import { fingerprint, safePath } from "./files.mjs";
import { localInput } from "./project.mjs";
export { recordText } from "./provenance.mjs";
const json = bytes => JSON.parse(new TextDecoder("utf8", {fatal:true}).decode(bytes));
export function profile(files) {
  return json(files.get("pside.json")).format === "network-v1" ? "network" : baseProfile(files);
}
export async function record(files, ...args) {
  return { ...await baseRecord(files, ...args), profile:profile(files) };
}
export async function checkPinned(files, read=localInput) {
  if (profile(files)!=="network") return stock.checkPinned(files,read);
  const pin=json(files.get("pside.lock"));
  if(pin.format!==1 || pin.algorithm!=="sha256-file-list-v1" || pin.profile!=="pside-network")
    throw Error("Expected a pinned network package SDK.");
  const paths=json(await read("sdk/network-inputs.json"));
  const actual=await fingerprint(new Map(await Promise.all(paths.map(async path=>[safePath(path),await read(path)]))));
  if(actual!==pin.sdk) throw Error("Install the network SDK matching pside.lock.");
  return actual;
}
export function toolchain(files) {
  const m=files?.get("pside.json")??files?.get("source/pside.json");
  if(m && json(m).format==="network-v1") return import("./network-project.mjs");
  return stock.toolchain(files);
}
