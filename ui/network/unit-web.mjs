// The same pinned SWC, Rollup and dependencies used for PsiDE's web profile.
// The manifest names entry files only. No application-supplied build code runs.
import { build } from "./engine.mjs";
import { safePath } from "./files.mjs";

const text = new TextDecoder("utf-8", { fatal: true });
const utf8 = new TextEncoder();
const encode = (value) => utf8.encode(value);
const fail = (message) => { throw Error(message); };

export async function buildUnitWeb(project, files, log = () => {}) {
  const { name, entry, web } = JSON.parse(text.decode(project.get("pside.json")));
  if (!web || typeof web !== "object" || Array.isArray(web) ||
      Object.keys(web).some((key) => key !== "workers"))
    fail("Use web: {} or declare web.workers in pside.json.");
  const workers = web.workers ?? {};
  if (typeof workers !== "object" || Array.isArray(workers) || Object.keys(workers).length > 8)
    fail("web.workers must map up to eight output names to source files.");
  const sources = new Map();
  for (const [path, bytes] of project)
    if (path.startsWith("ui/")) sources.set(safePath(path), bytes);
  for (const key of ["psibase.json", "site/_csp", "site/_spa"])
    if (files.has(key)) sources.set("release/" + key, files.get(key));

  function put(path, bytes) {
    if (files.has(path) && path !== "site/index.html")
      fail("A static file conflicts with the web compiler output " + path);
    files.set(path, bytes);
  }
  async function compile(file, worker) {
    if (!sources.has(file) || !/^ui\/[a-zA-Z0-9_./-]+\.(?:[jt]sx?|mjs)$/.test(file))
      fail("Set a valid web entry file under ui/ in pside.json.");
    sources.set("pside.json", encode(JSON.stringify({ name, entry: file })));
    sources.set("index.html", worker
      ? encode('<script type="module" src="' + file + '"></script>')
      : files.get("site/index.html"));
    return (await build(sources, log)).files;
  }
  const app = await compile(entry, false);
  for (const key of ["site/index.html", "site/app.js", "site/app.css", "site/THIRD-PARTY.txt"])
    if (app.has(key)) put(key, app.get(key));

  for (const output of Object.keys(workers).sort()) {
    if (!/^[a-zA-Z0-9_-]+\.m?js$/.test(output)) fail("Invalid web worker filename " + output);
    const worker = await compile(workers[output], true);
    if (worker.has("site/app.css")) fail("Web workers cannot import stylesheets.");
    put("site/" + output, worker.get("site/app.js"));
  }
}
