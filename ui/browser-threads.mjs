import { threadLimit } from "./build-jobs.mjs";

// WebKit can exhaust a Wasm compiler's address space when a clean verification
// follows a build in parallel workers. Keep explicit user choices intact.
export function browserThreads(value = "auto", device = globalThis.navigator) {
  const agent = device?.userAgent ?? "";
  if (value === "auto" && /AppleWebKit\//.test(agent) && !/(?:Chrome|Chromium)\//.test(agent)) return 1;
  return threadLimit(value, device);
}
