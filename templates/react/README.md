# __ACCOUNT__

Choose **Build**, then **Test UI** above the PsiDE preview. The test starts from a fresh page and uses `test/ui.json`. Each row clicks an optional button ID and checks the text of an element. No installation is needed. The command-line checks below are optional.

Open this folder in PsiDE and choose Build. Try the checklist, then change the steps in `src/main.tsx` and rebuild. The starter uses React and CSS from the prepared web SDK. It requires no application service.

## Design for Home

Home shows the network, app icon, app name and signed-in Psibase account around the app frame. Start with the current task and its controls. Use a descriptive page heading and keep the document title and App Store artwork. Keep identities that clarify a decision, such as the recipient in a payment review.

## Make it your own

1. Edit `src/main.tsx`, `src/style.css` and the page title in `index.html`.
2. Set the target account in `app.toml`. Change policy directives under `[pages.policy]` only where the defaults need to differ.
3. Replace the example profile, listing, icon and terms in the project. Include screenshots of your actual app before submitting it.
4. Exercise the project in the PsiDE preview. Verify the final release from its source snapshot.

PsiDE reads `app.toml` to find the entry point. Everything in the project is public in a deployed build. Keep credentials outside this project.

## Store artwork and listing

Everything in the project travels with the public app. Edit the bundled artwork directly as SVG.

| File in the project | Before submitting |
| --- | --- |
| `profile.json` | Choose a one-line name of 1–40 bytes and a summary of at most 100 bytes. Choose the closest store category. Only add `links.source` when you have a real HTTPS repository URL. |
| `appstore/listing.md` | Describe what people can do. Use simple Markdown, without raw HTML or embedded images. |
| `terms-of-service.md` | Cover the actual limits of the app, data retention and permissions. Each Markdown file is limited to 32 KiB. |
| `appstore/img/icon.svg` | Fill the 120 × 120 square. Keep the symbol inside the central 72 × 72 area. The store masks corners. Limit the file to 3,072 bytes. |
| `appstore/img/banner.svg` | Use a 1200 × 500 canvas and leave room at left for the store title. Limit the file to 6,144 bytes. |
| `appstore/img/screenshot-1.jpg` | Replace this capture after changing the interface. Keep one to six genuine screenshots numbered from 1 without gaps. Use JPG, PNG or WebP, at most 262,144 bytes each. |

For all screenshots use one resolution, either 750 × 1334 for mobile or 1280 × 800 for desktop. Keep SVGs drawing-only, with no script, text, external references or embedded images. Credit any third-party artwork in `appstore/CREDITS.md` with its source, license and attribution.

This project publishes a website. Browser Wasm stays under `site/`. It does not install a chain service. Check that the staged `psibase.json` identifies the intended account, that the policy matches the website and that the release contains no service mappings.

## Repeat a release build

In PsiDE, choose **Build** and verify the release ZIP. For a terminal build, run the following from the project root with the matching PsiSDK and a new output directory.

```sh
psidk build . --out ../release-build --profile release --clean
psidk verify ../release-build --report json
```

`pside.lock` identifies the compiler profile by digest. Keep it with the project. If a lock differs, install the matching SDK or review an intentional migration before changing it. Inspect all files under `source/` before sharing a release. The source snapshot is public and must contain everything needed for a clean rebuild. Git history is optional.

## Publish from Home

Review the target account, listing, permissions, source and storage costs before approving a release. Use the deployment flow supported by that chain. Verify the resulting app folder and check it inside Home with the intended accounts. Building, verifying and opening a preview have no effect on the deployed app.
