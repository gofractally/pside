type Tree = Map<string, Uint8Array>;
export type ProfileName = "debug" | "release";
export type Optimization = "0" | "1" | "2" | "3" | "s" | "z";
export type BuildProfile = Readonly<{ name: ProfileName; optLevel?: Optimization }>;
export const settingsFile = "build-profiles.json";
export const outputProfile = "build-profile.json";
const encoder = new TextEncoder();
const decoder = new TextDecoder("utf-8", { fatal: true });

export function profileName(value: unknown): ProfileName {
  if (value !== "debug" && value !== "release") throw Error("Select the debug or release profile.");
  return value;
}
function fields(value: unknown, allowed: string[]) {
  if (!value || typeof value !== "object" || Array.isArray(value) ||
      Object.keys(value).some(key => !allowed.includes(key)))
    throw Error(settingsFile + " expects an object with only " + allowed.join(", ") + ".");
  return value as Record<string, unknown>;
}
function level(value: unknown): Optimization | undefined {
  if (value === undefined) return;
  if ((typeof value !== "string" && typeof value !== "number") || !/^[0123sz]$/.test(String(value)))
    throw Error(settingsFile + " optLevel must be 0, 1, 2, 3, s or z.");
  return String(value) as Optimization;
}
export function resolveBuildProfile(files: Tree, override?: unknown): BuildProfile {
  const data = files.get(settingsFile);
  let name: ProfileName = "release", debug: Optimization = "0", release: Optimization | undefined;
  if (data) {
    if (data.length > 4096) throw Error(settingsFile + " exceeds 4 KiB.");
    const text = decoder.decode(data);
    const config = fields(JSON.parse(text), ["default", "debug", "release"]);
    if (config.default !== undefined) name = profileName(config.default);
    let count = Object.keys(config).length;
    for (const key of ["debug", "release"]) {
      if (config[key] === undefined) continue;
      const section = fields(config[key], ["optLevel"]);
      count += Object.keys(section).length;
      const opt = level(section.optLevel);
      if (key === "debug") debug = opt ?? "0";
      else release = opt;
    }
    if ((text.match(/"(?:[^"\\]|\\.)*"\s*:/g) ?? []).length !== count)
      throw Error("Duplicate settings in " + settingsFile + ".");
  }
  if (override !== undefined) name = profileName(override);
  const optLevel = name === "debug" ? debug : release;
  return Object.freeze(optLevel === undefined ? { name } : { name, optLevel });
}
export function profileBytes(profile: BuildProfile) {
  return encoder.encode(JSON.stringify({ format: 1, name: profile.name, optLevel: profile.optLevel ?? "default" }) + "\n");
}
export function stampProfile(files: Tree, source: Tree, profile: BuildProfile) {
  if (files.has(outputProfile)) throw Error(outputProfile + " is reserved for the compiler.");
  if (source.has(settingsFile) || profile.name === "debug") files.set(outputProfile, profileBytes(profile));
}
export function recordedProfile(source: Tree, files: Tree, expected?: unknown) {
  const bytes = files.get(outputProfile);
  if (bytes && bytes.length > 256) throw Error("Oversized " + outputProfile);
  if (!bytes && source.has(settingsFile)) throw Error("Missing " + outputProfile);
  const name = bytes ? profileName(JSON.parse(decoder.decode(bytes))?.name) : "release";
  const profile = resolveBuildProfile(source, name);
  if (expected !== undefined && profileName(expected) !== name)
    throw Error("Expected " + expected + " but the build uses " + name + ".");
  if (bytes) {
    const canonical = profileBytes(profile);
    if ((name === "release" && !source.has(settingsFile)) ||
        canonical.length !== bytes.length || canonical.some((x, i) => x !== bytes[i]))
      throw Error(outputProfile + " differs from the source recipe.");
  }
  return profile;
}
