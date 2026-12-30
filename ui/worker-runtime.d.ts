// The SDK supplies this executable module independently of the project.
// Scenarios run against a disposable browser test chain.
declare module "*/sdk/test-chain.mjs" {
  export function execute(script?: string | null, get?: (name:string) => Promise<Uint8Array>): Promise<{
    results: unknown[];
    error?: string;
  }>;
}
