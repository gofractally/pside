import { resolve, join, dirname, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";
import {
  mkdir,
  writeFile,
  readFile,
  readdir,
  lstat,
  realpath,
  mkdtemp,
  rm,
} from "node:fs/promises";
import { createReadStream } from "node:fs";
import { createBrotliDecompress } from "node:zlib";
import { pipeline } from "node:stream/promises";
import { createServer } from "node:http";
import { randomBytes } from "node:crypto";
import { tmpdir } from "node:os";
import { safePath, fingerprint } from "./files.mjs";
import { deploy } from "./deploy.mjs";
import { createAiRelay } from "./ai-relay.mjs";
export const home = fileURLToPath(new URL("./", import.meta.url));

export async function readTree(dir) {
  dir = resolve(dir);
  const files = new Map();
  async function walk(part) {
    for (const e of (
      await readdir(join(dir, part), { withFileTypes: true })
    ).sort((a, b) => (a.name < b.name ? -1 : 1))) {
      if (e.name.startsWith(".") || ["node_modules", "target"].includes(e.name))
        continue;
      const p = safePath(part + e.name);
      if (/\.(key|p12|pfx|pem)$/i.test(p))
        throw Error("Keep key material outside the project and release.");
      if (e.isDirectory()) await walk(p + "/");
      else if (e.isFile())
        files.set(p, new Uint8Array(await readFile(join(dir, p))));
      else throw Error("Links and special files are not project inputs: " + p);
    }
  }
  await walk("");
  return files;
}
export async function createTree(dest, files) {
  await mkdir(dirname(resolve(dest)), { recursive: true });
  await mkdir(dest, { mode: 0o700 });
  for (const [key, data] of files) {
    const file = join(dest, safePath(key));
    await mkdir(dirname(file), { recursive: true });
    await writeFile(file, data, { flag: "wx" });
  }
}
export async function publish(files, opts, hash) {
  if (hash !== (await fingerprint(files)))
    throw Error("The release changed. Review it again.");
  let beforeRelease;
  if (!opts.dryRun) {
    const { checkReleaseDependencies } = await import("./interface-project.mjs");
    const prior = await checkReleaseDependencies(files, opts.node);
    if (prior) beforeRelease = () => checkReleaseDependencies(files, opts.node, prior);
  }
  const temp = await mkdtemp(join(tmpdir(), "pside-"));
  try {
    const d = join(temp, "release");
    await createTree(d, files);
    return await deploy(d, {
      ...opts,
      beforeRelease,
      folder: opts.folder || "/" + opts.account + "-" + hash.slice(0, 16),
    });
  } finally {
    await rm(temp, { force: true, recursive: true });
  }
}

const mime = {
  html: "text/html",
  css: "text/css",
  js: "text/javascript",
  mjs: "text/javascript",
  json: "application/json",
  svg: "image/svg+xml",
  wasm: "application/wasm",
  jpg: "image/jpeg",
};
const publicFiles =
  /^(?:index\.html|desk\.css|dependencies\.css|pass\.css|(?:build-profiles|wasm-size|efficiency|developer|developer-view|source-fork|developer-reader|release-git|self-preview|self-host|self-assets|app-rust|app-live|appstore-rust|appstore-web|build-jobs|rustc-job|client-schema|publish|deploy-panel|cpp-service|interface-project|interface-compat|interface-bindings|project-libraries|ai-client|ai-tools|intellisense|intellisense-worker|typed-interfaces|appstore-types|typecheck|cargo|compiler-cache|compiler-store|cargo-driver|cargo-opt|cargo-schema|macro-host|pass-broker|verify|verify-panel|store-read|archive|home-shell|playground|live|multi-user|user-scenario|user-frame|background-lab|peer-dock|peer-intro|peer-home|chain-runtime|native-profile|ai-chain|preview-build|example-upgrade|debug|debug-session|debug-compile|debug-panel|debug-probes|desk|schema-docs|annotations|account-api|api-docs|doc-markdown|doc-reference|dependencies|service-api|app-view|layout|vim|chain|chain-panel|worker|engine|files|cpp|rust|project|prompt|ai-panel|ai-audit|audit-project|audit-worker|audit-panel|github|github-vault|github-panel|github-open|github-graph|github-view|github-full|git-sync|git-panel|git-exchange|git-store|git-app|git-integrate|git-diff|ai-workspace|ai-git|pinned|test-funding|test-worker|test-runner|test-panel|test-compiler|ai-core|ai-practice|ai-check|ai-capture|ai-preview|ai-checkout|provenance|git|schema)\.mjs|mark\.svg|network\/(?:[a-z0-9-]+\.mjs|sdk\/(?:[a-z0-9-]+\/)?[a-z0-9-]+\.(?:js|mjs|json|lock))|sdk\/.+|templates\/.+|examples\/.+)$/;
export async function serve(opts) {
  const base = await realpath(home);
  let origin,
    busy = false;
  // The browser can only use a target explicitly selected on the terminal.
  // No key path, secret or proxy option crosses the local API.
  const active = !!opts.allowDeploy;
  if (active && opts.aiModel !== undefined)
    throw Error("Run --ai-model and --allow-deploy in separate sessions.");
  const ai = createAiRelay(opts.aiModel);
  const token = randomBytes(32).toString("hex");
  if (active) {
    if (!opts.account || !opts.node)
      throw Error("Choose --node and --account to enable deployment.");
    const url = new URL(opts.node);
    if (
      !/^https?:$/.test(url.protocol) ||
      url.username ||
      url.password ||
      url.search ||
      url.hash
    )
      throw Error("Choose an HTTP(S) node without credentials.");
  }
  const srv = createServer(async (req, res) => {
    const send = (status, value) => {
      res.writeHead(status, {
        "Content-Type": "application/json",
        "Cache-Control": "no-store",
      });
      res.end(JSON.stringify(value));
    };
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Cross-Origin-Resource-Policy", "same-origin");
    res.setHeader("X-Frame-Options", "DENY");
    res.setHeader("Referrer-Policy", "no-referrer");
    const reject = () => send(403, { error: "Refused local request." });
    try {
      if (
        "http://" + req.headers.host !== origin ||
        (req.headers.origin && req.headers.origin !== origin)
      )
        return reject();
      const u = new URL(req.url, origin);
      if (u.origin !== origin) return reject();
      if (
        req.headers["sec-fetch-site"] &&
        !["same-origin", "none"].includes(req.headers["sec-fetch-site"]) &&
        u.pathname !== "/"
      )
        return reject();
      if (u.pathname.startsWith("/ai/")) {
        if (u.search) return reject();
        if (u.pathname === "/ai/session" && req.method === "GET")
          return send(200, ai?.session() ?? null);
        if (
          u.pathname !== "/ai/propose" ||
          req.method !== "POST" ||
          !ai ||
          req.headers.origin !== origin ||
          req.headers["content-type"] !== "application/json" ||
          req.headers["x-pside-ai"] !== ai.session().token
        )
          return reject();
        return await ai.propose(req, res, send);
      }
      if (u.pathname === "/target.json" && req.method === "GET")
        return send(
          200,
          active ? { account: opts.account, node: opts.node, token, optionalListing: true } : null,
        );
      if (u.pathname === "/publish" && req.method === "POST") {
        if (
          !active ||
          busy ||
          req.headers.origin !== origin ||
          req.headers["x-pside-session"] !== token ||
          req.headers["content-type"] !== "application/json"
        )
          return reject();
        busy = true;
        try {
          const chunks = [];
          let n = 0;
          for await (const chunk of req) {
            n += chunk.length;
            if (n > 32 * 1024 * 1024)
              throw Error("Release exceeds the local bridge limit.");
            chunks.push(chunk);
          }
          const { hash, entries, account, confirm, list } = JSON.parse(
            Buffer.concat(chunks).toString(),
          );
          if (
            account !== opts.account ||
            confirm !== account ||
            typeof list !== "boolean" ||
            !Array.isArray(entries) ||
            entries.length > 4096
          )
            return reject();
          const files = new Map();
          for (const [key, data] of entries) {
            if (typeof data !== "string" || files.has(key))
              throw Error("Invalid file.");
            files.set(
              safePath(key),
              new Uint8Array(Buffer.from(data, "base64")),
            );
          }
          if (
            JSON.parse(new TextDecoder().decode(files.get("psibase.json")))
              .account !== account
          )
            return reject();
          const { deploymentPlan } = await import("./publish.mjs");
          deploymentPlan(files, account, list);
          const result = await publish(files, { ...opts, dryRun: false, list }, hash);
          return send(200, result);
        } finally {
          busy = false;
        }
      }
      if (req.method !== "GET") return reject();
      const p =
        u.pathname === "/"
          ? "index.html"
          : safePath(decodeURIComponent(u.pathname.slice(1)));
      if (!publicFiles.test(p))
        return send(404, { error: "Missing resource." });
      // In self-built releases the SDK may be stored as Brotli files.
      // Serve the same decoded module and MIME type as the chain's sites host.
      let stored = p, f;
      try {
        f = await realpath(join(base, p));
      } catch (error) {
        if (error.code !== "ENOENT" || !p.startsWith("sdk/") || p.endsWith(".br")) throw error;
        stored = p + ".br";
        f = await realpath(join(base, stored));
      }
      if (
        f !== join(base, stored) ||
        relative(base, f).startsWith(".." + sep) ||
        !publicFiles.test(stored)
      )
        return reject();
      if (opts.sign && f === (await realpath(opts.sign))) return reject();
      const info = await lstat(f);
      if (!info.isFile()) return reject();
      if (p === "index.html") {
        // The self-hosting build adds Home plugin and offline bootstraps.
        // A standalone loopback editor has neither a Supervisor nor a Home.
        const html = (await readFile(f, "utf8"))
          .replace(/<meta name="(?:pside-host|psibase-plugins|pside-offline-version)" [^>]+>/g, "")
          .replace('<script type="module" src="offline-panel.mjs"></script>', "");
        res.writeHead(200, { "Content-Type": "text/html", "Cache-Control": "no-cache" });
        return res.end(html);
      }
      const compressed = stored !== p;
      const sendEncoded = compressed && /(?:^|,)\s*br\s*(?:,|$)/i.test(req.headers["accept-encoding"] || "");
      res.writeHead(200, {
        "Content-Type": mime[p.split(".").pop()] || "application/octet-stream",
        ...(!compressed || sendEncoded ? { "Content-Length": info.size } : {}),
        ...(compressed ? { Vary: "Accept-Encoding" } : {}),
        ...(sendEncoded ? { "Content-Encoding": "br" } : {}),
        "Cache-Control": "no-cache",
      });
      if (compressed && !sendEncoded)
        await pipeline(createReadStream(f), createBrotliDecompress(), res);
      else await pipeline(createReadStream(f), res);
    } catch (e) {
      if (!res.headersSent)
        send(e.code === "ENOENT" ? 404 : 400, {
          error: e.code ? "Cannot read this resource." : e.message,
        });
      else res.destroy();
    }
  });
  await new Promise((r, j) =>
    srv.once("error", j).listen(Number(opts.port ?? 4184), "127.0.0.1", r),
  );
  origin = "http://127.0.0.1:" + srv.address().port;
  // Embedded test hosts reserve stdout for the machine-readable report.
  if (opts.quiet && !active && !ai) return srv;
  console.log("PsiDE  " + origin + "/");
  if (ai)
    console.log(
      "AI proposals enabled. Up to 12 requests to OpenAI per session. Usage may incur charges.",
    );
  console.log(
    active
      ? "Local deploy enabled for @" + opts.account + " on " + opts.node
      : "Editing and builds only. No signing authority.",
  );
  return srv;
}
