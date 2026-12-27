// Shared test cases for Node, WebKit and Chromium. The code under test
// is loaded from the local checkout, including the host plugin loader.
export function publicationCases({
  test,
  assert,
  core,
  modules,
  releases,
  Broker,
  startPlugin,
  checkSignedActions,
}) {
  const hex = (data) =>
    Array.from(
      typeof data === "string" ? new TextEncoder().encode(data) : data,
      (byte) => byte.toString(16).padStart(2, "0"),
    )
      .join("")
      .toUpperCase();
  const unhex = (s) =>
    new TextDecoder().decode(
      Uint8Array.from(s.match(/../g), (h) => parseInt(h, 16)),
    );
  const decisions = {
    accounts: ["publication", "answer_publication"],
    ipfs: ["publication_request", "publication_answer"],
    appstore: ["listing_request", "answer_listing"],
  };

  async function exercise(count, listed, outcome) {
    const release = releases[count],
      rows = new Map(),
      approvals = [],
      submissions = [];
    const broker = await Broker.start(core, "alice", "12".repeat(32), () => {});
    for (const [app, module] of modules) {
      const loaded = broker.addPlugin(
        app,
        await startPlugin(app, module, () => {}),
        Date.now(),
      );
      assert.equal(loaded.error, null);
      for (const call of loaded.hostCalls)
        assert.equal(call.method, "subscribe");
      broker.listen(app);
    }
    let pending;
    const replies = new Map();
    function drive(out) {
      assert.equal(out.error, null);
      for (const reply of out.outside)
        if (reply.inReplyTo) replies.set(reply.inReplyTo, reply);
      for (const c of out.hostCalls) {
        const a = JSON.parse(c.json);
        if (c.method === "present") pending = [c.app, a.request];
        if (c.notification) continue;
        let value = null,
          status = "ok";
        const key = (r) => JSON.stringify([c.app, r.table, r.key]);
        switch (c.method) {
          case "table_get":
            value =
              c.app === "pside" && a.table === "Build"
                ? hex(release.build)
                : (rows.get(key(a)) ?? null);
            break;
          case "table_apply":
            value = a.writes.every(
              (w) =>
                !w.check || (rows.get(key(w)) ?? null) === (w.expect ?? null),
            );
            if (value) for (const w of a.writes) rows.set(key(w), w.value);
            break;
          case "read": {
            assert.equal(c.app, "ipfs");
            const query = unhex(a.request.body);
            const file = Object.entries(release.files).find(([path]) =>
              query.includes("/release/" + path + '"'),
            );
            const data = query.includes("folder(")
              ? { folder: { id: release.cid, hasNextPage: false, entries: [] } }
              : { resolve: { kind: "file", handle: file[1].id, encoding: "" } };
            value = { body: hex(JSON.stringify({ data })), block: null };
            break;
          }
          case "query": {
            assert.equal(c.app, "ipfs");
            const id = unhex(a.request.body);
            value = hex(
              Object.values(release.files).find((f) => f.id === id).data,
            );
            break;
          }
          case "present":
          case "dismiss":
          case "dismiss_to":
            break;
          case "submit":
            assert.equal(c.app, "pside");
            assert.equal(c.confirm, false);
            assert.deepEqual(
              c.joined,
              approvals.map((service) => ({ service, how: "once" })),
            );
            assert.deepEqual(
              a.actions.map((act) => act.service + "." + act.method),
              [
                ...Array(count).fill("setcode.authCode"),
                "setcode.setEntry",
                "ipfs.setPathIf",
                "ipfs.deploy",
                "ipfs.followEntry",
                ...(listed ? ["appstore.list"] : []),
              ],
            );
            submissions.push(c);
            if (outcome === "reject") {
              status = "error";
              value = "listing rejected";
            } else value = { id: "a1", block: null, answers: null };
            break;
          default:
            assert.fail("Unexpected host operation " + c.method);
        }
        drive(
          broker.hostReply(c.id, status, JSON.stringify(value), Date.now()),
        );
      }
    }
    function call(app, method, args) {
      const out = broker.callShown(
        app,
        method,
        JSON.stringify(args),
        Date.now(),
      );
      drive(out);
      return out.request;
    }
    const publish = () =>
      call("pside", listed ? "publishListing" : "publish", {
        account: "alice",
        name: "release",
        ...(listed
          ? { title: "Shop", summary: "Test release", category: "tools" }
          : {}),
      });
    // Home holds this ONE request. Each dismissal causes the broker to
    // redeliver the held plugin call, with no retry from the editor.
    const root = publish();
    for (const name of ["accounts", "ipfs", ...(listed ? ["appstore"] : [])]) {
      assert.equal(replies.has(root), false);
      assert.equal(pending?.[0], name);
      assert.equal(submissions.length, 0);
      const id = pending[1],
        [review, answer] = decisions[name];
      const current = replies.get(call(name, review, { id }));
      assert.equal(current.method, "ok");
      assert.equal(JSON.parse(current.json).account, "alice");
      const allow = outcome !== name;
      pending = null;
      if (allow) approvals.push(name);
      const decision = replies.get(call(name, answer, { id, allow }));
      assert.equal(decision.method, "ok");
      if (!allow) {
        assert.equal(replies.get(root).method, "error");
        assert.equal(submissions.length, 0);
        return;
      }
    }
    const receipt = replies.get(root);
    assert.equal(submissions.length, 1);
    await checkSignedActions(submissions[0]);
    assert.equal(receipt.method, outcome === "reject" ? "error" : "ok");
    assert.equal(
      JSON.parse(receipt.json),
      outcome === "reject" ? "listing rejected" : release.cid,
    );
    assert.equal(replies.has(publish()), false);
    assert.equal(pending[0], "accounts");
    assert.equal(submissions.length, 1, "replay must require fresh approvals");
  }
  for (const n of [0, 1, 2])
    for (const listed of [false, true])
      test(n + " modules, listed=" + listed, () => exercise(n, listed, "ok"));
  for (const name of Object.keys(decisions))
    test(name + " declining prevents submit", () => exercise(1, true, name));
  test("a rejected submit returns an error without fallback or retry", () =>
    exercise(2, true, "reject"));
}
