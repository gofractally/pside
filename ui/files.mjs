// The browser, CLI and optional signing bridge enforce the same path rules.
export function safePath(name) {
  if (
    typeof name !== "string" ||
    !name ||
    name.length > 512 ||
    /[\\:\x00-\x1f\x7f]/.test(name) ||
    name
      .split("/")
      .some(
        (x) =>
          !x ||
          x.startsWith(".") ||
          x.trim() !== x ||
          x === "node_modules" ||
          x === "target" ||
          x === "__proto__",
      )
  )
    throw Error("Invalid project path " + name);
  return name;
}
export function textFile(name) {
  return /\.(?:cpp|hpp|rs|json|lock|css|html|js|mjs|mts|ts|jsx|tsx|graphql|md|svg|toml|txt)$|\/(?:_csp|_spa)$/.test(
    name,
  );
}
export function byteCount(files) {
  return [...files.values()].reduce((a, b) => a + b.length, 0);
}
// SHA-256 of a canonical list of paths and per-file digests. This is a local
// review fingerprint. Files computes the chain folder CID independently.
export async function fingerprint(files) {
  const digest = async (bytes) =>
    Array.from(
      new Uint8Array(await crypto.subtle.digest("SHA-256", bytes)),
      (b) => b.toString(16).padStart(2, "0"),
    ).join("");
  const list = await Promise.all(
    [...files.keys()]
      .sort()
      .map(async (key) => [safePath(key), await digest(files.get(key))]),
  );
  return digest(new TextEncoder().encode(JSON.stringify(list)));
}

// Source snapshots and ordinary apps retain the 64 MiB limit. A self-hosting
// release can additionally carry its SDK under two dedicated site paths.
// This is only a size classification. Verify rebuilds and checks every byte.
const MiB = 1024 * 1024;
export const ordinaryBytes = 64 * MiB;
export const sdkBytes = 1024 * MiB;
export const sdkFileBytes = 128 * MiB;
export const maxReleaseZip = ordinaryBytes + sdkBytes + 8 * MiB;
export function sdkAsset(path) {
  return path.startsWith("site/sdk/") || path.startsWith("site/units/sdk/");
}
export class ReleaseBudget {
  #ordinary = 0;
  #sdk = 0;
  #paths = new Set();

  add(path, size) {
    if (!Number.isSafeInteger(size) || size < 0) throw Error("Invalid file size.");
    if (sdkAsset(path)) {
      if (size > sdkFileBytes || size > sdkBytes - this.#sdk)
        throw Error("SDK assets exceed 128 MiB per file or 1 GiB in total.");
      this.#sdk += size;
    } else {
      if (size > ordinaryBytes - this.#ordinary)
        throw Error("Ordinary files and source snapshots may use up to 64 MiB.");
      this.#ordinary += size;
    }
    if (size) this.#paths.add(path);
  }

  finish({snapshot = false, zipBytes = 0} = {}) {
    const total = this.#ordinary + this.#sdk;
    if (total > ordinaryBytes || zipBytes > ordinaryBytes) {
      const has = path => this.#paths.has(path);
      const asset = path => has(path) || has(path + ".br");
      if (!has("psibase.json") || !asset("site/sdk/self-assets.json") ||
          !asset("site/sdk/rust/rustc.wasm") ||
          (snapshot && !(has("source/app.toml") && has("source/pside.lock"))))
        throw Error("Only self-hosted SDK releases may exceed 64 MiB.");
      if (zipBytes > total + 8 * MiB)
        throw Error("Excessive release ZIP overhead.");
    }
    return total;
  }
}
