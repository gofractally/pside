// BUILD is provided by offline-prepare.mjs. This worker's scope covers only a
// private, disconnected route. Ordinary Home, account and app loads bypass it.
// Network SDK offline assets (tools/network-sdk.mjs)
BUILD.files.push(
  ["network/cargo-driver.mjs","9c82d9f0599d2dbd22a409f76620937f33d140ea6ad74f99cb56e4c2d379ad67",25236,"rust"],
  ["network/cargo-opt.mjs","978278b72b5173edce3d9859c504ad84978d0afe61d92115bd31b619fbcd41cb",34,"rust"],
  ["network/cargo-schema.mjs","09c4739cd29596d51e3405593325d8b8ee84d5edc3eeeee39e838808eeaa805e",7007,"rust"],
  ["network/cargo.mjs","ab26a76889c42c6bdf6e5b17656fd30b50dbe6894067e68ae9f5cb471c4acf3d",7180,"rust"],
  ["network/compiler-cache.mjs","39ddfbcfa55c0440b9ad946d42ea668cabdf8502c40d3a31ed58ec9ebaa22c14",39,"rust"],
  ["network/cpp-service.mjs","7403492c71fba5015a892c1055ff7b46fc9025eb7d2cb707ca17bf524949e604",36,"rust"],
  ["network/cpp.mjs","8969b2278ae1aa0f7b4f54ca2bc9819f209bdad6592e96e1a717b78081a747d0",28,"rust"],
  ["network/engine.mjs","4a9404f271f1a7eb82e858dbecb72717a0b2de42ea1f98c697f4539924237a73",31,"rust"],
  ["network/extended-build.mjs","ad6f2359ec4048c0d4f849e72a2f616d6cb0386b199e208f28e44cbc8fc2d25b",4672,"rust"],
  ["network/extended-pinned.mjs","4354db36614d7bcc1028a4c8022101f65107fa11deb4b574ab62a9efb54febe5",1564,"rust"],
  ["network/extended-project.mjs","55a7a6f3580173485e1c9bfe7a16f7a5f02cb98a9a8dcc5bb42339ec51cca1f7",5944,"rust"],
  ["network/extension-inputs.mjs","5ba762d5fd5e03f0d9ad78851b36a8f299551209a4397552357a5809bb9975c9",1729,"rust"],
  ["network/files.mjs","ac76b873be19fd4be1a109dca82e422e4bdc3bbd3db0b0f87048727989351c39",1380,"rust"],
  ["network/interface-bindings.mjs","adde39dfb869ba7a95f4d50c06dd9936bae1afdc3785058a2539d4d7f3ca038d",28110,"rust"],
  ["network/interface-compat.mjs","b25717500b527009defbe8be1f467621cce0d22b54f34a0d1d7e9c531902de21",41,"rust"],
  ["network/interface-project.mjs","df6012db12283240fa789a592dc9b115243102f963bba2e20328c34f52efc1d6",42,"rust"],
  ["network/layout.mjs","6d44bed09e16684b606c864630532ee4f362ceb23579a91a9ac41405f0254997",31,"rust"],
  ["network/macro-host.mjs","cb41534ebb970a52833487857c4e852013e8f8c878b885b3a04040ec6d6b2f7c",35,"rust"],
  ["network/native-profile.mjs","3d980ec2adc5c26caa1510463e4d716d28258a8374097077174fd49c80578e0f",39,"rust"],
  ["network/network-pinned.mjs","3bacd18b48f923107b6af675be5573b94879973810e140215cfed446c8d3926a",1576,"rust"],
  ["network/network-project.mjs","bc96c7532349c8a6b342c8a1444790a1af9f40086790447ab64d1132797e0468",4168,"rust"],
  ["network/pinned.mjs","f187403233be5837464c644bb394deb9a7a4b630bc85acf54ce55a82474fce20",507,"rust"],
  ["network/project-libraries.mjs","7e3aae064c7c193d1128e2bc1953ece100a0a7c174d4305bb9613a80e472c0ea",42,"rust"],
  ["network/project.mjs","57cb8deaacff4a153dc5ba280ff7990463bad223c8b136edc57ab5fb38bff632",1087,"rust"],
  ["network/provenance.mjs","fe10ecf715740c291dadd7b86bf8c6ae3f06a5d0a152e52221e0375480d6357f",2007,"rust"],
  ["network/rust.mjs","2e1729158eef853df9f9f8001d1102c326f17da42b4a331d8845bbd5a7b1a443",29,"rust"],
  ["network/schema-docs.mjs","2dae01aa3ef531f2c546f1984342f78a4f30483d4e5777896b9916534b05af1c",36,"rust"],
  ["network/schema.mjs","f7f4de40893b15d77384f81c603e02301c3e252f283c16f3e6ef63822b736640",31,"rust"],
  ["network/sdk/extended-inputs.json","9a6e6c0440102198bbfd27bdc07ecb01ae45058f402cd68d0e2785fbbb9d07d1",2958,"rust"],
  ["network/sdk/extended.lock","80dc6e4170a84769d744d220c1e6113740cfdc15e32bec128332e3e0bd232a74",164,"rust"],
  ["network/sdk/input.mjs","7ecb0dcf68e614764f3db3a0f41df035a8b0125114bf1a9b87a276772efedef6",37,"rust"],
  ["network/sdk/network-inputs.json","b6d34dc50a46492791b3d594b606692bfff2e09e08cdd5161cc2f896ccef7b0d",2641,"rust"],
  ["network/sdk/network.lock","b6c756e3a327e5c641057d7d3ba61973e2a0de74a569c6cc870d7669dd3c342b",163,"rust"],
  ["network/sdk/pql/pql-prepare.js","fdf0b1601b42dee4497bfee4205b0e1349e7fcab6718b6b7139ef44cf4ab4727",49,"rust"],
  ["network/sdk/pql/pssz.js","79fbbc60d1cb5eb3b7800d129676d60da290b142579833a4d6cc7a1e85bf55d4",42,"rust"],
  ["network/sdk/rust/fs.mjs","b70559dba78640b5969ab33108e6f7fef5472b806aee430af43a2e8c0815e3eb",42,"rust"],
  ["network/sdk/rust/libs.mjs","1165d9cd44cb13335b1f99868120e832131a6fda2df76fc07c975ed809e7e64c",54,"rust"],
  ["network/sdk/rust/wasi.mjs","097fdf24173418b7f832e64dfb0719bdf697d836b24031a3c2214bbd8029d802",44,"rust"],
  ["network/sdk/system-inputs.json","6e516f1541074c59e64674e4a826d2f5f33b326c65981a9fe1468ad52ed6f37f",2808,"rust"],
  ["network/sdk/system.lock","0fed67c07f77e20a20778156d4db4d122388159fd57b15200737a584f5778f5c",162,"rust"],
  ["network/sdk/units-inputs.json","6ba1e9d0ac31768f2b4ae500821de1b1a333b74b38829655b58f53b93efe658d",2545,"rust"],
  ["network/sdk/units.lock","9f7bb1dd2b23f5eeee3cdf308342f3b7093a8116db6dbecda5fb37f0db80e4f3",161,"rust"],
  ["network/system-build.mjs","8e2135faefcbaa0faadce3231f4120e0b3b5e26c8086d9937a229a3d17930791",4531,"rust"],
  ["network/system-pinned.mjs","4a27ba5c9c049c550acfb44e2a572de426ac55b6210bad726e387f16a2a2f42b",1584,"rust"],
  ["network/system-project.mjs","1216cd413ca98a6c3cd8c133a03fe05c8b1a6e845f446663e67ced609b11e24f",5899,"rust"],
  ["network/system-units.mjs","a334c0daecb2868947b0542259338fc82bb317a0433acce1cb94908fb3886f2e",9579,"rust"],
  ["network/unit-driver.mjs","1a40987c926ac28e1fe181bafbbb8a3083d8a1e84327caa35495eb560d4a323d",26486,"rust"],
  ["network/unit-project.mjs","c30fe2b5a773e9fc111a34dc87c9467c05f5014c7b5ddf97afbb0e527e4952b4",5410,"rust"],
  ["network/unit-web.mjs","e885920d82ff4d5c27028413741ed8225fd71532e080a4eedec754e10c9ec3b0",2437,"rust"],
  ["network/units.mjs","6c879dc53f149f7de0692d8d143e817dcdeff74ad4b2a42886383dae25ce61bf",8888,"rust"],
  ["network/verify.mjs","6760b06347a63ac4b49eb4ffadf3647b3139a403208569c95ffc74f11246844b",24032,"rust"]
);
// End network SDK assets
const base = "/__pside_offline__/";
const storage = "pside-static-v1";
const key = hash => "/__pside_asset__/" + hash;
const index = new Map(BUILD.files.map(row => [base+row[0],row]));
const home = new URL(self.location.origin);
home.hostname = home.hostname.replace(/^pside\./,"home.");
const policy = "default-src 'none'; script-src 'self' data: 'wasm-unsafe-eval'; worker-src 'self'; connect-src 'self'; style-src 'self' data: 'unsafe-inline'; img-src 'self' data:; frame-src 'self'; frame-ancestors " + home.origin + "; base-uri 'none'; form-action 'none'; object-src 'none'";
const types = { mjs:"text/javascript", js:"text/javascript", css:"text/css", svg:"image/svg+xml", wasm:"application/wasm", png:"image/png", jpg:"image/jpeg", json:"application/json" };
function reply(body,type,status=200){
  return new Response(body,{status,headers:{
    "Content-Type":type, "X-Content-Type-Options":"nosniff",
    "Cache-Control":"no-store", "Content-Security-Policy":policy,
    "Cross-Origin-Resource-Policy":"same-origin", "Referrer-Policy":"no-referrer",
  }});
}
async function load(row,cache){
  const [path,hash,size] = row;
  const response = await fetch("/"+path,{cache:"no-store",mode:"same-origin",redirect:"error"});
  if (!response.ok) throw Error("Could not download " + path);
  const bytes = await response.arrayBuffer();
  const actual = Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",bytes)),n=>n.toString(16).padStart(2,"0")).join("");
  if(bytes.byteLength!==size || actual!==hash) throw Error("This release changed. Reload PsiDE to update it.");
  // Never retain response cookies, auth challenges or personalized headers.
  await cache.put(key(hash),new Response(bytes));
}
async function inventory(cache){
  return new Set((await cache.keys()).map(request=>new URL(request.url).pathname));
}
const groups = {
  web:["web"], cpp:["cpp"], rust:["rust","cargo"], both:["cpp","rust","cargo"],
};
function available(group) {
  const includes = name => BUILD.files.some(row => row[3] === name);
  if(group==="both") return includes("cpp") && includes("rust");
  return Object.hasOwn(groups,group) && includes(group);
}
function missing(parts,have){
  const want = new Map();
  for(const row of BUILD.files)
    if(parts.includes(row[3]) && !have.has(key(row[1]))) want.set(row[1],row);
  return [...want.values()];
}
const sizeOf = rows => rows.reduce((sum,row)=>sum+row[2],0);
async function keep(parts,progress){
  const cache = await caches.open(storage);
  const pending = missing(parts,await inventory(cache));
  const total = sizeOf(pending);
  let saved = 0;
  // Keep peak memory bounded for the large single-file Wasm compilers.
  const take = async()=>{
    while(pending.length){
      const row = pending.shift();
      await load(row,cache);
      saved += row[2];
      progress?.({saved,total});
    }
  };
  await Promise.all(Array.from({length:parts.includes("web")?4:1},take));
}
self.addEventListener("install",event=>{
  // A failed update leaves the complete older installation available. The
  // browser activates a newer build only once no offline editors are using it.
  event.waitUntil(keep(["web"]));
});
self.addEventListener("activate",event=>{
  event.waitUntil((async()=>{
    const used = new Set(BUILD.files.map(row=>key(row[1])));
    const cache = await caches.open(storage);
    for(const url of await inventory(cache)) if (!used.has(url)) await cache.delete(url);
  })());
});
let downloading = false;
self.addEventListener("message",event=>{
  const port = event.ports[0];
  if (!port || !event.source?.url || new URL(event.source.url).origin !== self.location.origin) return;
  const {op,group,version} = event.data || {};
  event.waitUntil((async()=>{
    try {
      if (version && version!==BUILD.version) throw Error("An update is waiting. Close other offline PsiDE windows, then reopen.");
      if(op==="save"){
        if (!available(group) || downloading || new URL(event.source.url).pathname.startsWith(base))
          throw Error("The download is unavailable right now.");
        downloading = true;
        try { await keep(groups[group], p=>port.postMessage({progress:p})); }
        finally { downloading = false; }
      } else if(op!=="status") return;
      const have = await inventory(await caches.open(storage));
      const needed = {};
      for(const [name,parts] of Object.entries(groups)){
        if(!available(name)) continue;
        needed[name] = sizeOf(missing(parts,have));
      }
      port.postMessage({needed});
    } catch(error){
      port.postMessage({error:error?.name==="QuotaExceededError"?"Not enough browser storage. Free some space and try again.":error?.message || "Download interrupted."});
    } finally {port.close();}
  })());
});

async function offline(request) {
  const url = new URL(request.url);
  if(request.method!=="GET" || url.origin!==self.location.origin || url.search) return Response.error();
  if(request.mode==="navigate")
    return url.pathname===base ? reply(BUILD.html,"text/html; charset=utf-8") : Response.error();
  if(url.pathname===base+"target.json" || url.pathname==="/ai/session") return reply("null","application/json");
  const row = index.get(url.pathname);
  if(!row) return Response.error();
  const stored = await (await caches.open(storage)).match(key(row[1]));
  if(!stored) return reply("Open PsiDE online and save the required tools for offline use.","text/plain",503);
  // A new response has no online URL. All relative imports, including those
  // of nested module workers, therefore stay in the offline route.
  return reply(stored.body, types[row[0].split(".").pop()] || "application/octet-stream");
}
self.addEventListener("fetch",event=>event.respondWith(offline(event.request)));
