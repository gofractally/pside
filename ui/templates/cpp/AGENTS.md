# Working on this PsiDE app

Treat `app.toml` as the only application description. The SDK generates `psibase.json` and site policy in the release. Keep the SDK lock with the project. Build offline with prepared inputs and no project commands.

Choose **Build**, then **Test UI** above the PsiDE preview. The test starts from a fresh page and uses `tests/ui.json`. Each row clicks an optional button ID and checks the text of an element. No installation is needed. The command-line checks below are optional.

Keep the app independently buildable. Read `README.md`, `app.toml` and `pside.lock` first. The app account is `__ACCOUNT__`. Treat a change of account, network or publishing authority as a separate decision.

## Make and test changes

- Design for the Home iframe. Home shows the network, app icon, app name and signed-in Psibase account. Start with the task and its controls. Do not repeat these identities in a header, sidebar or badge. Keep recipients, linked external accounts and approval details visible where they matter.
- Keep generated output outside this source tree. Use the same pinned SDK in the browser and CLI. Review dependency or compiler changes and commit the updated lock separately.
- Keep builds independent of the clock, random values, local paths, external downloads and file iteration order. Use explicit ordering and fixed fixtures.
- Build with PsiDE or `psidk` and exercise the primary interaction, its boundary cases and reset behavior. Describe any checks you could not run.
- Use native labeled controls, visible keyboard focus, logical heading order, descriptive button names and live announcements for changing results. Test keyboard operation, text zoom and a narrow phone viewport. Pair color with text or shape.
- Keep external requests and permissions to the minimum. Never put credentials in the project. Source ZIPs, Git history and release files can all be shared.
- If the app gains a plugin, prepare PQL selections from its matching LiveQuery schema. Cancel subscriptions on session changes. Route writes through typed plugin intents and use the owning app's approval flow. Never grant the preview a signing key.

## Prepare a release

This project publishes a website. Browser Wasm stays under `site/`. It does not install a chain service. Check that the staged `psibase.json` identifies the intended account, that the policy matches the website and that the release contains no service mappings. Check the SDK lock before changing layout. Run `psidk build . --out ../release-build --profile release` and `psidk verify ../release-build`, or use PsiDE to build and verify the release ZIP.

Check the listing, public assets, terms and account against what the build actually does. Capture real screenshots after UI changes. Use an actual repository link only when available. Review every file in the public source snapshot for private data. Verify the full release from that snapshot. Where the developer uses Git, keep the source and SDK lock together in history. Do not edit generated output or embed a commit's own ID in its source tree. Ask the owner to review the target, release contents and requested permissions before replacing a live app.
