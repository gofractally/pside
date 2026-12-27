// Debug builds and CLI exports use the same pinned compiler, profile and cache.
// Only the disposable debugger receives probe-instrumented copies.
import { safePath } from "./files.mjs";

const utf8 = new TextDecoder("utf-8", { fatal: true });
function read(project, name) {
  if (!project.has(name)) throw Error("Missing " + name);
  return project.get(name);
}

function unitTargets(project, manifest) {
  const { account } = JSON.parse(utf8.decode(read(project, "psibase.json")));
  const units = manifest.units;
  if (!Array.isArray(units)) return [];
  const targets = [];
  const cpp = manifest.network?.cpp ?? [];
  const hasService = cpp.length || units.some((u) => u.role === "service");
  const hasPlugin = units.some((u) => u.role === "plugin");
  // A lab call enters through a plugin on the primary service. Workers run
  // directly as standalone modules. CLI views and companion accounts require
  // different hosts and remain available for offline address lookup.
  if (hasService && hasPlugin) {
    for (const [i, source] of cpp.entries()) {
      const name = account + (i ? "+1" : "");
      targets.push({
        language: "cpp", role: i ? "query" : "service", account: name,
        source: safePath(source), target: safePath("server/" + name + ".wasm"),
      });
    }
  }
  for (const u of units) {
    const source = safePath(u.root + "/src/lib.rs");
    if (u.role === "worker") {
      targets.push({ source, language: "rust", role: "module", target: safePath(u.output) });
    } else if (hasService && hasPlugin && ["service", "query", "plugin"].includes(u.role)) {
      const name = account + (u.role === "query" ? "+1" : "");
      targets.push({
        language: "rust", role: u.role, account: name, source,
        target: u.role === "plugin" ? "client/client-plugin.wasm" : safePath("server/" + name + ".wasm"),
      });
    }
  }
  return targets;
}

export function debugTargets(project) {
  const m = JSON.parse(utf8.decode(read(project, "pside.json")));
  if (m.format === "units-v1" || m.format === "network-v1")
    return unitTargets(project, m);
  if (!m.cargo) {
    return ["cpp", "rust"]
      .filter((lang) => m[lang])
      .map((language) => {
        const source = safePath(m[language]);
        const output = m.artifacts?.find((item) => item.source === source);
        return {
          source,
          language,
          role: "module",
          target: safePath(output?.path ?? "site/tables.wasm"),
        };
      });
  }
  return m.components
    .filter(({ role, language }) =>
      role === "service"
        ? language === m.implementation
        : ["query", "verify", "plugin"].includes(role),
    )
    .map(({ role, account, source, language }) => ({
      role,
      account,
      language,
      source: safePath(source),
      target:
        role === "plugin"
          ? "client/client-plugin.wasm"
          : safePath("server/" + account + ".wasm"),
    }));
}

export function selectDebugTarget(targets, path) {
  const item = targets.find((t) => [t.target, t.source, t.role].includes(path));
  if (item || !path) return item ?? targets[0];
  // A module can be split into lib.rs and several files beneath src/.
  return targets.find((t) => t.source.endsWith("/src/lib.rs") &&
    path.startsWith(t.source.slice(0, -"lib.rs".length))) ??
    (path.startsWith("shared/") ? targets.find((t) => t.role === "service") : undefined);
}

/** Never accept a project-supplied Wasm module or a previous release. */
export async function compileDebug(project, { target, log = () => {} } = {}) {
  const item = selectDebugTarget(debugTargets(project), target);
  if (!item) throw Error("No matching Rust or C++ debug target.");
  const { toolchain, checkPinned } = await import("./pinned.mjs");
  const sdk = project.has("pside.lock") ? await checkPinned(project) : undefined;
  log("Debug  " + item.source + " · DWARF 4");
  const { buildWithArtifacts } = await toolchain(project);
  const built = await buildWithArtifacts(project, log, undefined, {
    sdk, buildProfile: "debug",
  });
  const wasm = read(built.files, item.target);
  const module = await WebAssembly.compile(wasm);
  for (const section of [".debug_line", ".debug_info"])
    if (!WebAssembly.Module.customSections(module, section)[0]?.byteLength)
      throw Error(
        "No " + section + " in " + item.target + ". Rebuild with a debug-capable PsiDE SDK.",
      );
  return { ...item, wasm, root: "/work", built };
}
