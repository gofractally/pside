# Fork a project from Files

In PsiDE, choose **Explore**, paste a source link and press **Explore**. Opening a link in Home goes straight to the same review. An App Store listing is optional.

1. Check the original account, file count, size, folder CID and SHA-256 fingerprint. Expand **Inspect source files** to read the project. These checks verify that the bytes match the link. Anyone can create a link, so check who shared it.
2. Enter a different primary account and choose **Create fork**. **Cancel** leaves your projects unchanged. The editor opens the new project locally and leaves the build to you.
3. Review service references and dependencies. The first Git commit contains the original files, the second changes the account in the app manifest, declared components and supported Rust service and query attributes. The query keeps its `+1` suffix. Review any other embedded account names yourself.
4. Build, test and [deploy](publication.md) when ready. Forking creates no network account, signs no transaction and connects to no Git remote.

## Sharing a link

Publish the raw source directory in Files with `pside.json` at its root and either `psibase.json` or `release/psibase.json`. Keep that folder readable on the same network. Use the verified folder CID and the lowercase hex result of `fingerprint(sourceFiles)` in [files.mjs](../ui/files.mjs). The fingerprint covers paths and file digests. A compiled release directory or a ZIP is a different input.

```text
https://home.NETWORK/@pside/#fork=FOLDER_CID&digest=SHA256
https://pside.NETWORK/#fork=FOLDER_CID&digest=SHA256
```

The **Explore** field also accepts just the fragment beginning with `#fork=`. PsiDE reads Files only on its configured network. Each file and the directory tree must reproduce their CIDs. Source import allows up to 4,096 files and 32 MiB, rejects private key file extensions and excludes system projects with `selfHost` or `network-v1` recipes. Use their dedicated packaging workflow.

## Testing

Run **Source links** in **Tests** or run both browser engines from this checkout.

```sh
clpsi pside test . --suite 'Source links' --browser chromium
clpsi pside test . --suite 'Source links' --browser webkit
PSIDE_SDK=/path/to/compiled/ide node tools/source-links.mts
```

The suite tests local validation, retargeting and both Git snapshots. Its offline guard rejects App Store lookups. The browser script requires an assembled editor with Playwright and serves a fixed UnixFS folder over intercepted HTTP. It checks direct navigation, review and cancellation, invalid links, corrupt files, destination selection, creation and reopening in Chromium and WebKit.
