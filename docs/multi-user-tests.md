# Test several users on one chain

Put a scenario such as `tests/payments.users.json` in your app repository. Open **Tests**, choose **Discover** and run the suite. You can also choose **Run all**. In a terminal with the same PsiDE SDK, run

```sh
clpsi pside test . --list
clpsi pside test . --suite tests/payments.users.json
clpsi pside test . --browser webkit --json
```

Each scenario starts a new chain. Discovery lists one entry for the whole scenario. Results show individual steps. Selecting a failed step reruns the scenario from the beginning because the preceding steps created its state.

## Example

This example exercises the Tokens project. It asserts the payment on the page event itself, before making another balance query. Check delivery separately to catch a private body that the wrong plugin silently discarded.

```json
{
  "app": "tokens",
  "plugin": "client/client-plugin.wasm",
  "users": ["alice", "bob", "carol"],
  "sync": "synced",
  "steps": [
    {"reset": true},
    {"as": "bob", "call": "send",
     "args": {"token": 1, "to": "alice", "amount": "1.23", "memo": "Payment", "require_ack": false}},
    {"as": "alice", "event": "balance_changed", "count": 1, "expect": {"balance.amount": "101.23"}},
    {"as": "bob", "event": "balance_changed", "count": 1, "expect": {"balance.amount": "98.77"}},
    {"as": "carol", "deliveries": "tokens", "count": 0},
    {"as": "carol", "event": "balance_changed", "count": 0}
  ]
}
```

See `tests/balances.users.json` in Tokens for a second payment that includes Carol and an overdraft that must leave the ledger unchanged.

## Scenario fields

* **app** selects the page and plugin account. **users** selects two to five distinct fixture identities from `alice`, `bob`, `carol`, `door` and `other`.
* **plugin** names a Wasm build output. The editor uses the current project build or builds it from source. For a network-v1 test that requests just the plugin, the test compiler uses unoptimized Rust libraries on both engines and optimizes the final plugin. This avoids a WebKit compiler trap. These test outputs stay in the test session. An existing workspace build exercises its actual release plugin. Omitting this field explicitly selects an SDK dependency plugin (Tokens or NFT). A missing requested output fails the test.
* **services** maps the accounts of an app and its query service to build outputs, for example `{"demo":"server/demo.wasm","demo+1":"server/demo+1.wasm"}`. For Tickets include `verify-tkt` too. The chain checks their hashes on boot. The fixture reserves system services. Omit this field to use its pinned services, as the Tokens scenario does. The chain does not install arbitrary package graphs or create new test identities.
* **sync** names the plugin's page event carrying a numeric `block` after the plugin has finished processing that block. Emit it even for a block with no relevant changes. The runner waits for all clients at startup and after each call. A missed synchronization point fails with the per-client watermarks. A plugin without this convention can assert positive page events and delivery counts. Asserting zero page events needs the barrier so a slow client cannot pass a privacy test by accident.
* A **call** runs a method on the named user's app page with its own arguments. **expect** compares scalar fields using dot paths, including numeric array indices such as `edges.0.node.amount`. Use **reject** with a substring to require an error and no committed block.
* **event** counts that named page notification. **expect** examines the last matching event. **deliveries** counts service UI event bodies at the client worker boundary, once per matching subscription. A head update alone adds zero. Both counts cover the period since startup or the latest **reset**.
* **reset** clears all clients' observations. The clients, subscriptions, tables, block height and balances stay intact.

## What a pass establishes

A disposable ledger worker runs the service Wasms and the query endpoint. A distinct worker for each user owns its own Supervisor broker, client plugin instances, Wasm memory, table storage, session, subscriptions, timers and Home page channel. Each client has its own ledger port and a separate private port to its sandboxed browser frame. The frame has a unique opaque origin. A call crosses that frame and a page notification counts after the frame acknowledges it. The ledger binds that port to an identity before evaluating any request. It records the initial subscription watermark with the query result. After a successful commit it filters each body by audience, service and watermark before crossing the port. Each worker receives a head update even when its event list is empty. Failed submissions do not advance the head. Stop, timeout and completion tear down the workers, frames and peer sessions.

The controller sees all assertions. Use only test data. The default page forwards calls through the real Home carrier. A project can also provide a frame adapter to run its own page code.

## Browser frames and peer introductions

Add a `frame` object to a multi-user scenario. The Chat project uses the following settings.

