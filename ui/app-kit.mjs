// Host-independent candidate. Only the injected Wasm reader interprets TOML.
// No app commands, ambient filesystem reads, URL resolution or project hooks.
const enc = new TextEncoder()
export function inside(root,relative) {
  if (!relative || relative.startsWith('/') || /[\\:\0]/.test(relative)) throw Error('Invalid project path '+relative)
  const parts = root ? root.split('/') : []
  for (const part of relative.split('/')) {
    if (part==='..') {
      if (!parts.pop()) throw Error('Path leaves project: '+relative)
    } else if (part!=='.' && part!=='') parts.push(part)
  }
  return parts.join('/')
}
export function readApp(read, files) {
  if (!files.has('app.toml')) throw Error('Missing app.toml. Migrate the source with the SDK converter (tools/convert.py).')
  for (const key of files.keys()) {
    if (!key || inside('',key)!==key) throw Error('Invalid project path '+key)
    if (/^(?:pside\.json|psibase\.json|build-profiles\.json)$/.test(key)) throw Error('Retired project input '+key+' must be removed.')
  }
  const app = read(files.get('app.toml'),files.keys())
  // A part this SDK does not build is refused by its table's name, never left out of the folder.
  if (app.modules.length) throw Error('[module.'+app.modules[0].name+'] is a wasm for the page, which this SDK does not build yet.')
  if (app.scripts.length) throw Error('[pages.scripts] names a script besides the entry ('+app.scripts[0].name+'), which this SDK does not bundle yet.')
  return app
}
const rustName = name => name.replaceAll("-", "_")
// Each prepared file and this manifest are covered by the profile lock.
// Additional versions must be exported explicitly, including the active
// feature set. A transitive compiler input is not an implicit alternative.
export function rustLibraries(graph) {
  const check = (ok, message) => { if (!ok) throw Error(message) };
  const files = new Map();
  for (const {path} of graph.files) {
    const m = /^\/deps\/(lib([a-z][a-z0-9_]*)(?:-[0-9a-f]{16})?\.rlib)$/.exec(path)
      ?? /^\/deps\/(([a-z][a-z0-9_]*)-[0-9a-f]{16}\.wasm)$/.exec(path);
    if (m) {
      if (!files.has(m[2])) files.set(m[2], new Set());
      files.get(m[2]).add(m[1]);
    }
  }
  return (dep, consumer) => {
    const name = rustName(dep.package), versions = files.get(name);
    const info = dep.label + " in " + consumer;
    const bound = Object.hasOwn(graph.bindings ?? {},name) ? graph.bindings[name] : undefined;
    if (bound === undefined) {
      check(versions?.size === 1, "Unknown or ambiguous dependency " + info + ". Use a prepared SDK library or a local path.");
      return [...versions][0];
    }
    if (typeof bound === "string") {
      check(versions?.has(bound), "Invalid SDK binding " + info);
      return bound;
    }
    check(Array.isArray(bound), "Invalid SDK binding " + info);
    const compatible = bound.filter(({filename,features,version}) =>
      versions?.has(filename) && Array.isArray(features) && dep.features.every(f=>features.includes(f)) &&
      matchesVersion(dep.version, version));
    check(compatible.length === 1, "No unique SDK binding for " + info + " (" +
      [dep.version, ...dep.features].filter(Boolean).join(", ") + ")");
    return compatible[0].filename;
  };
}

// Match the exact and partial caret requirements used by the prepared
// profiles. Unsupported ranges require a new reviewed binding.
function matchesVersion(requirement, version) {
  if (requirement === undefined || requirement === "*") return true;
  if (!version || !/^\d+\.\d+\.\d+$/.test(version)) return false;
  if (requirement.startsWith("=")) return requirement.slice(1) === version;
  if (!/^\^?\d+(?:\.\d+){0,2}$/.test(requirement)) return false;
  const wanted = requirement.replace(/^\^/,"").split(".").map(Number);
  const actual = version.split(".").map(Number);
  for (let i=0; i<wanted.length; i++) {
    if (actual[i] !== wanted[i]) return actual[i] > wanted[i] && wanted.slice(0,i).some(Boolean);
  }
  return true;
}

