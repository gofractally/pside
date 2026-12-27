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

* **app** selects the page and plugin account. **users** selects two to five distinct actors. By default each actor is a fixture account from `alice`, `bob`, `carol`, `door` and `other`. With **devices**, actors are device names and several may map to the same account.
* **plugin** names a Wasm build output. The editor uses the current project build or builds it from source. For a units-v1 or network-v1 test that requests just the plugin, the test compiler uses unoptimized Rust libraries on both engines and optimizes the final plugin. This avoids a WebKit compiler trap. These test outputs stay in the test session. An existing workspace build exercises its actual release plugin. Omitting this field explicitly selects an SDK dependency plugin (Tokens or NFT). A missing requested output fails the test.
* **services** maps the accounts of an app and its query service to build outputs, for example `{"demo":"server/demo.wasm","demo+1":"server/demo+1.wasm"}`. For a service that serves its own queries, specify just `{"demo":"server/demo.wasm"}`. The runner sends HTTP requests to the primary account and never installs a secondary account. For Tickets include `verify-tkt` too. The chain checks their hashes on boot. The fixture reserves system services. Omit this field to use its pinned services, as the Tokens scenario does. The chain does not install arbitrary package graphs or create new test identities.
* **sync** names the plugin's page event carrying a numeric `block` after the plugin has finished processing that block. Emit it even for a block with no relevant changes. The runner waits for all clients at startup and after each call. A missed synchronization point fails with the per-client watermarks. A plugin without this convention can assert positive page events and delivery counts. Asserting zero page events needs the barrier so a slow client cannot pass a privacy test by accident.
* A **call** runs a method on the named user's app page with its own arguments. **expect** compares scalar fields using dot paths, including numeric array indices such as `edges.0.node.amount`. Use `"expect": null` to require an absent result. Use **reject** with a substring to require an error and no committed block.
* **event** counts that named page notification. **expect** examines the last matching event. **deliveries** counts service UI event bodies at the client worker boundary, once per matching subscription. A head update alone adds zero. Both counts cover the period since startup or the latest **reset**.
* **reset** clears all clients' observations. The clients, subscriptions, tables, block height and balances stay intact.

## What a pass establishes

A disposable ledger worker runs the service Wasms and the query endpoint. A distinct worker for each user owns its own Supervisor broker, client plugin instances, Wasm memory, table storage, session, subscriptions, timers and Home page channel. Each client has its own ledger port and a separate private port to its sandboxed browser frame. The frame has a unique opaque origin. A call crosses that frame and a page notification counts after the frame acknowledges it. The ledger binds that port to an identity before evaluating any request. It records the initial subscription watermark with the query result. After a successful commit it filters each body by audience, service and watermark before crossing the port. Each worker receives a head update even when its event list is empty. Failed submissions do not advance the head. Stop, timeout and completion tear down the workers, frames and peer sessions.

The controller sees all assertions. Use only test data. The default page forwards calls through the real Home carrier. A project can also provide a frame adapter to run its own page code.

## Multiple devices and Home sync

Use **devices** to bind each test actor to an account. This works for ordinary ledger and frame tests too. For example, two Alice devices should independently receive her private transfer event. Their local tables, page notifications and plugin instances stay separate. In the contact map of a frame test use actor names as keys and actual account names as contacts.

Use **home** to run Supervisor device sync. The following example runs from the Contacts project. It disconnects the phone, adds a contact from the Mac and checks that the phone finishes its first sync before its first plugin load. The last three checks distinguish a bystander who received nothing from a plugin that hid an incoming record.

```json
{
  "app": "contacts",
  "plugin": "client/client-plugin.wasm",
  "services": {"contacts": "server/contacts.wasm"},
  "users": ["mac", "phone", "carol"],
  "devices": {"mac": "alice", "phone": "alice", "carol": "carol"},
  "home": true,
  "steps": [
    {"as": "phone", "online": false},
    {"as": "phone", "status": {"online": false, "peers": 0}},
    {"as": "mac", "call": "add",
     "args": {"account": "bob", "nickname": "Bob", "note": "Private note"}, "expect": {"problem": ""}},
    {"as": "phone", "online": true},
    {"as": "phone", "status": {"peers": 1, "synced": true, "pluginLoaded": false}},
    {"as": "phone", "call": "contact", "args": {"account": "bob"},
     "expect": {"nickname": "Bob", "note": "Private note"}},
    {"as": "carol", "status": {"online": true, "peers": 0, "received": 0}},
    {"as": "carol", "introductions": 0},
    {"as": "carol", "call": "contact", "args": {"account": "bob"}, "expect": null}
  ]
}
```

