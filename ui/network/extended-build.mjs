import { addRuntimeAssets } from "./extension-inputs.mjs";
// Source-only projects with a static site and explicitly declared Rust crates.
// Runs in the editor worker and in the command line kit. Only the installed
// compiler and its checked SDK libraries execute during the build.
import { localInput } from "./project.mjs";
import { safePath } from "./files.mjs";

import { sha256 } from "./interface-compat.mjs";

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
    manifest.format === "network-v1" &&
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
export async function buildSystem(project, log, context) {
  const out = site(project);
  if (json(project, "pside.json").web !== undefined) {
    const { buildUnitWeb } = await import("./unit-web.mjs");
    await buildUnitWeb(project, out.files, log);
  }
  const { unitDriver } = await import("./unit-driver.mjs");
  const { compileUnits } = await import("./system-units.mjs");
  const { driver, graph } = await unitDriver(project, log, context);
  const {network} = json(project,"pside.json");
  await addRuntimeAssets(network,out.files);
  check(/^[A-Z][A-Za-z0-9]{0,47}$/.test(network.name) && !network.companions?.length, "Invalid system package name or unit layout.");
  for(const [id,hash] of Object.entries(network.extensions??{})) {
    check(/^[a-z][a-z0-9-]{0,30}$/.test(id) && /^[a-f0-9]{64}$/.test(hash), "Invalid SDK extension lock.");
    const root="sdk/extensions/"+id+"/";
    const manifest=await localInput(root+"manifest.json");
    check(await sha256(manifest)===hash, "Install the pinned "+id+" SDK extension.");
    const items=JSON.parse(decode.decode(manifest));
    for (const [path,digest] of Object.entries(items.files)) {
      check(/^(?:lib[a-zA-Z0-9_]+-[a-f0-9]{16}\.rlib|[a-zA-Z0-9_]+-[a-f0-9]{16}\.wasm)$/.test(path), "Invalid SDK library.");
      const filename="/deps/"+path;
      const bytes=await localInput(root+digest);
      check(await sha256(bytes)===digest, "Changed library "+path);
      const existing=driver.fs.readFile(filename);
      if (existing) check(await sha256(existing)===digest, "Conflicting library "+path);
      else driver.fs.writeFile(filename,bytes);
      if(items.expose.includes(path) && !graph.files.some(f=>f.path===filename))
        graph.files.push({path:filename,sha256:digest});
    }
  }
  const outputs = await compileUnits(project, driver, graph, log);
  for (const [p, b] of outputs) {
    safePath(p);
    check(!out.files.has(p) && (/^(client|cli|server|schema)\//.test(p) || /^site\/[A-Za-z0-9_-]{1,80}\.wasm$/.test(p)), "Invalid generated path " + p);
    out.files.set(p, b);
  }
  if (json(project,"psibase.json").site?.["single-page"] && json(project,"pside.json").web) {
    const html=decode.decode(out.files.get("site/index.html")).replace(/(href|src)="\.\/(app\.(?:js|css))"/g,'$1="/$2"');
    out.files.set("site/index.html",new TextEncoder().encode(html));
  }
  return out;
}
