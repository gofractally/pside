// The SDK supplies this executable module independently of the project.
// Scenarios run against a disposable browser test chain.
declare module "*/sdk/test-chain.mjs" {
  export function execute(script?: string | null): Promise<{
    results: unknown[];
    error?: string;
  }>;
}
declare module "*/sdk/input.mjs" {
  export function bytes(name: string): Promise<Uint8Array<ArrayBuffer>>;
}
declare module "*/sdk/live-host.mjs" {
  export function failure(category: string, message: string): string;
  export function toHex(data: Uint8Array): string;
  export function fromHex(hex: string): Uint8Array<ArrayBuffer>;
}
declare module "*/sdk/account-codec.mjs" {
  export function isAccountName(name: string): boolean;
}
