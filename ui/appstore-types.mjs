// Mirrors the App Store bundle's two aliases and five page queries. The
// checker reads the project's unmodified TS so positions point into the editor.
import { verifyPackages } from "./provider-packages.mjs";
import { prepareQueries } from "./engine.mjs";

const decode = data => new TextDecoder("utf-8",{fatal:true}).decode(data);
async function profile(project) {
  const pins = await verifyPackages(project);
  if (!pins["inputs/web"]) throw Error("Missing web dependency package.");
  return JSON.parse(decode(project.get("inputs/web/declarations.json")));
}

export async function appStoreDeclarations(project) {
  return Object.entries((await profile(project)).declarations);
}

export async function prepareAppStoreTypes(project, artifacts, build) {
  const source = new Map(project);
  for (const path of source.keys()) {
    if (path.startsWith("ui/src/generated/") || path.startsWith("ui/reader/sdk/"))
      throw Error("App Store project shadows a generated input: " + path);
  }
  const schema = "schema/live.bin";
  const sdl = "schema/live.graphql";
  // Build and Verify use schemas from the just-compiled plugin. A standalone
  // check may compile the plugin first. For editing before a build, prepare
  // queries against the project's pinned declarations without invoking Rust.
  if ((!artifacts?.has(schema) || !artifacts.has(sdl)) && build)
    artifacts = (await build()).files;
  if (artifacts) {
    for (const path of [schema,sdl]) {
      if (!artifacts.has(path)) throw Error("Missing App Store schema " + path);
      source.set(path,artifacts.get(path));
    }
  } else {
    const hints = await profile(project);
    source.set(schema,Uint8Array.from(atob(hints.schema),ch => ch.charCodeAt(0)));
    source.set(sdl,new TextEncoder().encode(hints.sdl));
  }
  await prepareQueries(source,{
    queries:"ui/src/queries", generated:"ui/src/generated", schema, sdl,
  });
  return source;
}
