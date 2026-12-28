// Temporary Wasm adapter. Every app.toml rule lives in the Rust module.
// Pass the kit's bytes here, without any file, URL, or runtime dependency.
const encoder = new TextEncoder()
const decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true })

export class AppTomlError extends Error {
  constructor(message, line = null) {
    super(message)
    this.name = 'AppTomlError'
    this.line = line
  }
}

export function createReader(bytes) {
  const module = bytes instanceof WebAssembly.Module ? bytes : new WebAssembly.Module(bytes)
  const wasm = new WebAssembly.Instance(module).exports

  function invoke(request, document, names = []) {
    const data = typeof document === 'string' ? encoder.encode(document) : document
    if (!(data instanceof Uint8Array)) throw new TypeError('Expected UTF-8 text or bytes')
    if (typeof names === 'string') throw new TypeError('Expected a list of project-relative file names')
    const fields = [data]
    let length = 4 + data.byteLength
    for (const name of names) {
      if (typeof name !== 'string') throw new TypeError('Expected a project-relative file name')
      const item = encoder.encode(name)
      fields.push(item)
      length += 4 + item.byteLength
    }
    if (length > 0xffffffff) throw new RangeError('Reader input does not fit Wasm32')
    const offset = wasm.input(length) >>> 0
    const input = new Uint8Array(wasm.memory.buffer, offset, length)
    const header = new DataView(input.buffer, offset, length)
    let pos = 0
    for (const field of fields) {
      header.setUint32(pos, field.byteLength, true)
      input.set(field, pos + 4)
      pos += 4 + field.byteLength
    }

    const size = request() >>> 0
    const view = new DataView(wasm.memory.buffer, wasm.output() >>> 0, size)
    pos = 0
    const tag = () => Boolean(view.getUint8(pos++))
    const number = () => { const value = view.getUint32(pos, true); pos += 4; return value }
    const text = () => {
      const n = number()
      if (pos + n > size) throw new Error('Incomplete reader response')
      const value = decoder.decode(new Uint8Array(view.buffer, view.byteOffset + pos, n))
      pos += n
      return value
    }
    const option = () => tag() ? text() : null
    const list = (read = text) => Array.from({length: number()}, read)
    if (!tag()) {
      const line = number() || null
      throw new AppTomlError(text(), line)
    }

    function plan() {
      const account = option(), name = option()
      const units = list(() => {
        const role = text(), source = text(), cpp = tag()
        return { role, source, language: cpp ? 'cpp' : 'rust', sources: cpp ? list() : [],
          uses: list(), stackSize: number() || null, ownHeaders: option(), file: text() }
      })
      const pages = tag() ? { source: option(), entry: option(), singlePage: tag(), policy: text() } : null
      const libraries = list(() => ({
        name: text(), usedBy: list(),
        origin: tag()
          ? { kind: 'outside', handle: text(), locations: list(), include: text(),
              includeAs: option(), sources: tag() ? list() : null, defines: list() }
          : { kind: 'project', folder: text() }
      }))
      const carried = list()
      const dependencies = list(() => ({ account: text(), reason: text(), byBuild: tag() }))
      return { account, name, units, pages, libraries, carried, dependencies, manifest: text() }
    }
    // Object.fromEntries keeps Cargo keys such as __proto__ as plain own data.
    function cargoValue() {
      switch (view.getUint8(pos++)) {
        case 0: return Object.fromEntries(list(() => [text(), cargoValue()]))
        case 1: return list(cargoValue)
        case 2: return text()
        case 3: return tag()
        case 4: { const n = view.getFloat64(pos, true); pos += 8; return n }
        default: throw new Error('Unexpected Cargo metadata tag')
      }
    }
    const result = request === wasm.plan ? plan() : cargoValue()
    if (pos !== size) throw new Error('Unexpected bytes in reader response')
    return result
  }

  function read(document, fileNames) {
    if (document == null) throw new AppTomlError('Missing app.toml. For an old project run python3 convert.py.')
    return invoke(wasm.plan, document, fileNames)
  }
  read.cargo = document => invoke(wasm.cargo, document)
  return read
}
