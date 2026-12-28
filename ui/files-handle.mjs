// Portable transport binding. All hashing, tree construction and handle text
// come from psibase's ipfs-core, compiled for wasm32-unknown-unknown.
export function createFilesVerifier(wasm) {
  const module = wasm instanceof WebAssembly.Module ? wasm : new WebAssembly.Module(wasm);
  function start(limit = Number.MAX_SAFE_INTEGER) {
    if (!Number.isSafeInteger(limit) || limit < 0) throw new TypeError("Invalid file size limit");
    const api = new WebAssembly.Instance(module, {}).exports;
    const offset = api.buffer(), capacity = api.chunk_size();
    let pending = 0, bytes = 0;
    function write(data) {
      if (!(data instanceof Uint8Array)) throw new TypeError("Expected Uint8Array");
      if (data.length > limit - bytes) throw new Error("File exceeds declared size");
      bytes += data.length;
      for (let pos = 0; pos < data.length;) {
        const take = Math.min(data.length - pos, capacity - pending);
        // Reacquire after guest calls in case the allocator grew memory.
        new Uint8Array(api.memory.buffer, offset + pending, take).set(data.subarray(pos, pos + take));
        pending += take;
        pos += take;
        if (pending === capacity) {
          api.push_chunk();
          pending = 0;
        }
      }
    }
    function finish() {
      const ptr = api.finish(pending);
      const handle = new TextDecoder("utf-8", {fatal:true})
        .decode(new Uint8Array(api.memory.buffer, ptr, api.result_len()));
      return {handle, bytes};
    }
    return {write, finish};
  }
  async function read(stream, limit) {
    const file = start(limit);
    if (stream instanceof Uint8Array) file.write(stream);
    else for await (const chunk of stream) file.write(chunk);
    return file.finish();
  }
  return Object.freeze({
    handle(bytes) {
      const file = start();
      file.write(bytes);
      return file.finish().handle;
    },
    async handleStream(stream) {
      return (await read(stream)).handle;
    },
    async verify(entry, stream) {
      if (!entry || typeof entry.handle !== "string" || !entry.handle)
        throw new TypeError("Missing file handle");
      const file = await read(stream, entry.bytes);
      if (entry.bytes !== undefined && entry.bytes !== file.bytes) throw new Error("File length mismatch");
      if (file.handle !== entry.handle) throw new Error("File handle mismatch");
      return file;
    }
  });
}
