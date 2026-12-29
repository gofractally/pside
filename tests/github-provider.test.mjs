import { assert, suite } from "./spec.mjs";
import { githubVault, GitHubUnavailable } from "../ui/github-vault.mjs";
import { githubClient, standaloneGitHub } from "../ui/github.mjs";

const test = suite("Hosted GitHub access");
const request = "1".repeat(32);
const grant = "2".repeat(32);
const missing = { ready: false, state: "missing" };
const approved = { ready: true, state: "ready", scope: "*", grant, write: false };

// Use the same origin check, account binding, opaque grant and operation
// boundary as the editor without granting permissions or contacting GitHub.
async function provider(reply) {
  const calls = [], opens = [];
  const state = { user: "alice", status: "live", session: 1, service: "pside" };
  const listener = {};
  const page = {
    parent: {}, location: { origin: "https://pside.example.test" },
    document: { querySelector: () => ({}) },
    addEventListener(name, receive) { listener[name] = receive; },
  };
  const vault = await githubVault(() => {}, page, async () => ({
    dock: { open: (...args) => opens.push(args) },
    clientPlugin: () => ({
      onState(callback) { listener.refresh = callback; },
      state: () => state,
      async callAs(account, method, fields) {
        calls.push({ account, method, fields });
        const result = await reply(method, fields, state);
        return typeof result === "string" ? result : JSON.stringify(result);
      },
    }),
  }));
  listener.message({ source: page.parent, origin: "https://home.example.test",
    data: { dock: 1, type: "hello", supervisor: true, account: state.user } });
  return { vault, calls, opens, state, page };
}

test("Missing provider, malformed status and scope mismatch never request access", async () => {
  for (const result of [
    () => { throw Error("provider unavailable"); },
    () => "not a reply",
    () => ({ ready: false, state: "unavailable" }),
    () => ({ ...approved, scope: "other/project" }),
  ]) {
    const { vault, calls, opens } = await provider(result);
    await assert.rejects(vault.setup("*", false), GitHubUnavailable);
    await assert.rejects(vault.setup("org/project", true), GitHubUnavailable);
    assert.deepEqual(calls.map(c => c.method), ["github_status", "github_status"]);
    assert.deepEqual(opens, []);
  }
});

test("Check without prompting, then recheck the provider before opening GitHub", async () => {
  let online = true;
  const { vault, calls, opens } = await provider(() => {
    if (!online) throw Error("disconnected");
    return missing;
  });
  assert.deepEqual(await vault.status("*"), { ...missing, previous: false });
  assert.equal(await vault.connection("org/project"), null);
  online = false;
  await assert.rejects(vault.setup("*", false), GitHubUnavailable);
  assert.deepEqual(calls.map(c => c.method), Array(3).fill("github_status"));
  assert.deepEqual(opens, []);
});

test("Declined discovery opens only the GitHub app and lists no repositories", async () => {
  const { vault, calls, opens } = await provider(method => ({
    github_status: missing, github_authorize: request, github_poll: { state: "declined" },
  })[method]);
  await assert.rejects(vault.setup("*", false), /access declined/);
  assert.deepEqual(opens, [["github", "/?request=" + request]]);
  assert.deepEqual(calls.map(c => c.method), ["github_status", "github_authorize", "github_poll"]);
  assert.deepEqual(calls[1].fields, { repo: "*", write: false });
  assert.deepEqual(calls[2].fields, { id: request });
});

test("Existing read grant is reused and discovery goes through the provider", async () => {
  const { vault, calls, opens } = await provider(method =>
    method === "github_status" ? approved :
      { status: 200, body: JSON.stringify([{ full_name: "Org/Example", private: true }]) });
  assert.deepEqual(await vault.setup("*", false), { ready: true, write: false, all: true });
  assert.deepEqual(await vault.repositories(1), [{ repo: "org/example", private: true }]);
  assert.deepEqual(opens, []);
  assert.deepEqual(calls.map(c => c.method), ["github_status", "github_status", "github_execute"]);
  assert.equal(calls[2].account, "alice");
  assert.equal(calls[2].fields.grant, grant);
  assert.deepEqual(JSON.parse(calls[2].fields.operation), { op: "repositories", page: 1 });
});

test("Push escalation requests only the selected repository and checks the response scope", async () => {
  const { vault, calls, opens } = await provider(method => ({
    github_status: approved, github_authorize: request,
    github_poll: { ...approved, write: true, scope: "org/project" },
  })[method]);
  assert.deepEqual(await vault.setup("Org/Project", true), { ready: true, write: true });
  assert.deepEqual(opens, [["github", "/?request=" + request]]);
  assert.deepEqual(calls[1], { account: "alice", method: "github_authorize",
    fields: { write: true, repo: "org/project" } });
});

test("An account change during the preflight prevents opening a grant request", async () => {
  const { vault, calls, opens } = await provider((method, fields, state) => {
    state.session++;
    return missing;
  });
  await assert.rejects(vault.setup("org/project", true), /session changed/);
  assert.equal(calls.length, 1);
  assert.deepEqual(opens, []);
});

test("Standalone transport is unavailable to Home even without a session", async () => {
  const { page } = await provider(() => missing);
  assert.equal(standaloneGitHub(page), false);
  if (typeof window !== "undefined" && !standaloneGitHub()) {
    assert.throws(() => githubClient({ repo: "org/project" }, false), /GitHub app/);
    assert.throws(() => githubClient({ repo: "org/project", token: "invalid" }, true), /GitHub app/);
  }
});
