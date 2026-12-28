# Working on Fresh Gate

Treat `app.toml` as the only application description. The SDK generates `psibase.json` and site policy in the release. Keep the SDK lock with the project. Build offline with prepared inputs and no project commands.

Read `app.toml` and the selected SDK lock. Use strict TypeScript for the UI. Design for Home's iframe and begin with the user's task. Home already shows the app, account and network. Preserve keyboard accessibility and test the primary interaction at phone and desktop widths.

This project publishes a website. Browser Wasm stays under `site/`. It does not install a chain service. Check that the staged `psibase.json` identifies the intended account, that the policy matches the website and that the release contains no service mappings.

Use PsiDE to build and verify, or run `psidk build . --out ../release-build` and `psidk verify ../release-build`. Keep the SDK lock with the project and review every file in the public source snapshot. Confirm the target and permissions before deployment.
