# PsiDE

Build and test Psibase apps in Home. This repository contains the [editor](ui), [client plugin](client-plugin), [terminal view](cli-view), [project templates](templates) and [test chain](test-chain). The compiler tools and dependency archives come from the SDK identified by `pside.lock`. The publication changes on this branch require updated client APIs. See [Testing atomic publication](docs/publication.md) for the matching platform workspace and the limits of the released SDK.

Use **Explore** to [review and fork source directly from Files](docs/source-links.md), including projects without an App Store listing.

## Run this checkout’s tests

In a version of PsiDE with the **Tests** view, choose **Open from GitHub** and enter **gofractally/pside**. On Mac, choose **Clone with Git**. From the editor, open **Tests**, select this checkout under **Workspace** and choose **Run all**. Choose **Discover** to run an individual suite or case. PsiDE reads [the test manifest](tests/pside.json) and the tests from this checkout. No example bundle or deployment is required.

These tests cover editor behavior, API annotations, Git operations and multi-user isolation. They require no model provider.

### Multi-user tests

[Run several clients on one disposable chain](docs/multi-user-tests.md) in the Tests panel or with `clpsi pside test`. Each user runs in a separate sandboxed browser frame with a private Supervisor and client plugins. [Test peer introductions and WebRTC](docs/multi-user-tests.md#browser-frames-and-peer-introductions) with disposable identities and your project’s published message schema. Test both a change the user should see and a private event the user must never receive. [Test multiple devices on one account](docs/multi-user-tests.md#multiple-devices-and-home-sync) to verify that Supervisor synchronizes shared rows while the app is closed.

### Tutorial suites

[Headcount](ui/examples/headcount/tests), [Fresh Gate](ui/examples/gate/tests) and [One Seat](ui/examples/oneseat/tests) each include their own test manifest. In a PsiDE editor with nested project support, open **Tests** and select the tutorial under **Workspace**. Each tutorial also runs as a separate folder via **Open folder** from a local checkout. Fresh Gate compiles its Rust module locally.

## Network packages

For a project using the `network-v1` profile, **Build** checks the installed SDK against the repository's lock and compiles the declared service, query service, plugins, site and companion services. **Release ZIP** exports these files and the source snapshot. **Verify release** rebuilds the snapshot. To upgrade a package on the private development chain, open the same checkout in PsiDE for Mac. A hosted editor cannot authorize changes to independent system accounts.

To try the workflow, open [gofractally/tokens](https://github.com/gofractally/tokens). Select **Tests**, check for **Working files** and select **Run all**. A browser worker compiles the Rust ledger tests directly from the library sources. The scratch module is discarded after testing. **Discover** lists test names without invoking the Rust compiler. A full release build can take several minutes. Save the Rust SDK through **Offline** before disconnecting.

The [network SDK profile](ui/network) keeps its pinned driver revisions separate from the editor’s own build recipe. Its compiler and library blobs come from the existing SDK. To check the units, network and system SDK input lists and the offline manifest, run `node tools/network-sdk.mjs PATH_TO_PSIDE_KIT`. Add `--update` after changing the profile to refresh the offline hashes. Updating the profile requires reviewing the corresponding SDK and project locks together.

## Audit the project

Open **Audit** beside **Tests** and select a finding to jump to its source. The same checks run locally with `pside audit .` or `clpsi pside audit . --sdk /path/to/ide`. Use `--json` for automation. See [rules, coverage and exit status](docs/side-auditor.md). The coding assistant checks proposed changes before presenting them and receives the rule, location and corrective guidance.

## Measure data efficiency

Run a project in the local Home preview. Open **Data efficiency** to inspect the session and download JSON. The Test chain panel also reports the service operations in a scripted replay. Its bundled Tickets scenario uses a fixed reference build. Use the project preview to measure changes to your own compiled code.

Compare the same user actions on the same starting state. Check the first load separately from a warm subscription. A refused transaction may still perform reads. Transaction bytes include action arguments. Proofs, schema responses, PQL bodies, UI and history events, plugin deliveries and live answers are shown separately. Adding these stages together double-counts data. Row writes count the value bytes sent to the database before compression. Equal offsets are a clue to large rewrites, and identical answers can accompany legitimate pending and confirmed updates. The optional gzip number compares compiled service modules only. Disk usage depends on the node's storage engine.

### Catch Wasm size regressions

Choose **Debug** or **Release** next to Build. **Editor settings → Save project defaults** writes `build-profiles.json`. F5 uses Debug and stops on source lines. Release checks the project's size limits. See [Build profiles and source debugging](docs/release-profiles.md) for CLI commands, compiler defaults, cache behavior and SDK checks.


Choose **Build** or run `clpsi pside build . --sdk /path/to/ide --out ../release`. The build log reports the raw bytes of each emitted `.wasm` file and their total, even on a cache hit. It excludes source snapshots, embedded JavaScript payloads and compressed assets. Use the same source and build profile when comparing two SDKs.

To guard a release, commit a `wasm-size.json` beside `pside.json`. Set limits in bytes using the paths from a reviewed build. For example, limit the client plugin to 3,300,000 bytes and all modules together to 5,000,000 bytes.

```json
{
  "total": 5000000,
  "artifacts": { "client/client-plugin.wasm": 3300000 }
}
```

Use either limit or both. Each listed file must exist. The total includes new and unlisted modules. The build fails before export if a limit is exceeded, a named module is missing or the budget is invalid. PsiDE never raises these limits automatically. Raise one in code review when a deliberate increase is justified.

## Using PsiDE

- [Start a project, test it and publish to the App Store](https://github.com/gofractally/psibase/blob/8874727ab8c0ba5925a73fbfea8ea48741cbd26e/packages/user/PsiDE/ide/README.md)
- [Keep a local repository in Git](https://github.com/gofractally/git)
- [Connect a GitHub account](https://github.com/gofractally/github)
- [Work with branches and history](https://github.com/gofractally/psibase/blob/8874727ab8c0ba5925a73fbfea8ea48741cbd26e/packages/user/PsiDE/ide/GITHUB.md)
- [Use the project agent](https://github.com/gofractally/psibase/blob/8874727ab8c0ba5925a73fbfea8ea48741cbd26e/packages/user/PsiDE/ide/AI-assistant.md)
- [Test against a sandbox chain](https://github.com/gofractally/psibase/blob/8874727ab8c0ba5925a73fbfea8ea48741cbd26e/packages/user/PsiDE/test-chain/README.md)

## Build and verify PsiDE

In Home, open PsiDE and choose **Open from GitHub**. Allow read access to **gofractally/pside**, select **main**, then choose **Open as new project** and **Build**. The App Store Developer tab shows the published snapshot. Check its tree against your checkout before comparing releases. Choose **Verify** in PsiDE to rebuild the published bundle from its included sources.

For a terminal build, set `SDK` to the [matching PsiSDK directory](https://github.com/gofractally/psibase/blob/8874727ab8c0ba5925a73fbfea8ea48741cbd26e/packages/user/PsiDE/ide/SOURCE.md) outside the checkout. Run these commands from a new directory with Node.js 22.13 or later available.

```sh
git clone https://github.com/gofractally/pside.git
git -C pside rev-parse 'HEAD^{tree}'
"$SDK/bin/clpsi" pside build pside --clean --sdk "$SDK" --out pside-release
"$SDK/bin/clpsi" pside verify pside-release --sdk "$SDK" --report json
```

The build includes the source files, release metadata and generated artifacts. The verification report covers the local bundle. Compare its bundle digest with the digest of the downloaded App Store version to check the deployment. A change to documentation also changes the bundle digest.

## Compile in parallel

Open **Editor settings → Build threads** to choose Auto or a limit from one to four. The choice stays on this device and applies to builds, AI checks and verification. Auto considers the CPU and memory information your browser shares. Use one thread on a device that runs low on memory. Verification always starts from source.

Try [App Store](https://github.com/gofractally/appstore) to follow a live query from its Rust client plugin into the React catalog. The sandbox uses disposable sample data for installing, reviewing and removing apps.

## TypeScript and IntelliSense

Open a TypeScript file. **Ctrl+Space** offers completions. Point at a symbol or use **Ctrl+I** for its type and documentation. **F12** follows a definition, **Shift+F12** finds references and **F2** previews a rename. Review the edits before applying them. The shortcuts work with standard editing and Vim. The language service runs in a worker on this device.

Build and Verify enforce `"typescript": "strict"` in this project's `pside.json`. The editor, compiler worker, Git and AI adapters, and release explorer have TypeScript sources. Shared runtime libraries use ES modules. Templates and examples are projects in their own right. Open them separately to check them against their own schemas. Editor builds use the pinned compiler without running scripts from the checkout.

### Typed inter-app calls

Keep the exact client contract under `deps/<account>/client-api.json`. Use `import type` for the generated client methods. The SDK checks a project's own pinned client contract against the compiled plugin. For example, PsiDE checks that Git's signing payload and response still match the adapter it calls.

```ts
import type { Methods } from "@psibase/github";
type Authorization = Methods["authorize"]["args"];
const request: Authorization = { repo: "gofractally/pside", write: false };
```

For service calls, pin the service through **Dependencies**. Use the generated `Service` interface inside an authorized adapter. The Tokens service requires a token ID, structured addresses, an integer quantity in base units, a memo, data, flags and terms. Let the caller provide the authorized arguments and policy for the transfer.

```ts
import type { Service } from "@psibase/tokens";
type Transfer = Parameters<Service["transfer"]>[0];

export function transfer(tokens: Pick<Service, "transfer">, args: Transfer) {
  return tokens.transfer(args);
}
```

The type import generates no runtime code or permissions. A client plugin still requests the operation through the normal authorization flow. Validate untrusted input at runtime and test rejected permissions as well as success.

### Agent tools

Use `typecheck` for project diagnostics and `intellisense` for symbol queries. Positions accept one-based line and column or a zero-based UTF-16 offset. Rename returns proposed edits for review. On the command line, point `SDK` at a prepared installation and run these commands from this project.

```sh
"$SDK/bin/clpsi" pside agent --sdk "$SDK" --project . --tool typecheck
"$SDK/bin/clpsi" pside agent --sdk "$SDK" --project . --tool intellisense \
  --query '{"kind":"diagnostics","path":"ui/desk.mts"}'
```
