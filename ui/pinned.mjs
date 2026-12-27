// The installed SDK is the only build environment. Never select executable
// code from a project or from a publisher-supplied bundle.
import * as base from "./provenance.mjs";
export { recordText } from "./provenance.mjs";

const packageProfile = (files) => {
  const m = files?.get("pside.json") ?? files?.get("source/pside.json");
  if (!m) return null;
  const def = JSON.parse(new TextDecoder("utf8", { fatal: true }).decode(m));
  if (def.format !== "network-v1") return null;
  return def.network?.interfaces !== undefined || def.network?.cpp !== undefined ? "system" : "network";
};

export function profile(files) {
  return packageProfile(files) ?? base.profile(files);
}

export function lockPath(files) {
  const kind = packageProfile(files);
  return kind ? "network/sdk/" + kind + ".lock" : "sdk/" + profile(files) + ".lock";
}

export async function checkPinned(files, read) {
  const kind = packageProfile(files);
  if (!kind) return base.checkSDK(files, read);
  const { checkPinned } = kind === "system"
    ? await import("./network/system-pinned.mjs")
    : await import("./network/network-pinned.mjs");
  return checkPinned(files, read);
}

export async function record(files, ...args) {
  return { ...await base.record(files, ...args), profile:profile(files) };
}

export function toolchain(files) {
  const kind = packageProfile(files);
  if (!kind) return import("./verify.mjs");
  const installed = kind === "system"
    ? import("./network/system-project.mjs")
    : import("./network/network-project.mjs");
  return installed.then(kit => ({
    ...kit,
    verify(source, release, log) {
      const snapshot = new Map([...release].filter(([name]) => !name.startsWith("source/")));
      return kit.verifyBundle(kit.withSource(source, snapshot), log);
    },
  }));
}
