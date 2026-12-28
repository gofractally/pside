# One Seat

One place is available at a linocut workshop. Alice and Bob are simulated guests in a single browser tab. This example requires no service, wallet or network. It cannot reserve a real seat.

## Try the rules

Open the project in PsiDE and choose Build. Reserve as Alice. Try reserving and canceling as Bob while Alice holds the seat. Neither attempt should change the holder. Cancel as Alice, then reserve as Bob. Reload to start again.

The page in `src/main.tsx` uses the pure function in `src/rules.mjs`. The tests run the same function directly. All four controls stay available so you can exercise invalid transitions too. State lives only in this page. A shared booking app would enforce its rules in a service and authenticate each guest.

## Make it your own

Change the event, seat policy and illustrations. Review `[pages.policy]` and the target account in `app.toml` before deployment. Every file in the project is public.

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
