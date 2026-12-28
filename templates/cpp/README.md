# __ACCOUNT__

Choose **Build** to run the seating planner in PsiDE. With 37 guests at tables for eight, you need five tables and have three seats left. Switch to tables for six to see seven tables and five spare seats. Choose **Test UI** to run the steps in `tests/ui.json` on a fresh page.

## Make it your own

- Edit the C++ calculation in `services/__MODULE__.cpp`. This starter is a freestanding browser Wasm module. It runs locally without a deployed service. Use C++20 without system headers or a standard library.
- Edit `ui/__APP__.tsx` for the React page. It calls `wasm.tables(guests, seats)` through the built-in `pside:wasm` import. A change to the export name must be reflected here.
- Update `ui/style.css` and `ui/index.html` for styling and the page title. Review any policy changes in `[pages.policy]` in `app.toml`. This module needs `'wasm-unsafe-eval'`.
- Set the React entry in `[pages]` in `app.toml`. The `pside:wasm` import requests the local browser module. Keep its source under `services/`.
- Check the target account in `app.toml`. Replace the sample artwork, listing and terms before publishing.

## Design for Home

Home shows the network, app icon, app name and signed-in Psibase account around the app frame. Start with the current task and its controls. Use a descriptive page heading and keep the document title and App Store artwork. Keep identities that clarify a decision, such as the recipient in a payment review.

## Store artwork and listing

| File | Before submitting |
| --- | --- |
| `appstore/profile.json` | Choose a name of 1–40 bytes, a summary of at most 100 bytes and a category. Only add `links.source` for a real HTTPS repository URL. |
| `appstore/listing.md` | Describe what people can do in simple Markdown, without raw HTML or embedded images. |
| `appstore/terms.md` | Explain data retention, permissions and limits. Keep each Markdown file under 32 KiB. |
| `appstore/icon.svg` | Fill the 120 × 120 canvas. Keep the symbol inside the central 72 × 72 area. The store masks corners. Limit the file to 3,072 bytes. |
| `appstore/banner.svg` | Use a 1200 × 500 canvas with room at left for the title. Limit the file to 6,144 bytes. |
| `appstore/screenshots/screenshot-1.jpg` | Replace this capture after changing the interface. Provide one to six screenshots numbered from 1 without gaps. Use JPG, PNG or WebP, at most 262,144 bytes each. |

Use one resolution for all screenshots, either 750 × 1334 for mobile or 1280 × 800 for desktop. Keep SVGs drawing-only, with no script, text, external references or embedded images. Credit third-party artwork.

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
