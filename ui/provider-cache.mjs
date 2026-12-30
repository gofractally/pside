// Verified dependencies belong to the editor origin, independently of the
// project, SDK version and compiler cache. These stores contain data only.
// A folder CID commits to paths and bytes. Individual file CIDs deduplicate
// identical objects even when two folders have different settings.
import { base32, fileNode } from "./provider-cid.mjs";
import { safePath, ordinaryBytes } from "./files.mjs";
import { materialize, packageEntries, subtree, verifyPackage } from "./provider-packages.mjs";

const check=(ok,message)=>{if(!ok)throw Error(message)};
const database = "pside-dependencies-v1";
const objectID = async bytes => base32((await fileNode(bytes)).cid);
const folderPattern = /^bafybei[a-z2-7]{51}[aeimquy4]$/;
let connection;
function open() {
  if (!connection) connection = new Promise((resolve,reject) => {
    const r=indexedDB.open(database,1);
    r.onupgradeneeded=()=>{
      r.result.createObjectStore("directories");
      r.result.createObjectStore("objects");
    };
    r.onerror=()=>reject(r.error);
    r.onsuccess=()=>{
      const db=r.result;
      db.onversionchange=()=>{ db.close(); connection=undefined; };
      db.onclose=()=>{ connection=undefined; };
      resolve(db);
    };
  }).catch(e=>{connection=undefined;throw e});
  return connection;
}
async function transaction(mode, start) {
  const db=await open();
  return new Promise((resolve,reject)=>{
    const tx=db.transaction(["directories","objects"],mode);
    let error;
    const fail=e=>{error=e;tx.abort()};
    tx.oncomplete=()=>resolve();
    tx.onabort=()=>reject(error || tx.error || Error("Offline dependency storage unavailable."));
    try {start(tx.objectStore("directories"),tx.objectStore("objects"),fail);}
    catch(e){fail(e)}
  });
}

// Hash before starting the write. Neither partially imported directories
// nor an object without a verified parent can become visible to another tab.
async function remember(trees) {
  if(!trees.size)return;
  const index=new Map(), blobs=new Map();
  for (const [handle,tree] of trees) {
    const entries=[];
    for(const [name,bytes] of tree){
      const id=await objectID(bytes);
      entries.push([name,id,bytes.length]);
      if(!blobs.has(id))blobs.set(id,bytes);
    }
    index.set(handle, entries);
  }
  await transaction("readwrite",(dirs,objects)=>{
    for(const [id,bytes] of blobs)objects.put(bytes,id);
    for(const [handle,entries] of index)dirs.put(entries,handle);
  });
}

async function lookup(handles) {
  const rows=new Map(),blobs=new Map();
  if(!handles.size)return rows;
  await transaction("readonly",(dirs,objects,fail)=>{
    let total=0, count=0;
    for(const handle of handles){
      const r=dirs.get(handle);
      r.onsuccess=()=>{
        try {
          const manifest=r.result;
          if(!manifest)return;
          check(Array.isArray(manifest)&&manifest.length>0&&manifest.length<=16384,"Invalid cached directory");
          const entries=new Map();
          for(const entry of manifest){
            check(Array.isArray(entry)&&entry.length===3,"Invalid cached entry");
            const [name,id,size]=entry;
            check(!entries.has(safePath(name))&&typeof id==="string"&&/^b[a-z2-7]{58}$/.test(id)
              &&Number.isSafeInteger(size)&&size>=0&&++count<=16384&&(total+=size)<=ordinaryBytes,
              "Invalid provider cache entry or project size");
            if(!blobs.has(id))blobs.set(id,objects.get(id));
            entries.set(name,{id,size});
          }
          rows.set(handle,entries);
        } catch(error) {fail(error)}
      };
    }
  });
  for(const [id,request] of blobs) {
    const bytes=request.result;
    // Treat an evicted or corrupt object as unavailable. A manual fetch can
    // repair it. Never mount it or silently substitute another revision.
    blobs.set(id, bytes instanceof Uint8Array && await objectID(bytes)===id ? bytes : null);
  }
  const trees=new Map();
  for(const [handle,entries] of rows){
    const tree=new Map();
    for(const [path,{id,size}] of entries){
      const bytes=blobs.get(id);
      if(!bytes || bytes.length!==size)break;
      tree.set(path,bytes);
    }
    if(tree.size===entries.size)trees.set(handle,tree);
  }
  return trees;
}

async function resolve(files,load,allowMissing) {
  const pins=packageEntries(files);
  if(!pins.length)return files;
  const pending=new Map(), wanted=new Set();
  // Validate any supplied files *before* using the cache. Never mask a
  // changed or partial user checkout, even if another mount has the same CID.
  for(const [path,pin] of pins){
    const existing=subtree(files,path);
    if(!existing.size){wanted.add(pin.handle);continue;}
    await verifyPackage(path,pin,existing);
    pending.set(pin.handle,existing);
  }
  for(const id of pending.keys())wanted.delete(id);
  const cached=await lookup(wanted);
  const missing=pins.some(([,p])=>!cached.has(p.handle)&&!pending.has(p.handle));
  if(allowMissing && missing){
    // Keep an incomplete checkout editable and show its unfilled pins.
    // Each mounted folder must still be complete, including nested starters.
    const out=new Map(files);
    let count=0;
    for(const b of out.values())count+=b.length;
    for(const [path,pin] of pins){
      if(subtree(files,path).size)continue;
      const tree=cached.get(pin.handle)??pending.get(pin.handle);
      if(!tree)continue;
      await verifyPackage(path,pin,tree);
      for(const [name,b] of tree){
        const key=safePath(path+"/"+name);
        check(!out.has(key)&&!out.has(path)&&(count+=b.length)<=ordinaryBytes&&out.size<16384,"Invalid provider path or size");
        out.set(key,b.slice());
      }
    }
    await remember(pending);
    return out;
  }
  const next=await materialize(files,async(pin,mount,path)=>{
    if(cached.has(pin.handle))return cached.get(pin.handle);
    if(!load)throw Error("Missing offline dependency "+path+" ("+pin.handle+"). Open Dependencies to fetch it.");
    const tree=await load(pin,mount,path);
    pending.set(pin.handle,tree);
    return tree;
  });
  await remember(pending);
  return next;
}

// Reading a project never grants GitHub or Files access.
export const openProviders=files=>resolve(files,undefined,true);
export const restoreProviders=files=>resolve(files,undefined,false);
export const primeProviders=(files,load)=>resolve(files,load,false);

// Explicit bulk import from a selected directory of immutable Files exports.
// No path in an imported folder can cause another fetch.
export async function primeDirectoryCache(selection){
  const folders=new Map();
  let total=0,count=0;
  for(const file of selection){
    const [,handle,name]=/^[^/]+\/([^/]+)\/(.+)$/.exec(file.webkitRelativePath??"")??[];
    if(!folderPattern.test(handle))continue;
    if(!folders.has(handle))folders.set(handle,new Map());
    const tree=folders.get(handle);
    check(!tree.has(safePath(name)) && ++count<=16384 && (total+=file.size)<=ordinaryBytes,
          "Duplicate or oversized dependency selection");
    tree.set(name,new Uint8Array(await file.arrayBuffer()));
  }
  check(folders.size,"Choose a directory containing Files CID folders.");
  for(const [handle,tree] of folders)await verifyPackage(handle,{handle,publisher:"local"},tree);
  await remember(folders);
  return {folders:folders.size,files:count,bytes:total};
}
