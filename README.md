# PsiDE

Build and test Psibase apps in Home. This repository contains the [editor](ui), [client plugin](client-plugin), [terminal view](cli-view), [project templates](templates) and [test chain](test-chain). PsiDE can build its own release using the SDK identified by `pside.lock`. The compiler tools and dependency archives come from that SDK.

## Run this checkout’s tests

In a version of PsiDE with the **Tests** view, choose **Open from GitHub** and enter **gofractally/pside**. On Mac, choose **Clone with Git**. From the editor, open **Tests**, select this checkout under **Workspace** and choose **Run all**. Choose **Discover** to run an individual suite or case. PsiDE reads [the test manifest](tests/suite.json) and the tests from this checkout. No example bundle or deployment is required.

This runs checks for editor behavior, including change boundaries, API annotations, merge and rebase behavior. It requires no model provider.

### Rust service suites

Open [gofractally/psi](https://github.com/gofractally/psi) with the units SDK installed. Choose **Tests → Discover** to see the Rust crates alongside the UI suites. **Run all** builds fresh service and query Wasm from that checkout and runs the bond scenarios against the SDK’s Tokens service. Selecting a single Rust case starts it on its own disposable ledger. See [the fixture guide](https://github.com/gofractally/psisdk/tree/main/tools/simulator/test-host) for the supported package and identity setup.

### Tutorial suites

[Headcount](ui/examples/headcount/tests), [Fresh Gate](ui/examples/gate/tests) and [One Seat](ui/examples/oneseat/tests) each include their own test manifest. In a PsiDE editor with nested project support, open **Tests** and select the tutorial under **Workspace**. Each tutorial also runs as a separate folder via **Open folder** from a local checkout. Fresh Gate compiles its Rust module locally.

## Building an app with multiple services

Open the folder containing `app.toml`. Choose **Build** to check the project lock, compile its services and client modules, and generate the deployment folder. The installed SDK supplies the compiler inputs and the unit drivers. The source tree cannot substitute a different compiler. If the project needs another SDK, use the version identified in `pside.lock`.

Choose **Tests** and then **Run all** to run `tests/suite.json` from the working files. From the same folder, `psidk test .` runs the same project. A test can declare artifacts that it needs from the current build. Rebuild after editing the source if the requested artifact is out of date.

The browser test chain uses the service fixture supplied by the matching SDK. Account selection is simulated. Validate live account authentication, installation and consensus behavior separately on a matching node.

## Measure data efficiency

Run a project in the local Home preview. Open **Data efficiency** to inspect the session and download JSON. The Test chain panel also reports the service operations in a scripted replay. Its bundled Tickets scenario uses a fixed reference build. Use the project preview to measure changes to your own compiled code.

Compare the same user actions on the same starting state. Check the first load separately from a warm subscription. A refused transaction may still perform reads. Transaction bytes include action arguments. Proofs, schema responses, PQL bodies, UI and history events, plugin deliveries and live answers are shown separately. Adding these stages together double-counts data. Row writes count the value bytes sent to the database before compression. Equal offsets are a clue to large rewrites, and identical answers can accompany legitimate pending and confirmed updates. The optional gzip number compares compiled service modules only. Disk usage depends on the node's storage engine.

## Using PsiDE

- [Start a project, test it and publish to the App Store](https://github.com/gofractally/psibase/blob/8874727ab8c0ba5925a73fbfea8ea48741cbd26e/packages/user/PsiDE/ide/README.md)
- [Keep a local repository in Git](https://github.com/gofractally/git)
- [Connect a GitHub account](https://github.com/gofractally/github)
- [Work with branches and history](https://github.com/gofractally/psibase/blob/8874727ab8c0ba5925a73fbfea8ea48741cbd26e/packages/user/PsiDE/ide/GITHUB.md)
- [Use the project agent](https://github.com/gofractally/psibase/blob/8874727ab8c0ba5925a73fbfea8ea48741cbd26e/packages/user/PsiDE/ide/AI-assistant.md)
- [Test against a sandbox chain](https://github.com/gofractally/psibase/blob/8874727ab8c0ba5925a73fbfea8ea48741cbd26e/packages/user/PsiDE/test-chain/README.md)

## Build and verify PsiDE

In Home, open PsiDE and choose **Open from GitHub**. Allow read access to **gofractally/pside**, select **main**, then choose **Open as new project** and **Build**. The App Store Developer tab shows the published snapshot. Check its tree against your checkout before comparing releases. Choose **Verify** in PsiDE to rebuild the published bundle from its included sources.

Run these commands from the checkout with the matching [PsiSDK](https://github.com/gofractally/psisdk) on your PATH. [app.toml](app.toml) names the build targets. Use the kit pinned by [pside.lock](pside.lock) and a fresh output directory outside your checkout.

```sh
psidk deps check .
psidk test .
psidk build . --release --out ../pside-release
psidk verify ../pside-release --report json
```

## Publishing through Home

The editor checks the reviewed file digests and reads the role mapping from `psibase.json`. The primary service precedes +1 for queries, +2 through +254 for indexers and +255 for validation. Use SDK filenames with the account as the project stem. A query belongs to the publishing account and serves its site.

Site publication requires the paired [Files](https://github.com/gofractally/ipfs) and [App Store](https://github.com/gofractally/appstore) release actions. Browser installation of on-chain code additionally requires Supervisor support for the exact owner-approved `installBundle` action sequence. The base psibase pin `becb3265e6` lacks that broker operation. A successful project build does not guarantee that a target network or host supports that workflow.

The build includes the source files, release metadata and generated artifacts. The verification report covers the local bundle. Compare its bundle digest with the digest of the downloaded App Store version to check the deployment. A change to documentation also changes the bundle digest.

## Compile in parallel

Open **Editor settings → Build threads** to choose Auto or a limit from one to four. The choice stays on this device and applies to builds, AI checks and verification. Auto considers the CPU and memory information your browser shares. Use one thread on a device that runs low on memory. Verification always starts from source.

Try [App Store](https://github.com/gofractally/appstore) to follow a live query from its Rust client plugin into the React catalog. The sandbox uses disposable sample data for installing, reviewing and removing apps.

## TypeScript and IntelliSense

Open a TypeScript file. **Ctrl+Space** offers completions. Point at a symbol or use **Ctrl+I** for its type and documentation. **F12** follows a definition, **Shift+F12** finds references and **F2** previews a rename. Review the edits before applying them. The shortcuts work with standard editing and Vim. The language service runs in a worker on this device.

The project selects its TypeScript entry point in `app.toml`. The editor, compiler worker, Git and AI adapters, and release explorer have TypeScript sources. Shared runtime libraries use ES modules. Templates and examples are projects in their own right. Open them separately to check them against their own schemas. Editor builds use the pinned compiler without running scripts from the checkout.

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

Use `typecheck` for project diagnostics and `intellisense` for symbol queries. Positions accept one-based line and column or a zero-based UTF-16 offset. Rename returns proposed edits for review. Run these commands from the project with the pinned SDK on your PATH.

```sh
psidk agent --project . --tool typecheck
psidk agent --project . --tool intellisense \
  --query '{"kind":"diagnostics","path":"ui/desk.mts"}'
```
