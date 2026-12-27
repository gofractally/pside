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

A disposable ledger worker runs the service Wasms and the query endpoint. A distinct worker for each user owns its own Supervisor broker, client plugin instances, Wasm memory, table storage, session, subscriptions, timers and Home page channel. Each worker has one private port. The ledger binds that port to an identity before evaluating any request. It records the initial subscription watermark with the query result. After a successful commit it filters each body by audience, service and watermark before crossing the port. Each worker receives a head update even when its event list is empty. Failed submissions do not advance the head. Stop, timeout and completion terminate all workers.

The test controller is trusted and observes every user's assertions. Never use real funds or secrets. This tests the client boundary and the actual Home carrier with fixture identities and in-memory transport. It does not exercise DOM controls, browser profile isolation, real signing, network transport, or production node authorization. Use an additional end-to-end test for those concerns.
