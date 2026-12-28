// Only the editor can call this module. A preview runs in an opaque sandbox
// and has neither a Home session nor access to the local signing bridge.
import { accountNumber, accountName } from "./sdk/account-codec.mjs";
import { byteCount, fingerprint } from "./files.mjs";
import { checkReleaseDependencies } from "./dependency-reads.mjs";

const parse = (files, path) => {
  if (!files.has(path)) throw Error("Missing " + path);
  return JSON.parse(
    new TextDecoder("utf-8", { fatal: true }).decode(files.get(path)),
  );
};
function field(value, max) {
  return (
    typeof value === "string" &&
    value.trim() &&
    value.trim() === value &&
    !/[\x00-\x1f\x7f]/.test(value) &&
    new TextEncoder().encode(value).length <= max
  );
}
// The manifest alone assigns code. Require a unique target and matching
// schema for each compiled service before opening any signing flow.
export function serviceModules(files, account) {
  const app = parse(files, "psibase.json");
  const code = app.code === undefined ? {} : app.code;
  if (!code || typeof code !== "object" || Array.isArray(code))
    throw Error("Invalid service mapping in psibase.json.");
  for (const file of files.keys())
    if (file.startsWith("server/") && file !== "server/nodelocal.wasm" &&
      (file.endsWith(".wasm.br") || (file.endsWith(".wasm") && !Object.hasOwn(code,file))))
      throw Error("Unmapped or compressed service " + file);
  const owner = accountNumber(account);
  if (Object.keys(code).length && (app.account !== account || !owner || owner & 255n))
    throw Error("Select the primary account this application was built for.");
  const used = new Set();
  return Object.entries(code).map(([name,suffix]) => {
    if (!/^server\/[^/]+\.wasm$/.test(name) || /^server\/(?:service|query|validate|index\d+|nodelocal)\.wasm$/.test(name))
      throw Error("Use a project-specific name under server/ for " + name);
    if (typeof suffix!=="string" || (suffix!=="" && !/^\+[1-9]\d{0,2}$/.test(suffix)))
      throw Error("Invalid account mapping for " + name);
    const sub=Number(suffix);
    if (sub>255 || used.has(sub)) throw Error("Duplicate or invalid target " + suffix);
    used.add(sub);
    const wasm = files.get(name);
    const path = name.slice(0,-5)+".schema.json";
    const text = files.get(path);
    if (!wasm || !text || ![0,97,115,109,1,0,0,0].every((b,i)=>wasm[i]===b))
      throw Error("Check " + name + " and " + path);
    const source = new TextDecoder("utf-8",{fatal:true}).decode(text);
    const schema = JSON.parse(source);
    if (![account+suffix, accountName(owner)+suffix].includes(schema?.service) ||
      !schema.types || !schema.actions || (sub===1 && !schema.actions.serveSys) ||
      (sub===255 && !schema.actions.verifySys)) throw Error("Check the account and actions in " + path);
    return {sub,name,wasm,source,target:account+suffix};
  }).sort((a,b)=>a.sub-b.sub);
}

export function listing(files, account) {
  if (!account || parse(files, "psibase.json").account !== account)
    throw Error("Rebuild the project for the selected account.");
  const { name: title, summary, category } = parse(files, "profile.json");
  if (!field(title, 40) || !field(summary, 100))
    throw Error(
      "Use a name of up to 40 bytes and a single-line summary of up to 100 bytes in the listing profile.",
    );
  if (
    ![
      "games",
      "productivity",
      "money",
      "social",
      "tools",
      "media",
      "developer",
      "network",
    ].includes(category)
  )
    throw Error("Choose a valid App Store category in the listing profile.");
  serviceModules(files, account);
  return { title, summary, category };
}

// Files' app grant currently accepts one raw chunk per file. Check the
// complete release before requesting storage permission or uploading bytes.
export function browserUploadIssue(files) {
  for (const [path, bytes] of files) {
    if (bytes.length > 1048576 || path.endsWith(".br"))
      return "Use clpsi pside deploy for this release. Browser uploads support uncompressed files up to 1 MiB each. Check " + path + ".";
  }
  return "";
}

