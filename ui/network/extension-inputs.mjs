// Additional, immutable SDK inputs. A checkout can select a digest but
// cannot provide executable bytes or choose a URL on the compiler host.
import { localInput } from "./project.mjs";
import { sha256, json, pack } from "./interface-compat.mjs";
import { checkDependencies as check, catalogSchemas } from "./interface-project.mjs";

async function read(folder, digest) {
  if (!/^[0-9a-f]{64}$/.test(digest)) throw Error("Invalid SDK input digest");
  const bytes = await localInput("sdk/extensions/" + folder + "/" + digest);
  if ((await sha256(bytes)) !== digest) throw Error("Changed SDK " + folder + " input.");
  return bytes;
}
export async function addRuntimeAssets(network, files) {
  const entries = Object.entries(network.assets ?? {});
  if (entries.length > 12) throw Error("Too many runtime libraries");
  for (const [name, digest] of entries) {
    if (!/^site\/[A-Za-z0-9_-]{1,80}\.wasm$/.test(name) || files.has(name))
      throw Error("Invalid or duplicate runtime library " + name);
    const bytes = await read("assets", digest);
    if (!WebAssembly.validate(bytes)) throw Error("Invalid runtime library " + name);
    files.set(name, bytes);
  }
}
export async function checkDependencies(files, options = {}) {
  const extra = files.has("pside.json") && json(files.get("pside.json")).network?.contracts;
  if (!extra || options.network || options.target) return check(files, options);
  const catalog = await catalogSchemas();
  const target = {
    async contract(id) {
      if (Object.hasOwn(catalog,id)) return pack(catalog[id]);
      if (!Object.hasOwn(extra,id)) throw Error("No SDK contract for @" + id);
      return read("contracts", extra[id]);
    }
  };
  return check(files, {target});
}