Run the complete test from the Contacts checkout with either browser. In the editor, choose **Tests**, **Discover**, then `tests/devices.users.json`. The full scenario also checks an edit on an already loaded plugin, a deletion, offline reads and reconnect.

```sh
clpsi pside test . --suite tests/devices.users.json --browser chromium
clpsi pside test . --suite tests/devices.users.json --browser webkit
```

* **online** toggles the device introduction and WebRTC connections. The isolated store and any running plugin survive the disconnect. The shared test ledger stays available.
* **status** waits up to 28 seconds for the requested connection fields. **online** means a signed introduction session is open. **peers** counts open data channels. **synced** requires at least one peer and every connected peer to have finished sync. **sent** and **received** count data channel messages for the lifetime of that device. **pluginLoaded** checks whether the current app session has loaded the project's plugin Wasm. The runner checks that flag separately from network progress.
* Use `{"as":"mac","closeApp":true}` after creating a record. This shuts down that device's client host, subscriptions and plugin instances. It keeps Home, storage and the transport alive. The next explicit call starts a fresh host. To prove both apps were closed during transfer, keep the receiver offline until after the sender closes, then check `synced: true` and `pluginLoaded: false` on both before querying either.
* **introductions** counts authenticated signaling deliveries since the last reset. Check bystander isolation after the other devices finish exchanging data.
* On a read-only **call**, set `"wait": true` with **expect** to repeat an unmet assertion when a remote update arrives, for up to 30 seconds. The runner waits for the change notification before retrying. Never use it on operations with side effects. A rejected call or committed block prevents retries.
* Home mode loads a trusted frame per device and no project page script. The first explicit call starts the app's plugin through the Home carrier. Use a status step instead of **sync**, which would wait for a plugin event on every device at startup. A project cannot provide its own **frame** or add tables to the Supervisor sharing policy in this mode.

The SDK runs Supervisor's shared-table policy, row validation, peer synchronization and WebRTC transport. The test supplies a separate memory backend per device and a disposable proof key per account. Its provider authenticates each socket independently and routes a broadcast to the account's other instances. Targeting a stale socket fails. A different account cannot target a sibling even if it knows the socket ID. The test controller hosts the peer connections and sees the test data. This exercises the synchronization protocol without a live Vault, real user keys, persistent browser profiles, a rendered Home menu or external signaling infrastructure.

### Replaying a fetched, sealed record

Use the Mail repository's `tests/devices.users.json` as a working example. Capture disposable bytes from an independent test of a verified fetch. Never put a person's credentials or private messages in a scenario. A test project and its reports are readable by anyone with the checkout.

A Home scenario accepts **fixtures** keyed by device name. Each entry may provide the following arrays.

* **rows** holds `{table,key,value}` for the project's own `shared/v1/` tables. Only the source fixture spells the key and value in hex. The runner decodes both when seeding the device. All storage calls and change notifications use bytes. A `{"as":"mac","seed":true}` step conditionally inserts them through Supervisor while the app is closed. A collision fails the entire batch. Leave the receiver's rows empty by omitting the field.
* **pub** holds `{label,value}` for 33-byte test public keys. **decap** holds `{key,eph,context,secret}` for captured test boxes. The selector is `{"kind":"plain","label":"fetched"}` or `{"kind":"first-contact"}`. Each answer matches the requesting app and device, key reference, expected public key if supplied, ephemeral key and context. An unmatched request fails. There is no signing or fallback to a live Vault.

The replay tests reading and replication of previously fetched records. The app's native tests must independently cover sender authentication, creation of the sealed bytes and rejected records. To test an unrelated account, assert zero inbound introductions, zero received frames and the app's own empty result after the positive checks.

### SDK requirements

Use a matching SDK and project checkout for multi-device tests. The trusted SDK supplies `sdk/device-sync.mjs` from the platform's `packages/user/Supervisor/ui/test/device-lab.ts`, `sdk/live-host.mjs` with `ClientHost.sharedChanged`, and `sdk/test-chain.wasm` built from this project's `test-chain` with the `live` feature. The host accepts raw SDK inputs and Brotli-compressed site assets. Regenerate compressed copies and the SDK bootstrap manifest together when preparing a release. Keep executable dependencies out of test projects.

Build the Wasm broker, host and device runtime from the same Psibase checkout. A host using binary tables requires the matching `sdk/supervisor.wasm` with `table_reply` and `shared_changed`. Update the supervisor digest in `sdk/live.lock` when staging that broker. The table API represents keys, cursors, values and expected values as `Uint8Array`. An empty byte array and a missing value are different.

