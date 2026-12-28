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
export interface Plan {
  account: string | null
  name: string | null
  units: Unit[]
  pages: {source: string | null, entry: string | null, singlePage: boolean, policy: string} | null
  libraries: Library[]
  carried: string[]
  dependencies: {account: string, reason: string, byBuild: boolean}[]
  manifest: string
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
