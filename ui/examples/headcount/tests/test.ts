// A browser-only test entry. Each run gets a fresh page in PsiDE.
type Task = () => unknown;
const tests = new Map<string, Map<string, Task>>();
let assertions = 0;

export function test(group: string, name: string, run: Task) {
  if (!tests.has(group)) tests.set(group, new Map());
  const cases = tests.get(group)!;
  if (cases.has(name)) throw Error("Duplicate test " + name);
  cases.set(name, run);
}

export function equal(actual: unknown, expected: unknown, label = "value") {
  assertions++;
  if (!Object.is(actual, expected)) throw Error(label + " expected " + expected + ", received " + actual);
}

export function find<T extends HTMLElement = HTMLElement>(selector: string): T {
  const node = document.querySelector<T>(selector);
  if (!node) throw Error("Missing element " + selector);
  return node;
}

// Wait for React to commit an update without relying on a fixed timer.
export function turn() {
  return new Promise<void>(resolve => {
    const channel = new MessageChannel();
    channel.port1.onmessage = () => {
      channel.port1.close();
      channel.port2.close();
      resolve();
    };
    channel.port2.postMessage(0);
  });
}

export async function run() {
  const host = globalThis as typeof globalThis & {
    __psideDiscover?: boolean;
    __psideFilter?: [string, string][];
    __psideTests?: unknown;
  };
  const discover = host.__psideDiscover;
  const suites = [], errors: string[] = [];
  const start = performance.now();
  let total = 0, passed = 0;
  if (!discover) {
    for (let i = 0; i < 20 && !document.querySelector("#root main"); i++) await turn();
  }
  for (const [group, tasks] of tests) {
    const began = performance.now(), before = passed, checks = [];
    for (const [name, task] of tasks) {
      if (!discover && host.__psideFilter && !host.__psideFilter.some(([s, t]) => s === group && t === name)) continue;
      total++;
      if (discover) { checks.push({ name }); continue; }
      const at = performance.now(), count = assertions;
      let error = "";
      try {
        await task();
        if (count === assertions) throw Error("No assertions");
        passed++;
      } catch (e) {
        error = String(e);
        errors.push(group + " › " + name + " — " + error);
      }
      checks.push({ name, error, ms: performance.now() - at });
    }
    if (checks.length) suites.push({ name: group, passed: passed - before, total: checks.length, checks, ms: performance.now() - began });
  }
  host.__psideTests = {
    status: errors.length ? "failed" : "passed", passed, failed: errors.length, total,
    assertions, suites, errors, ms: performance.now() - start,
  };
}
