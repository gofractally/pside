// Shared optional preparation stage. The host owns the allowlist, credentials,
// storage quota and network. This module makes no network requests by itself.
// stage() must provide an isolated, temporary object. commit() installs it
// atomically by handle. discard() removes only the temporary object.
export async function prepare(pin,{core,store,open,allow,mirrors=[],maxBytes}) {
  if (!pin || typeof pin.handle!=='string' || !/^b[a-z2-7]{58}$/.test(pin.handle))
    throw Error('Expected a Files handle')
  if (!Number.isSafeInteger(maxBytes)||maxBytes<0) throw Error('A host quota is required')
  if(pin.bytes!==undefined && (!Number.isSafeInteger(pin.bytes)||pin.bytes<0||pin.bytes>maxBytes))
    throw Error('File exceeds quota or has invalid size')
  const handle=pin.handle, bytes=pin.bytes
  const hints=pin.locations??[]
  if(!Array.isArray(hints)||!hints.every(k=>typeof k==='string'))throw Error('Invalid locations')
  const approved=[...new Set([...mirrors,...hints])]
  const cached=await store.read(handle)
  if(cached!==undefined) {
    try {
      await core.verify({handle,bytes},limited(cached,maxBytes))
      return {handle,source:'store'}
    } catch {
      // A corrupt entry may not be used. Do not erase user-pinned objects.
      await store.quarantine(handle)
    }
  }
  for(const loc of approved){
    if(!await allow(loc))continue
    const temp=await store.stage()
    try{
      const stream=await open(loc,handle)
      await core.verify({handle,bytes},limited(stream,maxBytes,temp))
    }catch{
      await temp.discard()
      continue
    }
    try { await temp.commit(handle) }
    catch(e) { await temp.discard();throw e }
    return {handle,source:'mirror'}
  }
  throw Error('Pinned content unavailable: '+handle)
}
async function* limited(source,maximum,writer){
  let size=0
  for await (const chunk of source instanceof Uint8Array ? [source]:source){
    if(!(chunk instanceof Uint8Array)||chunk.byteLength>maximum-size)throw Error('Quota or stream error')
    size+=chunk.byteLength
    const stable=Uint8Array.from(chunk)
    if(writer)await writer.write(stable)
    yield stable
  }
}
