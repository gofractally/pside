# Testing atomic publication

Choose **Release** and **Deploy**. By default PsiDE activates the site and any supported services on the selected account. Anyone who can access the account can see the public release, including its source. Existing listings keep their previous version.

Select **List this release in the App Store** to preview the listing and include its update in the same transaction. Review the publisher, network and target before signing. The option resets on reopen or a change of account. A rejected listing never retries as a direct deployment.

From the CLI, `pside deploy DIR --node URL --account NAME` validates a direct deployment. Add `--list` to include the App Store and `--apply` to submit. The same options apply to `clpsi pside deploy` with its required SDK path. A direct deployment needs no store profile. App Store submissions require valid listing metadata. A project recipe may still require its own metadata files for the build.

## Staging and activation

Stage a build in Files first. The user signs one transaction to activate that build, optionally with its public listing. Uploading the files takes place before activation. A failed activation leaves the upload available to retry.

## In Home

The PsiDE plugin checks the folder CID against its local build, validates the staged profile when listing, checks each module and reads its schema. The authorization hashes cover the stored code stream. The coordinator in [client-plugin/src/lib.rs](../client-plugin/src/lib.rs) runs the same participants twice.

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

### Rust service units

For a `units-v1` project, use the matching native editor kit with an existing primary account. Check the service targets and stored code hashes before adding `--apply`. Add `--list` only to update the listing.

```sh
clpsi pside deploy ./release --sdk /path/to/ide --node https://your.network --account myapp
```

PsiDE checks each declared service and optional query against the embedded schema and its matching file in `schema/`. It stages `server/myapp.wasm` and, where present, `server/myapp+1.wasm` with `psibase files upload --objective`. The resulting folder retains the same bytes and paths as the verified build. Activation provisions the delegated query account when required, registers the declared HTTP route, authorizes the exact stored code and registers both schemas. Missing contracts, unexpected targets and conflicting schemas stop deployment before upload.

Home’s browser publisher currently accepts role-based `server/service.wasm` and `server/query.wasm` mappings. It stops before staging a Rust unit service and directs you to the native path. For local development you can also use **Run in Home** on Mac. System packages using `network-v1` still require full node package administration.

## Reproduce the checks

Use the matching initialized Psibase checkout and its pinned apps. The standalone release SDK predates these client interfaces. The helper uses the checked-out APIs and copies only the missing AI interface and sandbox test packages from a fixed Psibase commit into a temporary workspace. If that commit is missing, the helper prints the fetch command. Nothing is deployed.

Install Rust targets `wasm32-unknown-unknown` and `wasm32-wasip1`, Python 3, Node 22 with TypeScript stripping, esbuild and playwright-core with Chromium and WebKit. Make the Node dependencies resolvable from tools or set NODE_PATH. From this checkout run

```sh
bash tools/test-publication.sh /path/to/psibase "$(mktemp -d)"
PSIDE_SDK=/path/to/PsiDE/ide node --test tools/deploy.test.mjs
PSIDE_SDK=/path/to/compiled/editor node tools/optional-listing.mts
```

The first command builds the four client plugins and the real Wasm broker. It tests the live sandbox, compiles the debugger variant and runs shared Node and browser cases. The browsers also invoke Supervisor’s transaction packing and signing checks. An in-memory host supplies the session, conditional storage, Files answers, user choices and submission receipts. These tests use no wallet. The second command exercises the native action builder, stored code hashes and error handling with a simulated CLI.

In a configured Psibase build with matching service packages, run the signed rollback tests separately.

```sh
cd /path/to/psibase/packages/user
cargo psibase test --psitest psitest-rs -p appstore a_failed_listing_rolls_back
```

These tests sign transactions on an isolated chain with test keys and real service Wasm. They check the previously active release after a stale CID and after a failing last action, then publish the corrected build.

The last command checks the actual deployment dialog and local host in Chromium and WebKit against a disposable command fixture. It covers both listing choices, rejects ambiguous requests and records the resulting action sequence. It does not submit a transaction.
