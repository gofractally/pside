// Edits are deliberately limited to ordinary tables with one setting per
// line. The same Wasm reader that plans the build verifies the entire
// result before the working copy changes. Other TOML styles stay editable
// in the source pane without reformatting the rest of the document.
import { readToml } from "./app-plan.mjs";

const path = "app.toml";
const utf8 = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });
const encode = new TextEncoder();
const same = (a, b) => {
  if (a === b) return true;
  if (!a || !b || typeof a !== "object" || typeof b !== "object" ||
      Array.isArray(a) !== Array.isArray(b)) return false;
  return Object.keys(a).length === Object.keys(b).length &&
    Object.keys(a).every(k => Object.hasOwn(b, k) && same(a[k], b[k]));
};

function change(files, table, key, value) {
  const bytes = files.get(path);
  if (!bytes) throw Error("Add app.toml first.");
  const text = utf8.decode(bytes);
  const doc = readToml(bytes);
  const present = !table || Object.hasOwn(doc, table);
  const node = table ? doc[table] : doc;
  const exists = !!node && Object.hasOwn(node, key);
  if (value === null ? !exists : exists && node[key] === value) return;
  if (typeof value === "string" && /[\x00-\x1f\x7f]/.test(value))
    throw Error("Use a single line without control characters.");
  const manual = () => { throw Error("Edit " + key + " directly in app.toml for this TOML layout."); };
  const nl = text.includes("\r\n") ? "\r\n" : "\n";
  const lines = text.split(nl);
  const quoted = JSON.stringify(key);
  const body = value === null ? null : JSON.stringify(value);
  if (!present) {
    if (table !== "dependencies") manual();
    doc[table] = { [key]: value };
    if (lines.at(-1) !== "") lines.push("");
    lines.push("[dependencies]", quoted + " = " + body, "");
  } else {
    if (!node || typeof node !== "object" || Array.isArray(node)) manual();
    let start = 0;
    if (table) {
      const found = lines.findIndex(line =>
        line.match(/^\s*\[\s*([-\w]+)\s*\]\s*(?:#.*)?$/)?.[1] === table);
      if (found < 0) manual();
      start = found + 1;
    }
    if (!exists) {
      const name = table === "dependencies" ? quoted : key;
      lines.splice(start, 0, name + " = " + body);
    } else {
      let found = false;
      for (let i = start; i < lines.length && !/^\s*\[/.test(lines[i]); ++i) {
        const match = lines[i].match(/^(\s*([\w-]+|"[^"]*"|'[^']*')\s*=\s*)(?:"(?:[^"\\]|\\.)*"|'[^']*')(\s*(?:#.*)?)$/);
        if (!match || ![key, quoted, "'" + key + "'"].includes(match[2])) continue;
        if (body === null) {
          if (match[3].includes("#")) lines[i] = match[3];
          else lines.splice(i, 1);
        } else lines[i] = match[1] + body + match[3];
        found = true;
        break;
      }
      if (!found) manual();
    }
    if (body === null) delete node[key];
    else Object.defineProperty(node, key, {value, enumerable:true, configurable:true});
  }
  const next = encode.encode(lines.join(nl));
  if (!same(readToml(next), doc)) manual();
  files.set(path, next);
}

export function setServiceSource(files, source) {
  change(files, "service", "source", source);
}

export function retarget(files, account) {
  change(files, "", "account", account);
}

export function editDependency(files, name, reason) {
  change(files, "dependencies", name, reason);
}
