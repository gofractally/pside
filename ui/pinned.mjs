// The installed SDK is the only build environment. Never select executable
// code from a project or from a publisher-supplied bundle.
import { outputProfile, recordedProfile, resolveBuildProfile, stampProfile } from "./build-profiles.mjs";
import { wasmSizeCheck } from "./wasm-size.mjs";
import * as base from "./provenance.mjs";
export { recordText } from "./provenance.mjs";

const packageProfile = (files) => {
  const m = files?.get("pside.json") ?? files?.get("source/pside.json");
  if (!m) return null;
  const def = JSON.parse(new TextDecoder("utf8", { fatal: true }).decode(m));
  if (def.format === "units-v1") return "units";
  if (def.format !== "network-v1") return null;
  if (def.network?.extensions !== undefined) return "extended";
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
  // Each profile delegates to its predecessor, down to the original units lock.
  const { checkPinned } = await import("./network/extended-pinned.mjs");
  return checkPinned(files, read);
}

export async function record(files, result, ...args) {
  const buildProfile = recordedProfile(files, result.files);
  return { ...await base.record(files, result, ...args), profile:profile(files),
    ...(result.files.has(outputProfile) && {buildProfile}) };
}

function installedToolchain(files) {
  const kind = packageProfile(files);
  if (!kind) return import("./verify.mjs");
  const installed = kind === "units"
    ? import("./network/unit-project.mjs")
    : kind === "extended"
    ? import("./network/extended-project.mjs")
    : kind === "system"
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

// Evaluate release budgets exactly once, after companion services and cached
// artifacts are linked. Verification still compares every byte independently.
export async function toolchain(files) {
  const kit = await installedToolchain(files);
  return {
    ...kit,
    async buildWithArtifacts(source, log = () => {}, previewCache, options = {}) {
      const recipe = resolveBuildProfile(source, options.buildProfile);
      log("Profile  " + recipe.name + " · optimization " + (recipe.optLevel ?? "compiler default") +
        (recipe.name === "debug" ? " · DWARF 4" : ""));
      const check = recipe.name === "release" ? wasmSizeCheck(source) : undefined;
      const context = { ...options, recipe };
      if (packageProfile(source)) {
        if (options.clean) log("Cache  Clean build");
        if (options.clearCache || (options.sdk && !options.clean)) {
          const { compilerCache } = await import("./compiler-cache.mjs");
          const manifest = JSON.parse(new TextDecoder().decode(source.get("pside.json")));
          context.cache = await compilerCache({...context, extensions:manifest.network?.extensions}, log);
        }
      }
      const built = await kit.buildWithArtifacts(source, log, previewCache, context);
      stampProfile(built.files, source, recipe);
      built.buildProfile = recipe;
      check?.(built.files, log);
      return built;
    },
  };
}
