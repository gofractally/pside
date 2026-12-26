// The installed SDK is the only build environment. Never select executable
// code from a project or from a publisher-supplied bundle.
import * as base from "./provenance.mjs";
export { recordText } from "./provenance.mjs";

const network = (files) => {
  const m = files?.get("pside.json") ?? files?.get("source/pside.json");
  return m && JSON.parse(new TextDecoder("utf8", {fatal:true}).decode(m)).format === "network-v1";
};

export function profile(files) {
  return network(files) ? "network" : base.profile(files);
}

export function lockPath(files) {
  return network(files) ? "network/sdk/network.lock" : "sdk/" + profile(files) + ".lock";
}

export async function checkPinned(files, read) {
  if (!network(files)) return base.checkSDK(files, read);
  const { checkPinned } = await import("./network/network-pinned.mjs");
  return checkPinned(files, read);
}

export async function record(files, ...args) {
  return { ...await base.record(files, ...args), profile:profile(files) };
}

export function toolchain(files) {
  if (!network(files)) return import("./verify.mjs");
  return import("./network/network-project.mjs").then(kit => ({
    ...kit,
    verify(source, release, log) {
      const snapshot = new Map([...release].filter(([name]) => !name.startsWith("source/")));
      return kit.verifyBundle(kit.withSource(source, snapshot), log);
    },
  }));
}
