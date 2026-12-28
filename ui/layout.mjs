import { projectPlan } from "./app-plan.mjs";
import { staticOutput } from "./app-kit.mjs";
const destinations = new Map([
  ["appstore/profile.json", "profile.json"],
  ["appstore/terms.md", "terms-of-service.md"],
  ["appstore/listing.md", "appstore/listing.md"],
  ["appstore/icon.svg", "appstore/img/icon.svg"],
  ["appstore/banner.svg", "appstore/img/banner.svg"],
  ["ui/_csp", "site/_csp"],
  ["ui/_spa", "site/_spa"],
  ["ui/_csp-paths", "site/_csp-paths"],
]);
export function releasePath(path) {
  if (/^appstore\/screenshots\/[\w.-]+\.(?:jpe?g|png|webp)$/i.test(path))
    return "appstore/img/" + path.split("/").pop();
  return destinations.get(path);
}

export function sourceLayout(files) {
  const {app} = projectPlan(files);
  const inputs = new Map(files);
  const out = staticOutput(app,files);
  for (const [name,data] of files) {
    if (name.startsWith("release/") || /^ui\/_(?:csp|spa)$/.test(name))
      throw Error("Remove " + name + " and describe the deployment in app.toml.");
    const dest = releasePath(name);
    if (dest && dest !== name) {
      if (out.has(dest)) throw Error("Duplicate input for " + dest);
      out.delete(name);
      out.set(dest,data);
    }
  }
  if (files.has("ui/index.html")) {
    if (files.has("index.html")) throw Error("Choose one index.html.");
    inputs.set("index.html",files.get("ui/index.html"));
  }
  for (const [name,data] of out) inputs.set("release/"+name,data);
  return inputs;
}

export function checkComponents(files, manifest, account) {
  if (manifest.components === undefined) return;
  if (
    !Array.isArray(manifest.components) ||
    manifest.components.length === 0 ||
    manifest.components.length > 64
  )
    throw Error("Invalid application components.");
  const seen = new Set();
  for (const part of manifest.components) {
    if (
      !part ||
      ![
        "service",
        "query",
        "verify",
        "plugin",
        "api",
        "types",
        "cli",
        "ui",
        "module",
      ].includes(part.role) ||
      !["cpp", "rust", "tsx"].includes(part.language) ||
      !files.has(part.source) ||
      seen.has(part.source) ||
      !part.source.endsWith(
        "." + (part.language === "rust" ? "rs" : part.language),
      ) ||
      !/^[a-z][a-z0-9-]*(?:\+[0-9]+)?$/.test(part.account) ||
      !Array.isArray(part.dependencies) ||
      part.dependencies.some((s) => typeof s !== "string" || !s)
    )
      throw Error("Invalid application component " + part?.source);
    if (
      part.role === "module" &&
      (part.source !== manifest[part.language] || part.account !== account)
    )
      throw Error("The declared module does not match the app build.");
    seen.add(part.source);
  }
  if (
    !manifest.components.some(
      (p) =>
        p.role === "ui" && p.source === manifest.entry && p.account === account,
    )
  )
    throw Error("The UI component must identify this app's entry point.");
}
