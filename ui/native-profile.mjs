// An empty application gets only build metadata. No implementation, schema,
// test oracle or prebuilt app binary comes from the development environment.
import { localInput } from "./project.mjs";
export const nativeProfile = "service-v1";
const enc = new TextEncoder();
const reserved = new Set("tickets accounts transact tokens nft supervisor auth user home psi carol bob alice other door appstore code verify cli core psibase psio self crate super pub mod struct fn use type static enum main std alloc test async await dyn move".split(" "));

export function nativeName(name) {
  if (typeof name !== "string" || !/^[a-z][a-z0-9]{1,11}$/.test(name) || reserved.has(name))
    throw Error("Choose an unused lowercase Rust account (2–12 letters and digits).");
  return name;
}
function toml(v) {
  if (Array.isArray(v)) return "[" + v.map(toml).join(", ") + "]";
  if (v && typeof v === "object")
    return "{ " + Object.entries(v).map(([k,x]) => k+" = "+toml(x)).join(", ") + " }";
  return JSON.stringify(v);
}
function manifest(doc) {
  return enc.encode(Object.entries(doc).map(([section, entries]) =>
    "["+section+"]\n"+Object.entries(entries).map(([k,v]) => k+" = "+toml(v)+"\n").join("")).join("\n"));
}

// Derive each manifest directly from the project's chosen name. Application
// libraries are added later, when the developer locks a provider export.
export async function nativeManifests(name) {
  const a = nativeName(name);
  const shared = {workspace:true};
  const hack = {"psibase-user-workspace-hack":shared};
  const core = {[a+"-core"]:{path:"../core"}};
  const common = {psio:shared,psibase:shared,serde:shared,...hack};
  const crate = (name,path,dependencies,client=false) => ({
    package:{name,edition:shared,version:shared,publish:shared},
    lib:{path,"crate-type":client ? ["cdylib","rlib"] : ["rlib"]},
    dependencies,
  });
  const docs = {
    "core/Cargo.toml":crate(a+"-core","../shared/"+a+"_types.rs",common),
    "service/Cargo.toml":crate(a,"../services/"+a+".rs",{
      ...core,...common,psibase_service:shared,psibase_macros:shared,"async-graphql":shared,
    }),
    "query-service/Cargo.toml":crate("r-"+a,"../services/"+a+"_query.rs",{
      [a]:{path:"../service"},...core,...common,psibase_service:shared,
    }),
    "client-plugin/api/Cargo.toml":crate(a+"-client-api","../../shared/"+a+"_api.rs",{
      psio:shared,psibase_client_plugin:shared,
    }),
    "client-plugin/Cargo.toml":crate(a+"-client-plugin","../client/"+a+"_plugin.rs",{
      [a+"-client-api"]:{path:"api"},...core,psio:shared,psibase:shared,
      psibase_client_plugin:shared,"event-wire":shared,"psio-pql-macros":shared,
    },true),
  };
  const project = new Map();
  for (const [file, doc] of Object.entries(docs)) {
    doc.package.description = doc.package.name;
    project.set(file,manifest(doc));
  }
  project.set("Cargo.toml",manifest({
    package:{name:a+"-pkg", edition:{workspace:true},version:{workspace:true},publish:{workspace:true}},
    "package.metadata.psibase":{"package-name":a,services:[a]},
    lib:{path:a+"_package.rs","crate-type":["rlib"]},
    dependencies:{[a]:{path:"service"},["r-"+a]:{path:"query-service"},"psibase-user-workspace-hack":{workspace:true}}
  }));
  return {project,docs};
}

export async function configureNative(a, title) {
  const {project}=await nativeManifests(a);
  const component = (role, source, dependencies=[]) => ({
    role,account:role==="query"?a+"+1":a,language:role==="ui"?"tsx":"rust",source,dependencies
  });
  const components=[
    component("types","shared/"+a+"_types.rs"),
    component("service","services/"+a+".rs"),
    component("query","services/"+a+"_query.rs",[a]),
    component("api","shared/"+a+"_api.rs",[a+"+1"]),
    component("plugin","client/"+a+"_plugin.rs",[a,"home"]),
    component("ui","ui/main.tsx",[a,"home"])
  ];
  const label = typeof title === "string" && title.trim() ? title.trim().slice(0,60) : a;
  project.set("app.toml", enc.encode(`account = ${JSON.stringify(a)}
name = ${JSON.stringify(label)}

[service]

[query]
source = "query-service"

[plugin]

[pages]
entry = "ui/main.tsx"
`));
  project.set("pside.lock",await localInput("sdk/cargo.lock"));
  return {project,inputs:[a+"_package.rs",...components.map(c=>c.source),"ui/index.html","ui/queries/*.graphql"]};
}
