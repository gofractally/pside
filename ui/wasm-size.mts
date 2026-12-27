import { safePath } from "./files.mjs";
import type { SourceFiles } from "./typecheck.mjs";

const config = "wasm-size.json";
const invalid = (reason: string): never => { throw Error(config + " · " + reason); };
const object = (v: unknown): v is Record<string, unknown> =>
  v !== null && typeof v === "object" && !Array.isArray(v);
const limit = (key: string, n: unknown) =>
  typeof n === "number" && Number.isSafeInteger(n) && n >= 0
    ? n : invalid("Use a nonnegative integer byte limit for " + key + ".");

// Parse before compilation. A project may cap the whole release, individual
// paths, or both. A per-path budget also asserts that the artifact exists.
function readBudget(bytes?: Uint8Array) {
  const artifacts = new Map<string, number>();
  if (!bytes) return { artifacts, total: undefined };
  if (bytes.byteLength > 256 * 1024) invalid("Keep the budget within 256 KiB.");
  let text: string, value: unknown;
  try {
    text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    value = JSON.parse(text);
  } catch {
    return invalid("Expected UTF-8 JSON.");
  }
  if (!object(value)) return invalid("Expected an object.");
  for (const key of Object.keys(value))
    if (key !== "total" && key !== "artifacts") invalid("Unknown field " + key);
  const total = value.total === undefined ? undefined : limit("total", value.total);
  if (value.artifacts !== undefined) {
    if (!object(value.artifacts) || !Object.keys(value.artifacts).length)
      return invalid("Provide a nonempty artifacts map.");
    for (const [path, size] of Object.entries(value.artifacts)) {
      try { safePath(path); } catch { return invalid("Invalid artifact path."); }
      if (path.startsWith("source/") || !path.endsWith(".wasm"))
        invalid("Use a release .wasm path for " + path);
      artifacts.set(path, limit(path, size));
    }
  }
  if (total === undefined && !artifacts.size) invalid("Specify total or artifacts.");
  // Only these two levels of keys and numeric leaves are allowed. Count the
  // original keys to catch duplicates, including differently escaped spellings.
  if ((text.match(/"(?:[^"\\]|\\.)*"\s*:/g) ?? []).length !== Object.keys(value).length + artifacts.size)
    invalid("Remove duplicate fields or artifact paths.");
  return { total, artifacts };
}

// Inspect final byte views in place, before source snapshots or compression.
// No module parsing, instantiation, buffer copies or cache entries are needed.
export function wasmSizeCheck(source: SourceFiles) {
  const budget = readBudget(source.get(config));
  return (files: SourceFiles, log: (line: string) => void) => {
    const failures: string[] = [];
    const quantity = (n: number) => n + (n === 1 ? " byte" : " bytes");
    const report = (path: string, size: number, max?: number) => {
      const detail = path + " · " + quantity(size) +
        (max === undefined ? "" : " · limit " + max);
      if (max !== undefined && size > max)
        failures.push(detail + " · " + quantity(size - max) + " over");
      log("Wasm  " + detail);
    };
    const paths = [...files.keys()].filter(p => p.endsWith(".wasm") && !p.startsWith("source/")).sort();
    let total = 0;
    for (const path of paths) {
      const size = files.get(path)!.byteLength;
      total += size;
      report(path, size, budget.artifacts.get(path));
    }
    for (const path of budget.artifacts.keys())
      if (!files.has(path)) failures.push("Missing release artifact " + path);
    if (paths.length || budget.total !== undefined) report("Total", total, budget.total);
    if (failures.length)
      throw Error("Wasm size check failed · " + config + "\n" + failures.join("\n"));
  };
}
