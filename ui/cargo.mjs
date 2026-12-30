import { projectPlan } from "./app-plan.mjs";
// Two-pass build of pinned app packages. The first API rlib breaks
// the include_bytes! cycle. Only regenerated schemas feed the shipped code.
import { optimizeService } from "./cargo-opt.mjs";
import { cargoDriver, withCargoInputs } from "./cargo-driver.mjs";
import { serviceSchemas } from "./cargo-schema.mjs";
import { embedSchemas, verifySchemas } from "./schema.mjs";

function profile(settings) {
  const account = settings.components?.find(c=>c.role==="service")?.account;
  const validator = settings.validator;
  const cli = settings.components?.some(c=>c.role==="cli");
  const modules = {
    [account]: "server/" + account + ".wasm",
    ["r-" + account]: "server/" + account + "-query.wasm",
    ...(validator ? { [validator]: "server/"+account+"-validate.wasm" } : {}),
    [account + "-client-plugin"]: "client/client-plugin.wasm",
    ...(cli ? { [account+"-cli-view"]: "cli/cli.wasm" } : {}),
  };
  const interfaces = {
    [account]: {
      "service.schema.json": "schema/" + account + ".json",
      "ui-events.json": "schema/" + account + ".ui-events.json",
    },
    ["r-" + account]: {
      "service.schema.json": "schema/" + account + "-rpc.json",
      "node.graphql": "schema/node.graphql",
      "node.bin": "client-plugin/api/node.bin",
    },
    ...(validator ? { [validator]: { "service.schema.json": "schema/"+account+"-validate.json" } } : {}),
    [account + "-client-plugin"]: {
      "node.bin": "client-plugin/api/node.bin",
      "node.graphql": "schema/node.graphql",
      "schema.bin": "schema/schema.bin",
      "schema.graphql": "schema/schema.graphql",
    },
    [account+"-cli-view"]: {
      "schema.bin": "client-plugin/api/schema.bin",
      "schema.graphql": "client-plugin/api/schema.graphql",
    },
  };
  return {
    account,
    modules,
    interfaces,
    ...serviceSchemas(account,validator),
  };
}
export function validateCargo(project, m, app) {
  const { account, modules, paths } = profile(m);
  const languages = m.components.some(c=>c.role==="service" && c.language==="cpp") ? ["rust","cpp"] : ["rust"];
  if (
    m.cargo!=="service-v1" ||
    !languages.includes(m.implementation) ||
    !languages.every((language) =>
      m.components?.some(
        (p) =>
          p.role === "service" &&
          p.language === language &&
          p.account === app.account &&
          p.source ===
            "services/" + account + (language === "cpp" ? ".cpp" : ".rs") &&
          project.has(p.source),
      ),
    ) ||
    app.account !== account ||
    !m.entry || m.generated !== "ui/generated" || m.queries !== "ui/queries" ||
    ![...project.keys()].some(p=>/^ui\/queries\/.+\.graphql$/.test(p)) ||
    m.schema !== "schema/schema.bin" ||
    m.sdl !== "schema/schema.graphql" ||
    m.rust ||
    m.cpp ||
    m.artifacts ||
    !m.queries
  )
    throw Error("Unsupported Cargo build profile or schema layout.");
  for (const name of [...paths, ...Object.values(modules)]) {
    if (project.has(name) || project.has("release/" + name))
      throw Error(
        "Remove generated input " + name + " before building from source.",
      );
  }
  const pins = project.has("dependencies.lock") ?
    JSON.parse(new TextDecoder().decode(project.get("dependencies.lock"))).packages ?? {} : {};
  for (const path of project.keys()) {
    // Pinned test fixtures never enter the compiler volume or its outputs.
    if (path.startsWith("inputs/") && Object.hasOwn(pins,path.split("/").slice(0,2).join("/"))) continue;
    const provided = /^(libraries\/[A-Za-z0-9_-]+)\/schema\.bin$|^(deps\/[a-z0-9+-]+)\/query\.bin$/.exec(path);
    if (provided && Object.hasOwn(pins,provided[1] ?? provided[2])) continue;
    if (
      /\.(?:rlib|rmeta|wasm|o|so|dylib|dll|bin|a)$/i.test(path) ||
      path.endsWith("/build.rs") ||
      path === "build.rs"
    )
      throw Error(
        "Unexpected build input in the locked Cargo profile: " + path,
      );
  }
}
export async function buildCargo(project, log = () => {}, observe, cache) {
  return withCargoInputs(
    (attempt) =>
      compileCargo(project, log, attempt, observe ? undefined : cache),
    log,
    observe,
  );
}
async function compileCargo(project, log, attempt, cache) {
  const driver = await cargoDriver(project, log, attempt, cache);
  const { root } = driver;
  const { account, modules, interfaces, paths, generator, generate, externs } =
    profile(projectPlan(project).manifest);
  const files = new Map();
  driver.fs.writeFile(root + "/client-plugin/api/schema.bin", new Uint8Array());
  await driver.libraries([...driver.units]
    .filter(([, unit]) => !unit.types.includes("cdylib")).map(([name]) => name));
  await driver.package();
  const deps = Object.fromEntries(
    externs.map((name) => [
      name,
      name === "psio"
        ? driver.units.get(account).externs.psio
        : "@" + name.replaceAll("_", "-"),
    ]),
  );
  const generated = await driver.helper("schema_generator", generator, deps);
  const schemas = await generate(driver.tools.schema(generated));
  for (const path of paths) {
    const data = schemas.get(path);
    if (!data?.length) throw Error("Missing generated " + path);
    driver.fs.writeFile(root + "/" + path, data);
    files.set(path, data);
  }
  log("Schema  " + schemas.size + " records from Rust types");
  driver.nextPass();
  // The client targets need the regenerated API. The server wrappers
  // only need their own published rlibs and can start immediately.
  const api = [account + "-client-api", null];
  const [, ...outputs] = await driver.batch([api, ...Object.entries(modules)], async ([name, path]) => {
    if (!path) {
      await driver.compile(name);
      return;
    }
    let code;
    if (path.startsWith("server/")) {
      let linked;
      if (
        name === account &&
        projectPlan(project).manifest
          .implementation === "cpp"
      ) {
        const { compileCppService } = await import("./cpp-service.mjs");
        const { generateBindings } = await import("./interface-bindings.mjs");
        const bindings = generateBindings(schemas.get("schema/"+account+".json"), {bindings:project.get("bindings.json")});
        if (![...bindings.keys()].some(path=>path.startsWith("cpp/include/services/user/")))
          throw Error("Missing generated "+account+" interface");
        linked = await compileCppService(
          project,
          "services/"+account+".cpp",
          log,
          cache,
          bindings,
        );
      } else linked = await driver.service(name);
      const optimize = () => {
        log("wasm-opt  " + name + " · Binaryen 133");
        return optimizeService(linked);
      };
      code = driver.tools.finish(
        cache
          ? await cache.run("wasm-opt " + name, ["wasm-opt"], linked, optimize)
          : await optimize(),
      );
    } else code = driver.tools.client(await driver.compile(name, "cdylib"));
    const records = new Map(
      Object.entries(interfaces[name]).map(([key, input]) => [
        key,
        schemas.get(input),
      ]),
    );
    const wasm = embedSchemas(code, records);
    verifySchemas(wasm, records);
    log("Wasm  " + path + " · " + wasm.length + " bytes");
    return [path, wasm];
  }, ([, path]) => path && !path.startsWith("server/") ? [api] : []);
  for (const [path, wasm] of outputs) files.set(path, wasm);
  return { files, schemas };
}
