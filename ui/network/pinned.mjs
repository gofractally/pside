// The installed SDK is the only build environment. Never select executable
// code from a project or from a publisher-supplied bundle.
export { checkSDK as checkPinned } from "./provenance.mjs";
import { profile } from "./provenance.mjs";
export function toolchain(files) {
  const manifest = files?.get("pside.json") ?? files?.get("source/pside.json");
  if (manifest && profile(new Map([["pside.json", manifest]])) === "units")
    return import("./unit-project.mjs");
  return import("./verify.mjs");
}