Regenerate the trusted module from the PsiDE checkout using Node and esbuild 0.24.2. The generator reads Supervisor sources directly from the platform checkout and compares each compiled input to the selected Git commit. It leaves the account codec and PSSZ implementations as relative imports of the installed SDK. The module belongs directly under `sdk/`.

```sh
node tools/build-device-sync.mjs /path/to/psibase /path/to/ide/sdk/device-sync.mjs
```

For a development SDK with uncommitted Supervisor changes, place `--development` before the two paths. This marks the generated module as a development build. After committing the platform changes, rebuild without the flag and run the Contacts scenario in both engines. Repeated builds with the same inputs and tool version should produce identical bytes.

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

### Chain time, browser Wasm and interruptions

* A scenario with an `advanceSeconds` step pins the ledger clock at boot. Each `{"advanceSeconds":30}` advances the time seen by the next chain query or transaction. Integers from zero through 86,400 are accepted, with one day allowed in total. Client clocks, deadlines, WebRTC and browser timers continue normally. No transaction is manufactured. Use zero to hold time still for an entire scenario.
* A Supervisor frame can use `{"as":"bob","online":false}` and then `{"as":"bob","online":true}`. This interrupts Bob's Supervisor transport while his client state and the test ledger stay available. Assert disconnection before sending divergent messages and check the resulting state after reconnection.
* For an application worker, add `"artifacts":["site/worker.wasm"]` to the frame. The frame initializer receives a private copy in `artifacts.get("site/worker.wasm")`. The test runner reuses matching build outputs or compiles the requested worker from project source. Only distinct top-level site Wasm names are allowed, up to four files and 8 MiB per client. Services and client plugins stay in their own workers. Project frames cannot fetch external modules.

See Chat's `tests/tangle.users.json` and `tests/room-rate.users.json` for examples.

### Synthetic call audio

For tests that need a live audio clock, set `"audio": ["alice", "bob"]` inside `frame`. List each participating actor once. Leave observers out. The frame gets a browser gesture so that Web Audio can start in WebKit and Chromium. This grants no microphone, camera or screen capture permission. The editor asks for a click per audio participant. The CLI clicks the trusted bootstrap control in its disposable test context before the frame imports project code. This automation is disabled for project previews.

A test should connect an oscillator to a media stream destination, replace the app's capture source with that stream, and inspect the received track through a Web Audio analyser. Use a different frequency for each participant. Verify the other frequency, check that mute stops the local track, and end the call from the opposite side. Keep speakers and real capture devices out of automated tests. Teams uses this pattern in `tests/peer.users.json` and `tests/peer.ts`. Its roster and ICE configuration are fixtures. The media, data channel, plugin and peer introductions run in the browser.

Run `node tools/check-audio.mjs /path/to/assembled/SDK` to test gesture validation and cleanup on both engines without an app. The test runner accepts the original `units-v1` profile and extended `network-v1` profiles. Installed extensions must match the manifest digest in the checkout. Each selected library is verified before the compiler sees it.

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

## Test an app with only Home open

Use the Mail project's `tests/attachments.users.json` to exercise this path. Select
it in **Tests** or run the following in the Mail checkout.

```sh
clpsi pside test . --sdk "$PSIDE_SDK" --browser chromium --suite tests/attachments.users.json
clpsi pside test . --sdk "$PSIDE_SDK" --browser webkit --suite tests/attachments.users.json
```

Start with a `home: true` scenario and a device map. Add a `background` section
like this one. The keys are device aliases. Entries in contact and block lists
are account names. A permission on one device does not grant it to another.

```json
{
  "users": ["alice", "bob", "carol"],
  "devices": {"alice": "alice", "bob": "bob", "carol": "carol"},
  "home": true,
  "background": {
    "enabled": ["alice", "bob", "carol"],
    "contacts": {"alice": ["bob"], "bob": ["alice"], "carol": []},
    "receipts": ["bob"],
    "muted": [],
    "blocked": {}
  }
}
```

Prepare an outbox using a device-local fixture or normal calls. A background step
waits for the specified counters. For example, use
`{"as":"bob","background":{"received":1,"notified":1,"pageOpen":false}}`
before opening Bob's page. Check delivery on Alice, then check Carol's counters,
inbound introductions and inbox. Assert absence after a positive delivery barrier.
An initial zero on its own cannot prove isolation. After an explicit read, test
the receipt on Alice. For a binary result, the `$` key in an expectation compares
the entire returned value. Reports shorten long labels, while comparing every byte.

Each device has a separate plugin instance, storage and session. The runner uses
Home's audience rules, Supervisor's session and transport, disposable authenticated
introductions and real browser WebRTC. The host supplies test permission decisions
in place of clicking the Settings UI. It can load a plugin without opening the app.
The ledger and introduction provider do not carry attachment bytes. The test starts
with a sealed queued transfer, so it does not require a production account, live
Vault, internet route or deployed site. The command runs the same browser test
engine as the IDE. Use a matching broker, live host and device runtime when rebuilding
the SDK. The test runtime builder verifies its source files against the platform
commit unless explicitly run in development mode.