// The project reader authenticates the mounted trees. Only Cargo packages
// explicitly exported by a locked source tree participate in name lookup.
// Ordinary project crates still need a path, including vendored source.
function lockedRoots(files) {
  const data = files.get('dependencies.lock')
  const packages = data ? JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(data)).packages : {}
  const libs = new Map()
  for (const path of Object.keys(packages ?? {})) {
    const match = /^libraries\/([a-zA-Z][a-zA-Z0-9_-]*)$/.exec(path)
    if (!match || !files.has(path+'/Cargo.toml')) continue
    const id=rustName(match[1])
    if (libs.has(id)) throw Error('Ambiguous source library '+match[1])
    libs.set(id,path)
  }
  return {libs,packages}
}
// Resolve only the parts of Cargo that can affect the pinned target. Features
// of each local package are the union requested by all reachable consumers.
// Activate them before sorting so a late feature can add a dependency edge.
export function planProject(read, files, {profile='release',prepared,app=readApp(read,files)}={}) {
  if (!['debug','release'].includes(profile)) throw Error('Use debug or release.')
  const {libs,packages}=lockedRoots(files)
  const roles=new Map(app.units.filter(u=>u.language==='rust').map(u=>[u.source,u.role]))
  // The web worker is a project-local cdylib, never a service deployment.
  // An unreferenced Cargo.toml anywhere else cannot add a build step.
  const workers=new Map(), paths=new Set([...files.keys()].map(path=>path.toLowerCase()))
  for (const key of [...files.keys()].filter(k=>/^rust\/[A-Za-z0-9_-]+\/Cargo\.toml$/.test(k)).sort()) {
    const pkg=read.cargo(files.get(key))
    const stem=pkg.package?.metadata?.pside?.worker
    if (stem===undefined) continue
    const root=key.slice(0,-'/Cargo.toml'.length)
    if (!app.pages || typeof stem!=='string' || !/^[a-zA-Z0-9_-]{1,80}$/.test(stem) ||
        !Array.isArray(pkg.lib?.['crate-type']) || !pkg.lib['crate-type'].includes('cdylib') || roles.has(root))
      throw Error('Invalid page worker in '+key)
    const output='site/'+stem+'.wasm'
    if (paths.has(output.toLowerCase()) || paths.has((app.pages.source+'/'+stem+'.wasm').toLowerCase()))
      throw Error('Worker would overwrite '+output)
    paths.add(output.toLowerCase())
    roles.set(root,'worker')
    workers.set(root,output)
  }
  const crates=new Map(), pending=new Set()
  const validName=name=>typeof name==='string' && /^[A-Za-z0-9_-]+$/.test(name)
  function request(root, defaults, requested) {
    let crate=crates.get(root)
    if (!crate) {
      if (crates.size>=64) throw Error('Expected at most 64 Rust units.')
      const key=root+'/Cargo.toml'
      if (!files.has(key)) throw Error('Missing '+key)
      const pkg=read.cargo(files.get(key))
      const name=pkg.package?.name
      if (!validName(name)) throw Error('Missing or invalid package name in '+key)
      if (pkg.package.build || files.has(root+'/build.rs') || pkg['build-dependencies']) throw Error('Unsupported build hook in '+key)
      const entry=inside(root,pkg.lib?.path??'src/lib.rs')
      if (!files.has(entry)) throw Error('Missing library source '+entry)
      const pinned=libs.get(rustName(name))===root
      const version=pkg.package.version
      if (root.startsWith('libraries/') && Object.hasOwn(packages??{},root) && !pinned)
        throw Error('Library mount does not match Cargo package '+name+' in '+key)
      if (pinned && (!entry.startsWith(root+'/src/') || pkg.lib?.['proc-macro'] ||
          pkg.target || !(typeof version==='string' && /^\d+\.\d+\.\d+$/.test(version))))
        throw Error('Expected a versioned source library under '+root+'/src')
      const kit=pkg.package.metadata?.pside?.['test-kit']
      if (kit!==undefined && (pinned || typeof kit!=='string' || !validName(kit) ||
          !Object.hasOwn(packages??{},'inputs/'+kit)))
        throw Error('Expected a locked test kit in '+key)
      const features=new Map(Object.entries(pkg.features??{}))
      for (const [feature,items] of features) {
        if (!validName(feature) || !Array.isArray(items) || !items.every(i=>typeof i==='string')) throw Error('Invalid feature '+feature+' in '+key)
      }
      const edges=new Map()
      const explicit=new Set([...features.values()].flat().filter(item=>item.startsWith('dep:')).map(item=>item.slice(4)))
      for (const [label,value] of Object.entries(pkg.dependencies??{})) {
        const spec=typeof value==='string'?{version:value}:value
        if (!validName(label) || !spec || typeof spec!=='object' || Array.isArray(spec) ||
            !validName(spec.package??label) || (spec.path!==undefined && (typeof spec.path!=='string'||!spec.path)) ||
            (spec.version!==undefined && typeof spec.version!=='string') ||
            ['optional','default-features'].some(k=>spec[k]!==undefined && typeof spec[k]!=='boolean') ||
            (spec.features!==undefined && (!Array.isArray(spec.features)||!spec.features.every(validName))))
          throw Error('Invalid dependency '+label+' in '+key)
        if (spec.optional && !explicit.has(label) && !features.has(label)) features.set(label,['dep:'+label])
        edges.set(label,{spec,enabled:!spec.optional,features:new Set(spec.features)})
      }
      crate={key,root,name,entry,pinned,version,kit,features,edges,enabled:new Set()}
      crates.set(root,crate)
      pending.add(crate)
    }
    function enable(feature) {
      if (!crate.features.has(feature)) throw Error('Unknown Cargo feature '+feature+' in '+crate.key)
      if (!crate.enabled.has(feature)) {
        crate.enabled.add(feature)
        pending.add(crate)
      }
    }
    if (defaults && crate.features.has('default')) enable('default')
    for (const feature of requested) enable(feature)
    return crate
  }
  for (const root of roles.keys()) request(root,true,[])
  for (const crate of pending) {
    pending.delete(crate)
    const {root,key,enabled,features,edges}=crate
    // Set iteration includes features added by other feature declarations.
    for (const name of enabled) {
      for (const item of features.get(name)) {
        if (item.startsWith('dep:')) {
          const edge=edges.get(item.slice(4))
          if (!edge?.spec.optional) throw Error('Expected optional '+item+' in '+key)
          edge.enabled=true
        } else if (item.includes('/')) {
          const [,label,weak,feature]=/^([A-Za-z0-9_-]+)(\??)\/([A-Za-z0-9_-]+)$/.exec(item)??[]
          const edge=edges.get(label)
          if (!edge || (weak && !edge.spec.optional)) throw Error('Invalid feature request '+item+' in '+key)
          if (!weak) {
            edge.enabled=true
            if (edge.spec.optional && features.has(label)) enabled.add(label)
          }
          edge.features.add(feature)
        } else {
          if (!features.has(item)) throw Error('Unknown Cargo feature '+item+' in '+key)
          enabled.add(item)
        }
      }
    }
    for (const [label,edge] of edges) {
      if (!edge.enabled) continue
      const {spec}=edge
      const name=spec.package??label
      if (spec.git) throw Error('No network dependency resolution for '+label+' in '+key)
      const mount=libs.get(rustName(name))
      const path=spec.path ? inside(root,spec.path) : mount
      if (mount && mount!==path || crate.pinned && spec.path && path!==mount)
        throw Error('Dependency '+label+' must refer to its own pinned source in '+key)
      if (path!==undefined) {
        edge.local=request(path,spec['default-features']!==false,edge.features)
        if (rustName(edge.local.name)!==rustName(name)) throw Error(label+' resolves to '+edge.local.name+' in '+key)
        if (edge.local.pinned && typeof edge.local.version==='string' && !matchesVersion(spec.version,edge.local.version))
          throw Error(label+' requires '+spec.version+' but '+edge.local.key+' declares '+edge.local.version)
      } else if (prepared && !prepared.has(name.replaceAll('-','_'))) {
        throw Error('Crate '+label+' in '+key+' is not in the prepared SDK set.')
      }
    }
  }
  const rust=[], seen=new Set(), active=new Set()
  function visit(crate) {
    const {root,name,entry,edges,enabled}=crate
    if (active.has(root)) throw Error('Cyclic dependency at '+root)
    if (seen.has(root)) return
    active.add(root)
    const requirements=[]
    for (const [label,{spec,enabled,features,local}] of edges) {
      if (!enabled) continue
      if (local) visit(local)
      requirements.push({label,package:local?.name??spec.package??label,local:!!local,
        version:spec.version,features:[...features].sort(),defaults:spec['default-features']!==false})
    }
    if (rust.some(u=>rustName(u.name)===rustName(name))) throw Error('Duplicate package '+name)
    rust.push({root,name,role:roles.get(root)??'library',entry,requirements,
      ...(crate.pinned && typeof crate.version==='string'?{pkgVersion:crate.version}:{}),
      ...(crate.kit?{kit:'inputs/'+crate.kit+'/'}:{}),
      dependencies:requirements.map(dep=>dep.label),features:[...enabled].sort(),
      ...(workers.has(root)?{output:workers.get(root)}:{})})
    seen.add(root)
    active.delete(root)
  }
  for (const root of roles.keys()) visit(crates.get(root))
  return {...app,profile,rust}
}
export function staticOutput(app, files) {
  const out = new Map([['psibase.json',enc.encode(app.manifest)]])
  for (const [k,v] of files) {
    if (app.carried.some(path=>k===path||k.startsWith(path+'/'))) out.set(k,v)
    const src=app.pages?.source
    if (src && k.startsWith(src+'/')) {
      const path=k.slice(src.length+1)
      if (['_csp','_spa'].includes(path)) throw Error('Set site policy and single-page in app.toml only.')
      out.set('site/'+path,v)
    }
  }
  if (app.pages) {
    out.set('site/_csp',enc.encode(app.pages.policy))
    if (app.pages.singlePage) out.set('site/_spa',new Uint8Array())
  }
  return out
}
// Called only with a prepared store. Hints are never followed in a build.
export async function pinnedLibraries(app,cache,core) {
  const verified=new Map()
  for (const lib of app.libraries){
    const pin=lib.origin
    if(pin.kind!=='outside')continue
    const bytes=cache.get(pin.handle)
    if(!(bytes instanceof Uint8Array)) throw Error('Prepare '+lib.name+' '+pin.handle+' before building offline.')
    const snapshot=Uint8Array.from(bytes)
    await core.verify(pin,snapshot)
    verified.set(lib.name,snapshot)
  }
  return verified
}
