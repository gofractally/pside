import { recordedProfile, stampProfile } from "../build-profiles.mjs";
// Source-only projects with a static site and explicitly declared Rust crates.
// Runs in the editor worker and in the command line kit. Only the installed
// compiler and its checked SDK libraries execute during the build.
import { checkSDK } from "./provenance.mjs";
import { fingerprint, safePath } from "./files.mjs";
import { extractSource, withSource } from "./verify.mjs";
import { sha256 } from "./interface-compat.mjs";
export { extractSource, withSource };
const decode = new TextDecoder("utf-8", { fatal: true });
const json = (files, p) => JSON.parse(decode.decode(files.get(p)));
const asset =
  /^(?:psibase\.json|profile\.json|terms-of-service\.md|appstore\/(?:listing\.md|img\/[\w.-]+\.(?:png|jpe?g|webp|svg))|site\/(?:_csp|_csp-paths|_spa|message-schema|.+\.(?:html|css|m?js|json|webmanifest|svg|png|jpe?g|gif|webp|ico|woff2?|ttf|pssz|txt)))$/;
function check(value, message) {
  if (!value) throw Error(message);
}
function site(project) {
  const app = json(project, "psibase.json"),
    account = app.account;
  const manifest = json(project, "pside.json");
  check(
    manifest.format === "units-v1" &&
      Array.isArray(manifest.units) &&
      manifest.units.length &&
      manifest.units.length <= 64,
    "Provide an ordered list of Rust crates.",
  );
  check(
    typeof account === "string" &&
      account.length <= 24 &&
      /^[a-z][a-z0-9]*(-[a-z0-9]+)*$/.test(account) &&
      !account.startsWith("x-"),
    "Invalid primary account.",
  );
  check(project.get("site/index.html")?.length, "Add site/index.html.");
  check(
    app.site?.["content-policy"] &&
      decode.decode(project.get("site/_csp")).trim() === app.site["content-policy"].trim(),
    "The site policy must match site/_csp.",
  );
  const files = new Map();
  for (const [path, bytes] of project) {
    safePath(path);
    check(
      !/(\.(wasm|rlib|rmeta|o|a|so|dll|dylib|pfx|pem|key|br|zip|gz|p12)|(^|\/)build\.rs)$/i.test(path) &&
        !(bytes[0] === 0 && bytes[1] === 97 && bytes[2] === 115 && bytes[3] === 109),
      "Remove compiled or private input " + path,
    );
    if (asset.test(path)) files.set(path, bytes);
    else
      check(
        !/^(site|appstore|release|source|server|client|cli|schema)\//i.test(path),
        "Unsupported static or generated input " + path,
      );
  }
  return { files, account };
}
async function compile(project, log, context) {
  const out = site(project);
  if (json(project, "pside.json").web !== undefined) {
    const { buildUnitWeb } = await import("./unit-web.mjs");
    await buildUnitWeb(project, out.files, log);
  }
  const { unitDriver } = await import("./unit-driver.mjs");
  const { compileUnits } = await import("./units.mjs");
  const { driver, graph } = await unitDriver(project, log, context);
  const outputs = await compileUnits(project, driver, graph, log);
  for (const [p, b] of outputs) {
    safePath(p);
    check(!out.files.has(p) && (/^(client|cli|server|schema)\//.test(p) || /^site\/[A-Za-z0-9_-]{1,80}\.wasm$/.test(p)), "Invalid generated path " + p);
    out.files.set(p, b);
  }
  return out;
}
export async function buildWithArtifacts(source, log = () => {}, previewCache, context = {}) {
  await checkSDK(source);
  return compile(source, log, context);
}
export async function verifyBundle(bundle, log = () => {}, expectedProfile) {
  const report = {
    account: null,
    source: null,
    release: null,
    locked: false,
    sdk: null,
    files: [],
    errors: [],
    ok: false,
    status: "unavailable",
  };
  try {
    const source = extractSource(bundle);
    const actual = new Map([...bundle].filter(([p]) => !p.startsWith("source/")));
    report.source = await fingerprint(source);
    report.release = await fingerprint(actual);
    report.sdk = await checkSDK(source);
    report.locked = true;
    log("Clean rebuild with SDK " + report.sdk.slice(0, 12));
    report.buildProfile = recordedProfile(source, actual, expectedProfile);
    const rebuilt = await compile(source, log, {recipe: report.buildProfile});
    stampProfile(rebuilt.files, source, report.buildProfile);
    report.account = rebuilt.account;
    for (const path of [...new Set([...actual.keys(), ...rebuilt.files.keys()])].sort()) {
      const a = actual.get(path),
        b = rebuilt.files.get(path);
      const got = a && (await sha256(a)),
        wanted = b && (await sha256(b));
      const status = !a ? "missing" : !b ? "unexpected" : got === wanted ? "match" : "changed";
      report.files.push({
        path,
        kind: asset.test(path) ? "static" : "generated",
        expected: wanted,
        actual: got,
        expectedSize: b?.length,
        actualSize: a?.length,
        status,
      });
    }
    const matched = report.files.filter((f) => f.status === "match").length;
    const changed = report.files.length - matched;
    report.counts = {
      matched,
      changed,
      unverified: 0,
      generated: report.files.filter((f) => f.status === "match" && f.kind === "generated").length,
    };
    report.ok = !changed;
    report.status = report.ok ? "verified" : "mismatch";
    report.summary = report.ok
      ? matched + " files match the rebuild"
      : changed + " files differ from the rebuild";
  } catch (e) {
    report.summary = e.message;
    report.errors.push(e.message);
  }
  return report;
}