// Pin every call to the chosen principal and snapshot. Files computes the
// folder CID independently. The Store approves publication and listing as
// one transaction. A partial upload never switches the current site.
export async function publishWithHome(
  plugin,
  result,
  { progress = () => {}, current, network },
) {
  const { files, account, hash } = result;
  const check = () => {
    if (!current() || plugin.state().user !== account)
      throw Error("Account or build changed. Review the release again.");
  };
  check();
  const card = listing(files, account);
  if (hash !== (await fingerprint(files)))
    throw Error("The release changed. Rebuild before publishing.");
  const issue = browserUploadIssue(files);
  if (issue) throw Error(issue);
  const checked = await checkReleaseDependencies(files,network);
  check();
  const total = String(byteCount(files)),
    name = "r-" + hash;
  let i = 0;
  for (const [path, bytes] of files) {
    check();
    progress("Storing file " + ++i + " of " + files.size + " in Files…");
    await plugin.callAs(account, "stage", {
      account,
      name,
      path,
      bytes,
      total,
    });
  }
  check();
  if(checked) await checkReleaseDependencies(files,network,checked);
  check();
  if (hash !== (await fingerprint(files))) throw Error("The release changed. Review it again.");
  check();
  progress([...files.keys()].some(p=>p.startsWith("server/")&&p.endsWith(".wasm"))
    ? "Review the service code, schemas and listing in the App Store…"
    : "Approve the listing and site in the App Store…");
  const cid = await plugin.callAs(account, "publishListing", {
    account,
    name,
    ...card,
  });
  if (!cid || typeof cid !== "string")
    throw Error(
      "The App Store did not return a release receipt. Check the listing before trying again.",
    );
  return { cid, folder: "/apps/pside/" + name };
}

const roleMessage =
  "Publishing requires an account with its own sign-in. Choose Return in the Home account menu.";
export function homePublisher({
  plugin,
  account,
  dock,
  network,
  onChange,
  inRole = () => false,
}) {
  let last;
  const refresh = () => {
    const user = plugin.state().user;
    if (last !== user) {
      last = user;
      queueMicrotask(onChange);
    }
  };
  plugin.onState(refresh);
  return {
    network,
    async state() {
      const available = await plugin.accounts().catch(() => []);
      const user = plugin.state().user || undefined;
      const acting = inRole();
      return {
        user,
        accounts: [...new Set([user, ...available].filter(Boolean))],
        manage: true,
        canCreate: !!user && !acting,
        acting,
        siteOnly: false,
      };
    },
    async create() {
      if (!plugin.state().user)
        throw Error("Sign into Home before creating an app account.");
      if (inRole()) throw Error(roleMessage);
      // The same independent account flow as Home's “Create a new account”.
      // A delegated role cannot submit the App Store's joined release.
      dock.open("invite", "/");
    },
    async select(name) {
      if (name && name === plugin.state().user) return;
      if (!plugin.state().user) return account.signIn();
      return account.switchTo(name);
    },
    async publish(result, options) {
      if (inRole()) throw Error(roleMessage);
      return publishWithHome(plugin, result, {
        ...options,
        network,
        current: () => !inRole() && options.current(),
      });
    },
  };
}

function base64(bytes) {
  let str = "";
  for (let i = 0; i < bytes.length; i += 16384)
    str += String.fromCharCode(...bytes.subarray(i, i + 16384));
  return btoa(str);
}
export async function publisher({ onChange = () => {} } = {}) {
  if (document.querySelector('meta[name="pside-host"][content="psibase"]')) {
    const network =
      location.protocol + "//" + location.host.split(".").slice(1).join(".");
    // Home's hello carries a role level. Listen before loading the client
    // library, whose public state exposes the username without that field.
    // This is a UI guard only. Home enforces role permissions on each send.
    const home = location.protocol + "//home." + new URL(network).host;
    let acting = false;
    window.addEventListener("message", (event) => {
      if (
        event.source !== window.parent ||
        event.origin !== home ||
        event.data?.dock !== 1 ||
        event.data.type !== "hello"
      )
        return;
      if (acting === !!event.data.level) return;
      acting = !!event.data.level;
      onChange();
    });
    const { clientPlugin, account, dock } =
      await import("./sdk/deps/common-lib.js");
    return homePublisher({
      plugin: clientPlugin(),
      account,
      dock,
      network,
      onChange,
      inRole: () => acting,
    });
  }
  const target =
    location.protocol === "file:"
      ? null
      : await fetch("./target.json", { cache: "no-store" })
          .then((r) => (r.ok ? r.json() : null))
          .catch(() => null);
  return {
    network: target?.node,
    async state() {
      return {
        user: target?.account,
        accounts: target ? [target.account] : [],
        canCreate: false,
        local: !!target,
        siteOnly: false,
      };
    },
    async publish(result, { confirm, current }) {
      if (
        !target ||
        target.account !== result.account ||
        confirm !== target.account ||
        !current()
      )
        throw Error("Check the signing account and rebuild before publishing.");
      listing(result.files, result.account);
      const res = await fetch("./publish", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-pside-session": target.token,
        },
        body: JSON.stringify({
          account: result.account,
          confirm,
          hash: result.hash,
          entries: [...result.files].map(([k, v]) => [k, base64(v)]),
        }),
      });
      const out = await res.json();
      if (!res.ok) throw Error(out.error || "Could not publish the listing.");
      return out;
    },
  };
}