```json
{
  "entry": "tests/peer.ts",
  "schema": "site/message-schema",
  "contacts": { "alice": ["bob"], "bob": ["alice"], "carol": [] }
}
```

Use a local TypeScript module under `tests/` and a binary message schema from the checkout. List every actor exactly once in the contact map. A contact is directional. Home applies the contact policy including the separate quotas for noncontacts. An empty contact list does not disable an actor.

The runner bundles the frame entry and its imports separately from your unit tests. It skips aliases, clock replacements and other fixtures in `tests/pside.json`. Every client calls the module’s default export once with its own `{ user, plugin, onEvent, dock }`. Return an object of named methods. Each method receives one arguments object and returns a structured-cloneable value or a promise. The frame remains active between steps, so an incoming call or WebRTC event can be handled while the other user is acting.

* `plugin(method, args)` calls this page’s app through its own Supervisor. `onEvent((name, value) => …)` subscribes to that page’s events and returns an unsubscribe function. A regular scenario `call` still uses this same page.
* `dock.peer` provides the CommonApi peer API, including `present`, `send`, `onMessage`, `call` and `iceServers`. Start the listeners before presenting. Frame code never gets a raw ledger port, another user’s event stream or a login key.
* A step such as `{"as":"alice","frame":"start"}` calls a method on the adapter. Use `args`, `expect` and `reject` as for plugin calls. A frame step can call a real UI event handler, use a DOM control or wait for a receipt.
* Once all actors have started, `{"presented":true}` waits for authenticated presence across the whole group. This fails if a user is offline. It does not establish a data channel.
* `{"as":"carol","introductions":0}` checks deliveries at the Home-to-page boundary since the last `reset`. It includes call replies and excludes presence probes. The count comes from the router before plugin filtering. Check this **after** the intended recipients have acknowledged their messages. Test the application’s data-channel events and stored conversations separately. To catch a disconnected bystander, switch conversation partners and prove that the bystander can send and receive.
* The export includes per-user introduction counts for the entire run. `wireBytesIn` and `wireBytesOut` measure the packed provider records. They exclude login, socket overhead and the data channel. Keep private data out of assertions and error messages. The scenario deadline is 90 seconds after compilation. A frame operation can wait up to 30 seconds.

### What the test authenticates

The browser binds each page port to its app and account. The runner generates a fresh nonextractable signing key per test identity and verifies a signed challenge before issuing a single-use ticket. The provider determines the sender from the redeemed ticket. Each user has a separate Home router. CommonApi, Home’s schema, call and contact checks, its introduction link and the Supervisor ticket checks come from the platform. The local provider transports the actual PSSZ introduction records in memory.

In Chat, each client also creates its own Chat keys and publishes the public keys on the disposable chain. Chat’s client plugins verify the peer identity and DTLS fingerprints. Its regular page adapters negotiate a browser WebRTC data channel and exchange messages and receipts there. A successful introduction alone cannot pass these assertions. Run `clpsi pside test . --suite tests/peer.users.json --browser webkit` from the Chat checkout, or select Chromium.

These tests exercise the peer and client boundary with local keys. They do not sign in through a live Vault or contact a production provider. The frames share a browser process environment. Use separate profiles to test persistent browser storage. Chat uses local ICE candidates with no STUN or TURN servers. Cross-network traversal, media permissions and full-screen interactions need separate tests. Browser sandboxing restricts page capabilities. It does not implement a network firewall for arbitrary WebRTC code. Run only projects you trust.

### Verify the platform adapter

Run the following from the PsiDE checkout with an assembled SDK and installed Playwright engines. The first command uses a small schema and the second uses Chat’s actual schema. Set `PLAYWRIGHT_CORE` to the absolute module location if it is external to the SDK.

```sh
node tools/check-peer.mjs /path/to/ide
node tools/check-peer.mjs /path/to/ide /path/to/chat/site/message-schema
```

Regenerate the two platform modules with esbuild 0.28.2 from a clean gofractally/psibase checkout at `e2ce308a11b5ff2f142429f1bd63b1b53017dd1e`. Keep the SDK’s existing account and PSSZ codecs.

```sh
node tools/build-peer-home.mjs /path/to/psibase ui/peer-home.mjs ui/peer-dock.mts
git diff -- ui/peer-home.mjs ui/peer-dock.mts
```
