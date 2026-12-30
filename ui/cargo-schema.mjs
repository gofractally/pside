// Build this private cdylib from the same rlibs as the deployable
// modules. Its inputs are Rust type descriptions, never fixture files.
function generator(account, verify) {
  return String.raw`
use ${account}::service_wasm_interface::psibase::{ServiceInfo, ToServiceSchema};
use psio::graphql::{schema_of, service::published_schema, to_sdl};
use ${account}_client_api::live::Root;
use ${account}_core::query::Query;
type App = ${account}::service_wasm_interface::Wrapper;
type Rpc = r_${account}::service_wasm_interface::Wrapper;
${verify ? "type Verify = "+verify+"::service_wasm_interface::Wrapper;" : ""}

fn service<T: ToServiceSchema>(flags: Vec<String>, server: Option<${account}::service_wasm_interface::psibase::AccountNumber>) -> Vec<u8> {
    psio::to_ijson(&ServiceInfo { flags, server, schema: Some(T::schema()) }).into_bytes()
}

#[no_mangle]
pub extern "C" fn pside_schema(index: u32) -> u64 {
    let bytes = match index {
        0 => published_schema::<Root>().unwrap().0,
        1 => to_sdl(&schema_of::<Root>().unwrap()).into_bytes(),
        2 => published_schema::<Query>().unwrap().0,
        3 => Rpc::query_sdl().unwrap().into_bytes(),
        4 => service::<App>(vec![], Some(Rpc::SERVICE)),
        5 => service::<Rpc>(vec![], None),
        ${verify ? '6 => service::<Verify>(vec![], None),' : ""}
        7 => psio::to_ijson(&App::ui_events_schema().unwrap()).into_bytes(),
        _ => return 0,
    };
    let bytes = Box::leak(bytes.into_boxed_slice());
    ((bytes.len() as u64) << 32) | (bytes.as_ptr() as u64)
}
`;
}

// The macro and the TypeScript compiler consume the same publication at
// different locations. Emit both from one compiled result. No publisher
// supplies the generator, validator code or output paths.
export function serviceSchemas(account, validator) {
  if (!/^[a-z][a-z0-9]{0,23}$/.test(account ?? "") ||
      (validator!==undefined && !/^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/.test(validator)))
    throw Error("Invalid service or validator name.");
  const verify = validator?.replaceAll("-", "_");
  const outputs = [
    ["client-plugin/api/schema.bin", "schema/schema.bin"],
    ["client-plugin/api/schema.graphql", "schema/schema.graphql"],
    ["client-plugin/api/node.bin"],
    ["schema/node.graphql"],
    ["schema/"+account+".json"],
    ["schema/"+account+"-rpc.json"],
    verify ? ["schema/"+account+"-validate.json"] : [],
    ["schema/"+account+".ui-events.json"],
  ];
  return {
    externs:["psio",account+"_core",account+"_client_api",account,"r_"+account,...(verify?[verify]:[])],
    paths:outputs.flat().sort(),
    generator:generator(account,verify),
    generate:compiled=>generateSchemas(compiled,outputs,account),
  };
}

const text = new TextDecoder("utf-8", { fatal: true });
const maxBytes = 4 * 1024 * 1024;
function validate(index, bytes, account, path) {
  if (index === 0 || index === 2) return;
  const content = text.decode(bytes);
  if (index === 1 || index === 3) {
    if (!/\btype Query\s*\{/.test(content))
      throw Error("Missing PQL query root in " + path);
    return;
  }
  const doc = JSON.parse(content);
  const service = [account, account + "+1", account + "+255", account][index - 4];
  const schema = index === 7 ? doc : doc?.schema;
  if (
    schema?.service !== service ||
    !Array.isArray(schema.types?.types) ||
    (index !== 7 && (!schema.actions || !Array.isArray(doc.flags)))
  )
    throw Error("Invalid " + service + " schema in " + path);
}

// The ABI conformance probe only exports the reflected contracts of the
// generated Rust wrappers. Reuse the same capability-free execution host.
export function generateBindingSchemas(generator, services) {
  return generateSchemas(generator, services.map(name => [name]), null, (i, data) => {
    const schema = JSON.parse(text.decode(data));
    if (schema?.service !== services[i] || !Array.isArray(schema.types?.types) || !schema.actions)
      throw Error("Invalid binding schema for " + services[i]);
  });
}
export async function generateSchemas(generator, indexPaths, account, check = validate) {
  const mod = await WebAssembly.compile(generator);
  const wasi = Object.create(null);
  let memory;
  Object.assign(wasi, {
    // Rust initializes HashMap state through random_get. Stable bytes keep
    // this compiler-only hash seed independent of the build host.
    random_get(ptr, len) {
      new Uint8Array(memory.buffer, ptr >>> 0, len >>> 0).fill(0);
      return 0;
    },
    environ_sizes_get(count, size) {
      const view = new DataView(memory.buffer);
      view.setUint32(count >>> 0, 0, true);
      view.setUint32(size >>> 0, 0, true);
      return 0;
    },
    environ_get() {
      return 0;
    },
    // A libc preopen scan sees an empty descriptor table (WASI EBADF).
    fd_prestat_get() {
      return 8;
    },
    fd_prestat_dir_name() {
      return 8;
    },
    fd_write() {
      return 8;
    },
    proc_exit(code) {
      throw Error("Schema generator stopped with " + code);
    },
  });
  for (const item of WebAssembly.Module.imports(mod)) {
    if (
      item.module !== "wasi_snapshot_preview1" ||
      item.kind !== "function" ||
      !Object.hasOwn(wasi, item.name)
    )
      throw Error(
        "Unsupported schema generator import " + item.module + "." + item.name,
      );
  }
  const { exports } = await WebAssembly.instantiate(mod, {
    wasi_snapshot_preview1: wasi,
  });
  memory = exports.memory;
  if (
    !(memory instanceof WebAssembly.Memory) ||
    typeof exports.pside_schema !== "function"
  )
    throw Error("Missing schema generator ABI");
  exports._initialize?.();
  const result = new Map();
  for (const [index, paths] of indexPaths.entries()) {
    if (!paths.length) continue;
    const span = exports.pside_schema(index);
    if (typeof span !== "bigint") throw Error("Invalid schema generator ABI");
    const ptr = Number(span & 0xffffffffn),
      length = Number(span >> 32n);
    if (
      length < 1 ||
      length > maxBytes ||
      ptr + length > memory.buffer.byteLength
    )
      throw Error("Invalid schema bounds for " + paths[0]);
    const bytes = new Uint8Array(memory.buffer, ptr, length);
    check(index, bytes, account, paths[0]);
    for (const path of paths) result.set(path, bytes.slice());
  }
  return result;
}
