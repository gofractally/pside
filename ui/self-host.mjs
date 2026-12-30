// The app supplies a static service worker. Its source is only packaged,
// never imported into the editor or evaluated by the compiler.
import { sha256 } from "./self-assets.mjs";
const utf8 = s => new TextEncoder().encode(s);
export async function offlineModules(out, worker, html, add, account) {
  if (!html.includes("<head>") || html.includes(account + "-offline"))
    throw Error("Expected an unassembled HTML entry point.");
  const offline = html.replace("<head>", '<head>\n    <meta name="' + account + '-offline" content="true" />');
  const assets = { "index.html": await sha256(utf8(offline)) };
  for (const [path, bytes] of [...out].sort(([a],[b]) => a < b ? -1 : a > b ? 1 : 0)) {
    if (/^site\/[a-z0-9-]+\.(?:m?js|css|svg)$/.test(path))
      assets[path.slice(5)] = await sha256(bytes);
  }
  const version = await sha256(utf8(JSON.stringify({assets,worker})));
  out.set("site/index.html", utf8(html.replace("<head>",
    '<head>\n    <meta name="' + account + '-offline-version" content="' + version + '" />')));
  add("site/__offline__/sw.js", utf8("const BUILD = " +
    JSON.stringify({version,assets,html:offline}) + ";\n" + worker));
}
