// The standalone network SDK has its own driver revisions. The SDK blobs
// and other inputs are the hosted editor's existing, byte-identical files.
// The lock checks the complete logical input list on both platforms.
import { localInput as readInstalled } from "../project.mjs";

const local = new Set([
  "cargo-driver.mjs",
  "cargo-schema.mjs",
  "cargo.mjs",
  "extended-build.mjs",
  "extended-pinned.mjs",
  "extended-project.mjs",
  "extension-inputs.mjs",
  "files.mjs",
  "sdk/extended-inputs.json",
  "sdk/extended.lock",
  "interface-bindings.mjs",
  "network-pinned.mjs",
  "network-project.mjs",
  "pinned.mjs",
  "provenance.mjs",
  "sdk/network-inputs.json",
  "sdk/network.lock",
  "sdk/system-inputs.json",
  "sdk/system.lock",
  "sdk/units-inputs.json",
  "sdk/units.lock",
  "system-build.mjs",
  "system-pinned.mjs",
  "system-project.mjs",
  "system-units.mjs",
  "unit-driver.mjs",
  "unit-project.mjs",
  "unit-web.mjs",
  "units.mjs",
  "verify.mjs",
]);
export function localInput(name) {
  return readInstalled(local.has(name) ? "network/" + name : name);
}
