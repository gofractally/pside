// PsiDE checks the whole project using its browser compiler. Describe only
// the Node APIs used by the separate process tests, with no global Node types.
declare module "node:process" {
  const process: { execPath: string; env: Record<string, string | undefined> };
  export default process;
}
declare module "node:assert/strict" {
  const assert: {
    equal(actual: unknown, expected: unknown, message?: string): void;
    deepEqual(actual: unknown, expected: unknown): void;
    ifError(value: unknown): void;
    ok(value: unknown): void;
    match(text: string, pattern: RegExp): void;
    doesNotMatch(text: string, pattern: RegExp): void;
  };
  export default assert;
}
declare module "node:test" {
  export default function test(name: string, run: () => void | Promise<void>): Promise<void>;
}
declare module "node:child_process" {
  export function spawnSync(command: string, args: string[], options: {
    cwd: string; encoding: "utf8"; timeout: number; env: Record<string, string | undefined>;
  }): { error?: Error; signal: string | null; status: number | null; stdout: string; stderr: string };
}
declare module "node:fs" {
  export function chmodSync(path: string, mode: number): void;
  export function copyFileSync(source: URL, target: string): void;
  export function mkdtempSync(prefix: string): string;
  export function mkdirSync(path: string, options: { recursive: true }): string | undefined;
  export function readdirSync(path: string, options: { recursive: boolean }): string[];
  export function readFileSync(path: string | URL, encoding: "utf8"): string;
  export function writeFileSync(path: string, data: string | Uint8Array): void;
  export function rmSync(path: string, options?: { recursive: boolean; force: boolean }): void;
  export function symlinkSync(target: string, path: string): void;
}
declare module "node:zlib" {
  export function brotliCompressSync(data: Uint8Array): Uint8Array;
}
declare module "node:path" {
  export function join(...parts: string[]): string;
  export function resolve(...parts: string[]): string;
  export function dirname(path: string): string;
}
declare module "node:os" { export function tmpdir(): string; }
declare module "node:url" { export function pathToFileURL(path: string): URL; }
