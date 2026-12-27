import { safePath } from "./files.mjs";
import { debugTargets } from "./debug-compile.mjs";
import { debugSession } from "./debug-session.mjs";
import type {SourceFiles} from "./typecheck.mjs";

type Options = {module?: string; method?: string; args?: string; breakpoint?: string};
interface Frame { path: string; line: number; column?: number }
const location = (frame: Frame) => frame.path + ":" + frame.line + (frame.column ? ":" + frame.column : "");

export async function debugCommand(files: SourceFiles, options: Options, log: (message: string) => void) {
  const path = safePath(options.module ?? "");
  const target = debugTargets(files).find((item: { target: string }) => item.target === path);
  if (!target || target.role !== "module")
    throw Error("Choose a standalone module or worker with an exported function. Use the PsiDE Debug panel for app scenarios.");
  const method = options.method;
  if (!method) throw Error("Choose an exported function with --method.");
  const args: unknown = JSON.parse(options.args ?? "[]");
  if (!Array.isArray(args)) throw Error("--args needs a JSON array of numbers or i64 strings.");
  const breakpoints = [];
  if (options.breakpoint !== undefined) {
    const match = /^(.+):([1-9][0-9]*)$/.exec(options.breakpoint);
    if (!match || !files.has(safePath(match[1])) || !Number.isSafeInteger(Number(match[2])))
      throw Error("Use --breakpoint path/to/file:line with a project file and a positive line number.");
    breakpoints.push({path: match[1], line: Number(match[2])});
  }
  const session = await debugSession(files, {path, method, args}, log);
  let state = await session.run({action: "launch", breakpoints});
  if (state.state === "paused") {
    for (const [i, frame] of state.frames.entries()) {
      log((i ? "  from " : state.reason + "  ") + location(frame));
      if (i === 0) {
        const bytes = files.get(frame.path);
        if (bytes) log("  " + (new TextDecoder().decode(bytes).split("\n")[frame.line - 1] ?? "").trim().slice(0, 300));
      }
    }
    if (breakpoints.length && state.reason !== "breakpoint") throw Error("No executable line for " + options.breakpoint);
    state = await session.run({ action: "continue", breakpoints: [] });
  } else if (breakpoints.length) {
    throw Error("Breakpoint was not reached at " + options.breakpoint);
  }
  if (state.state !== "finished") throw Error("Debug execution did not finish.");
  log("Result  " + (JSON.stringify(state.result) ?? "void"));
}
