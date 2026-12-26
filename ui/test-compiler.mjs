// Browser-only tests use a scratch project. Never write fixture aliases into
// the application or expose project code to the compiler's JS environment.
import { safePath } from "./files.mjs";
import { build } from "./engine.mjs";
const encode = (s) => new TextEncoder().encode(s);
const decode = (b) => new TextDecoder("utf-8", { fatal: true }).decode(b);
const get = (files, path) => {
  if (!files.has(safePath(path))) throw Error("Missing " + path);
  return decode(files.get(path));
};
function resolve(path, id) {
  const stack = path.split("/").slice(0, -1);
  for (const part of id.split("/")) {
    if (part === "..") {
      if (!stack.length) throw Error("Import leaves the project");
      stack.pop();
    } else if (part && part !== ".") stack.push(part);
  }
  return safePath(stack.join("/"));
}
function rel(path, target) {
  return "./" + "../".repeat(path.split("/").length - 1) + safePath(target);
}
// Restrict substitutions to module specifiers, with exact matches first.
function prepare(files, { imports = {}, preamble = {}, mount = {} }) {
  const keys = Object.keys(imports).sort((a, b) => b.length - a.length);
  if (
    !keys.length &&
    !Object.keys(mount).length &&
    !Object.keys(preamble).length &&
    ![...files].some(
      ([path, b]) =>
        /\.(?:[jt]sx?|mjs|mts)$/.test(path) &&
        /\?(?:raw|exists|bytes)/.test(decode(b)),
    )
  )
    return;
  const raw = new Map();
  for (const [path, b] of [...files]) {
    if (!/\.(?:[jt]sx?|mjs|mts)$/.test(path)) continue;
    const original = decode(b);
    let body = original;
    if (Object.hasOwn(mount, path)) {
      const fn = mount[path];
      if (!/^[a-zA-Z_$][\w$]*$/.test(fn))
        throw Error("Invalid test entry function");
      const last = [...body.matchAll(/^import\s+[^;]+?["'];\s*$/gm)].at(-1);
      if (!last) throw Error("Expected static imports at the top of " + path);
      const offset = last.index + last[0].length;
      body =
        body.slice(0, offset) +
        "\nexport function " +
        fn +
        "(){\n" +
        body.slice(offset) +
        "\n}";
    }
    const source =
      (Object.hasOwn(preamble, path) ? preamble[path] + "\n" : "") + body;
    const next = source.replace(
      /\/\*[\s\S]*?\*\/|\/\/[^\r\n]*|"(?:\\.|[^"\\\r\n])*"|'(?:\\.|[^'\\\r\n])*'|`(?:\\.|[^`\\])*`|(\b(?:from|import)\s*(?:\(\s*)?)(["'])([^"'\n\r]+)\2/g,
      (match, left, q, spec) => {
        if (!left) return match;
        const binary = spec.endsWith("?bytes"),
          text = spec.endsWith("?raw"),
          exists = spec.endsWith("?exists"),
          id = binary
            ? spec.slice(0, -6)
            : text
              ? spec.slice(0, -4)
              : exists
                ? spec.slice(0, -7)
                : spec;
        const alias = keys.find(
          (k) => k === id || (k.endsWith("/") && id.startsWith(k)),
        );
        if (!binary && !alias && !text && !exists && !id.endsWith(".mts"))
          return match;
        let target;
        if (alias) target = safePath(imports[alias] + id.slice(alias.length));
        else if (id.startsWith(".")) target = resolve(path, id);
        else return match;
        if (binary) {
          const key = "pside-test-binary/" + raw.size + ".js";
          if (!files.has(target) || files.has(key))
            throw Error("Invalid binary fixture " + target);
          const bytes = files.get(target);
          let value = "";
          for (let i = 0; i < bytes.length; i += 8192)
            value += String.fromCharCode(...bytes.subarray(i, i + 8192));
          files.set(
            key,
            encode(
              "export default Uint8Array.from(atob(" +
                JSON.stringify(btoa(value)) +
                "),x=>x.charCodeAt(0));",
            ),
          );
          raw.set(key, key);
          target = key;
        } else if (exists) {
          const key = "pside-test-exists/" + files.has(target) + ".js";
          files.set(key, encode("export default " + files.has(target) + ";"));
          target = key;
        } else if (text) {
          if (!raw.has(target)) {
            const key = "pside-test-raw/" + raw.size + ".js";
            if (files.has(key)) throw Error("Test fixture path conflict");
            files.set(
              key,
              encode(
                "export default " + JSON.stringify(get(files, target)) + ";",
              ),
            );
            raw.set(target, key);
          }
          target = raw.get(target);
        } else if (target.endsWith(".mts")) target += ".ts";
        else if (!alias) return match;
        return left + q + rel(path, target) + q;
      },
    );
    if (next !== original || path.endsWith(".mts"))
      files.set(path.endsWith(".mts") ? path + ".ts" : path, encode(next));
  }
}
async function compileArtifact(files, output, log) {
  const project = new Map(files);
  const app = JSON.parse(get(project, "pside.json"));
  const worker = app.units?.find(
    (u) => u.role === "worker" && u.output === output,
  );
  if (!worker) throw Error("Build this project first to provide " + output);
  const required = new Set([worker.name]);
  for (const u of [...app.units].reverse())
    if (required.has(u.name))
      for (const dep of u.dependencies) required.add(dep);
  app.units = app.units.filter((u) => required.has(u.name));
  project.set("pside.json", encode(JSON.stringify(app)));
  const { compileTestWorker } = await import("./test-worker.mjs");
  return compileTestWorker(project, log);
}
export async function compileTests(project, options = {}, log = () => {}) {
  const files = new Map(project);
  const spec = JSON.parse(get(files, "tests/pside.json"));
  const {
    entry,
    schema,
    queries,
    generated,
    sdl,
    rust,
    cpp,
    artifacts = [],
  } = spec;
  safePath(entry);
  const outputs = new Map();
  if (!options.discover)
    for (const name of artifacts) {
      safePath(name);
      const data =
        options.artifacts?.get(name) ??
        (await compileArtifact(files, name, log));
      if (!data) throw Error("Missing artifact " + name);
      outputs.set(name, data);
    }
  prepare(files, spec);
  const html = spec.html ? get(files, spec.html) : "";
  for (const name of files.keys())
    if (name.startsWith("release/")) files.delete(name);
  files.set(
    "pside.json",
    encode(
      JSON.stringify({
        name: "Browser tests",
        entry,
        schema,
        queries,
        generated,
        sdl,
        rust,
        cpp,
      }),
    ),
  );
  files.set("release/psibase.json", encode('{"account":"tests"}'));
  files.set(
    "index.html",
    encode(
      '<!doctype html><html><head></head><body><script type="module" src="/' +
        entry +
        '"></script></body></html>',
    ),
  );
  const result = await build(files, log);
  return {
    code: result.files.get("site/app.js"),
    css: result.files.get("site/app.css"),
    html,
    outputs,
  };
}