## Test live messages and calls through Supervisor

Set `frame.supervisor` to true in a browser scenario. Use both contact maps.
The frame map controls test introductions for the app. The background map is
the contact list for Home's privacy policy. The following fragment gives Bob
background ringing, away status and permission to send read receipts.

```json
{
  "users": ["alice", "bob", "carol"],
  "frame": {
    "entry": "tests/peer.ts",
    "schema": "site/message-schema",
    "supervisor": true,
    "audio": ["alice", "bob"],
    "contacts": {"alice": ["bob"], "bob": ["alice"], "carol": []}
  },
  "background": {
    "enabled": ["bob"],
    "contacts": {"alice": ["bob"], "bob": ["alice"], "carol": []},
    "away": ["bob"],
    "receipts": ["bob"],
    "blocked": {"bob": ["carol"]}
  }
}
```

The frame calls `supervisorPeer(dock.live)` with its private port. The host
binds this port to one app, user and device before app code runs. Register
listeners before `present()`. Use `absent()` to model closing the view. A
background check of `pageOpen` tracks the app subscription or plugin page.
The isolated test frame can remain mounted to drive the next action. The
`rings` count covers invitations held for a detached app. Check `invites` on
resume, `signals` during negotiation and `receipts` after a real read. Check
Carol's inbound introductions and `events` after successful delivery to Bob.
Use `muted` to suppress ringing and `hidden` to withhold presence. These are
lists of actors like `away`. Avoid using delivery acknowledgements as proof
that a person has read a message.

Run the repository scenario in **Tests** or use the same browser engine from
the command line. Replace the project and SDK paths with matching builds.

```sh
clpsi pside test /path/to/project --sdk /path/to/SDK --browser chromium --suite tests/peer.users.json
clpsi pside test /path/to/project --sdk /path/to/SDK --browser webkit --suite tests/peer.users.json
```

The test host supplies disposable authenticated introductions and permission
decisions. The applications use real browser WebRTC. Synthetic tracks test
remote audio decoding without requesting a physical microphone. Test the
Home banner, user decisions and physical device permissions separately.

### Testing a retained page and packed client-plugin calls

Set top-level `"transport": "pssz"` in a scenario to run page calls against the plugin's own exported schema. The trusted driver obtains the authenticated schema through Home and Supervisor. Each client has a private codec, outstanding calls and event stream. A missing schema or invalid packed result fails that call. An app using the standard page client selects the same path with `clientPlugin<Methods, Events>({transport: "pssz"})`. The scenario file itself is test configuration.

For a frame using Supervisor, specify `frame.supervisor` and an explicit `background.enabled` list. These are **fixture** grants for that disposable session. The app still must request retention from the front. The runner can hide the frame, verify Home's counters and change a grant without entrusting those controls to app code.

```json
[
  {"as":"bob","frame":"follow"},
  {"as":"bob","shown":false},
  {"as":"alice","frame":"mention"},
  {"as":"bob","background":{"retained":1,"mentions":1,"mentionNotices":1,"mentionAlerts":1,"activeNotices":1,"noticeCount":1}},
  {"as":"bob","backgroundAllowed":false},
  {"as":"bob","background":{"retained":0,"activeNotices":0,"noticeCount":0}}
]
```

Each actor has a private simulated notification sink. Home groups mentions by app and opaque conversation ID. `mentions` counts accepted mentions, `mentionNotices` counts new notice identities and `mentionAlerts` counts non-silent presentations. These totals survive a read. `activeNotices` counts the notices still open and `noticeCount` sums the unread counts they show. Wait for the first presentation before sending a second burst to verify a quiet update to the same notice.

The frame receives `dock.visible()` and `dock.onVisibility(callback)`. The app supplies the named frame actions. Use an acknowledged delivery before a negative counter assertion. Hidden frames stay alive in the test for observation. The counters use the device's contact, mute and block settings. Home's separate browser tests cover the real prompt, durable grants, frame creation, teardown and revocation. Neither test requires OS notification permissions or injects account keys into another actor's page.

## Binary page data

Set `"transport": "pssz"` and `"bytes": "binary"` together in a user scenario to match a page using `clientPlugin({transport:"pssz", bytes:"binary"})`. Events and results then expose byte fields as Uint8Array, including on calls without arguments. Use a typed browser step to compare byte contents. Publish additional binary schemas under `site/*.pssz` in network projects.
