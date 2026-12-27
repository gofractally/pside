# Testing atomic publication

Stage a build in Files first. The user signs one transaction to activate that build, optionally with its public listing. Uploading the files takes place before activation. A failed activation leaves the upload available to retry.

## In Home

The PsiDE plugin checks the folder CID against its local build, validates the staged profile, checks each module and reads its schema. The authorization hashes cover the stored code stream. The coordinator in [client-plugin/src/lib.rs](../client-plugin/src/lib.rs) runs the same participants twice.

1. With no transaction handle, each plugin checks for consent or presents its own decision page. The broker holds the original request while that page is visible. A refusal at this step opens no transaction. An earlier approval can still match the same request until it expires.
2. After all approvals, PsiDE opens one shared transaction. Each participant compares the request with its own approved data and consumes the one-time approval using a conditional erase before appending any actions. Decisions are scoped to the chain, publishing user and calling app and expire after five minutes. A plugin may consume a decision even if a later participant fails.
3. PsiDE drops the handle on an append error. Otherwise it submits once. An error from submission goes back to the caller. There is no second transaction to publish a partial release.

| Participant | Authority | Actions in order |
| --- | --- | --- |
| Accounts | Existing front for setcode | One `authCode` per module, then `setEntry` for the site |
| Files | Own service | `setPathIf` checks the staged CID, `deploy` activates the site and any code, `followEntry` retains the release |
| App Store | Own service, only when listed | `list` reads the active `/site` and fails the transaction on an invalid listing |

The broker checks the caller, transaction handle, action ownership and permissions. PsiDE chooses the participants and order. The broker cannot establish that another coordinator includes the same steps. The App Store contract reads the site at execution time. PsiDE binds it to the reviewed folder by including the Files actions immediately before listing. The chain enforces authorization and atomic execution.

## Native provisioning

The existing Home signing policy restricts delegation and package registration to their own pages. For a query service, provision the +1 account and HTTP route through the native path first. Home carries schema files with the site. Use the native path to register or update the schemas in Packages.

The native deployment tool stages the files, rechecks the build, and sends a single owner-authorized `psibase push` with the activation and optional listing. It can include account provisioning, route registration and schema updates. This is a different signing path from Home. Neither path uses the retired App Store install or release methods.

## Reproduce the checks

Use the matching initialized Psibase checkout and its pinned apps. The standalone release SDK predates these client interfaces. The helper uses the checked-out APIs and copies only the missing AI interface and sandbox test packages from a fixed Psibase commit into a temporary workspace. If that commit is missing, the helper prints the fetch command. Nothing is deployed.

Install Rust targets `wasm32-unknown-unknown` and `wasm32-wasip1`, Python 3, Node 22 with TypeScript stripping, esbuild and playwright-core with Chromium and WebKit. Make the Node dependencies resolvable from tools or set NODE_PATH. From this checkout run

```sh
bash tools/test-publication.sh /path/to/psibase "$(mktemp -d)"
PSIDE_SDK=/path/to/PsiDE/ide node --test tools/deploy.test.mjs
```

The first command builds the four client plugins and the real Wasm broker. It tests the live sandbox, compiles the debugger variant and runs shared Node and browser cases. The browsers also invoke Supervisor’s transaction packing and signing checks. An in-memory host supplies the session, conditional storage, Files answers, user choices and submission receipts. These tests use no wallet. The second command exercises the native action builder, stored code hashes and error handling with a simulated CLI.

In a configured Psibase build with matching service packages, run the signed rollback tests separately.

```sh
cd /path/to/psibase/packages/user
cargo psibase test --psitest psitest-rs -p appstore a_failed_listing_rolls_back
```

These tests sign transactions on an isolated chain with test keys and real service Wasm. They check the previously active release after a stale CID and after a failing last action, then publish the corrected build.
