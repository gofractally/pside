import { projectPlan } from "./app-plan.mjs";
import { profileIdentity } from "./sdk-identity.mjs";
// A detached statement about one reproducible web build. The eventual
// listing must obtain and rebuild the source independently of the claimant.
import { localInput } from "./project.mjs";
import { fingerprint, safePath } from "./files.mjs";
const readJson = (b) =>
  JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(b));
export function profile(files) {
  const m = projectPlan(files).manifest;
  if (m.selfHost !== undefined) return "self";
  if (m.cargo !== undefined) return "cargo";
  if (m.rust && m.cpp) throw Error("Use one module language per project.");
  return m.rust ? "rust" : m.cpp ? "cpp" : "web";
}
export async function checkSDK(files, read = localInput) {
  const kind = profile(files);
  if (!files.has("pside.lock"))
    throw Error(
      "Add the SDK lock and commit your source before creating a build record.",
    );
  const lock = readJson(files.get("pside.lock"));
  if (
    lock.format !== 2 ||
    !/^b[a-z2-7]{58}$/.test(lock.handle) ||
    (lock.locations !== undefined && (!Array.isArray(lock.locations) ||
      lock.locations.some(url => typeof url !== "string" || !url))) ||
    Object.keys(lock).some(k=>!["format","profile","sdk","handle","locations"].includes(k)) ||
    lock.profile !== "pside-" + kind ||
    !/^[a-f0-9]{64}$/.test(lock.sdk)
  )
    throw Error("Unsupported pside.lock.");
  const inputs = readJson(await read("sdk/" + kind + "-inputs.json"));
  const actual = await profileIdentity(kind,
    new Map(
      await Promise.all(
        inputs.map(async (path) => [safePath(path), await read(path)]),
      ),
    ),
  );
  if (actual.sdk !== lock.sdk || actual.handle !== lock.handle)
    throw Error(
      "The SDK differs from pside.lock. Restore the pinned inputs before release.",
    );
  if (kind === "self" && !inputs.includes("sdk/cargo/app-rust.json"))
    throw Error("This SDK lacks the platform libraries for this self-build. Select a matching platform SDK.");
  return actual.sdk;
}
export async function record(files, result, commit, tree, sdk) {
  if (!/^[a-f0-9]{40}$/.test(commit) || !/^[a-f0-9]{40}$/.test(tree))
    throw Error("A full Git commit and tree ID are required.");
  return {
    format: 1,
    account: result.account,
    source: { git: "sha1", commit, tree, files: await fingerprint(files) },
    profile: profile(files),
    sdk,
    release: await fingerprint(result.files),
  };
}
export const recordText = (value) => JSON.stringify(value, null, 2) + "\n";
