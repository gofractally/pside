# Develop and test a Psibase app

Choose a Rust, C++ or React starter, open a project folder or explore Tickets. Application View groups services, clients, tests, listing assets and generated files. Edit with standard or Vim key bindings and keep local Git history in your browser. Start a branch from any revision, compare files, merge changes or rebase a local branch. Fetch or push a branch and its reachable history on GitHub. Use Vault to remember a repository token on this device.

## Build without a connection

Open PsiDE in the installed Home app while connected. Wait for **Offline ready**, then select it to save C++, Rust or the full SDK for Tickets. When offline, launch Home and choose **Open PsiDE** to edit, commit and build locally. Reconnect for GitHub and App Store access. Keep a backup outside the browser.

## Test an app inside Home

Run Tickets on a private browser chain. Buy a ticket, approve its transfer, switch accounts, scan a signed entry code and see the result. Edit the UI script to test the Home frame or use a service scenario to compare browser and clpsi results.

## Debug Rust and C++

Set source breakpoints, step through calls and inspect variables in any mapped stack frame. Replay test-chain transactions in either direction. Reuse the same debugging tools from a scripted clpsi run or ask the agent to investigate a failing case.

## Review AI edits

Describe a project or change in the editor. A project agent can search the source, inspect APIs, run tests and review diffs. Ask it to save its changes as local commits on a draft branch. Open the reviewed copy to keep those commits. Start from an empty project or inspect source from apps listed on your network. Use a local model or approve a shared model connection in the AI app. You choose the purpose, call allowance and duration. Practice mode works offline. The assistant has no deployment tools.

## Check a release

Choose Verify to inspect a release ZIP, a local build or a readable App Store folder. PsiDE uses its own tools to rebuild supported outputs from the source snapshot and compare their bytes. You can see which files differed or could not be reproduced. Tickets lets you compare Rust and C++ ledgers in one project. Both versions build three services, the client plugin, the terminal view and all ten schema files. Edit a service and build again to try it inside Home. New dependencies require an updated SDK.

## Review before publishing

A release includes the project source. Check it for private information before sharing. Choose Deploy to pick an account or create one in Home. Review the page entry and code in Accounts, the staged folder in Files and the listing in App Store. PsiDE publishes them together in one transaction. A failed listing leaves the previous release active. Review each update again.

## Reproduce this release

Open [gofractally/pside](https://github.com/gofractally/pside) in PsiDE with **Open from GitHub**. Compare the revision with the snapshot in the Developer tab. Choose **Open as new project**, then **Build**. To check the published files, choose **Verify** and select the App Store release for @pside.

## Try an integrated example

Open [App Store](https://github.com/gofractally/appstore) from GitHub to build its service, query service, client plugin and React catalog. Explore the live queries and try the local preview. Use **Editor settings → Build threads** to limit simultaneous compiler jobs on your device.
