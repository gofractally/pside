export type Role = 'service' | 'query' | `index.${number}` | 'validate' | 'nodelocal' | 'plugin' | 'cli'
export interface Unit {
  role: Role
  source: string
  language: 'rust' | 'cpp'
  sources: string[]
  uses: string[]
  stackSize: number | null
  ownHeaders: string | null
  file: string
}
export interface Library {
  name: string
  usedBy: Role[]
  origin:
    | { kind: 'project', folder: string }
    | { kind: 'outside', handle: string, locations: string[], include: string,
        includeAs: string | null, sources: string[] | null, defines: string[] }
}
/** A wasm for the page, `[module.NAME]`: built from the app's source, or a file named by its handle. */
export interface PageModule {
  name: string
  file: string
  built: { source: string, language: 'rust' | 'cpp', sources: string[], uses: string[],
           stackSize: number | null, ownHeaders: string | null } | null
  handle: string | null
  locations: string[]
}
export interface Plan {
  account: string | null
  name: string | null
  units: Unit[]
  pages: {source: string | null, entry: string | null, singlePage: boolean, policy: string} | null
  libraries: Library[]
  carried: string[]
  dependencies: {account: string, reason: string, byBuild: boolean}[]
  /** `psibase.json` as the build writes it. An app's install steps are in this text and nowhere else. */
  manifest: string
  modules: PageModule[]
  /** `[pages.scripts]`: the name a script has in the site, and the file it is bundled from. */
  scripts: {name: string, file: string}[]
}
export class AppTomlError extends Error {
  constructor(message: string, line?: number | null)
  line: number | null
}
export type CargoValue = string | boolean | number | CargoValue[] | CargoTable
export interface CargoTable { [key: string]: CargoValue }
export interface AppReader {
  (document: string | Uint8Array | null | undefined, names: Iterable<string>): Plan
  cargo(document: string | Uint8Array): CargoTable
}
export function createReader(bytes: BufferSource | WebAssembly.Module): AppReader
