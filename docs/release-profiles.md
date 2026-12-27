# Build profiles and source debugging

The toolbar selector changes the current build. To make that choice portable, use **Editor settings**, set the default profile and each optimization level, then choose **Save project defaults**. Commit the resulting `build-profiles.json` beside `pside.json` and `pside.lock`. All settings are optional.

```json
{
  "default": "release",
  "debug": { "optLevel": "0" },
  "release": { "optLevel": "s" }
}
```

Use `0`, `1`, `2`, `3`, `s` or `z`. The last two prioritize size. Unknown keys and invalid levels stop the build. The default profile is Release. With no explicit level the Release drivers retain their previous defaults, including level 1 for single modules and C++ services, and `s` for Rust packages. A level applies to project Rust and C++ and to the Release Binaryen pass where the service recipe uses it. Level 0 bypasses that optimization pass. Web-only projects keep their existing JavaScript build.

Debug defaults to 0, retains DWARF 4 and skips stripping and post-link optimization. Higher optimization can combine source lines, inline calls or remove variables. Use level 0 when you need precise stepping. Release applies `wasm-size.json` limits. Debug can be exported locally and can exceed those limits. Switch back to Release for deployment.

## Run a Debug build

In the editor, select a Rust or C++ file, set a breakpoint and open Debug. Choose an exported function and supply its arguments, or use the local chain scenario for a supported app. F5 uses the project's Debug settings regardless of the toolbar selection. The execution probes exist only in the debugging session.

For a Rust template with account `demo`, set `CLPSI_PSIDE_SDK` to the absolute path of the trusted kit. Use a fresh output directory outside the project for each build.

```sh
clpsi pside build . --profile debug --out ../debug
clpsi pside debug . --module site/tables.wasm --method tables --args '[13,6]' --breakpoint services/demo.rs:14
clpsi pside verify ../debug --profile debug
clpsi pside build . --profile release --out ../release
clpsi pside verify ../release
```

The CLI debugger compiles the project's Debug target and runs a standalone Wasm export or callable worker. It prints the source stop and continues to the result or trap. Arguments are numbers or i64 strings such as `"42n"`. The native runner limits compilation and tracing together to 120 seconds. Use the editor for interactive stepping, variables and supported service or plugin scenarios. Test suites use their own compiler settings.

For an existing stack trace, use the Wasm **file byte offset** from the exact uninstrumented Debug build. For example, `clpsi pside locate ../debug --module site/tables.wasm --offset 0x16b` reads a folder or ZIP without executing the module. Replace the sample offset with the one from your trace. A compiler or SDK frame can lack project source. Try the caller in that case. A runtime trap reports the last project statement reached.

## Reproduce a build

The SDK lock selects the toolchain. Its precompiled libraries have their own optimization settings. The level-1 Psibase archive contains compiled object code. Project flags affect functions compiled in the project, including generic code instantiated there. Optimizing all precompiled dependencies together requires a compatible bitcode or rebuilt SDK.

An explicit `--profile` overrides the project default for one command. The original sources, including settings, stay intact. Debug builds and configured projects carry a generated `build-profile.json` with the effective selection and level. Unconfigured Release bundles retain their original layout. The SDK profile in `pside.lock` identifies compiler inputs and remains separate from this build choice.

Verify selects the recorded recipe, checks it against the source, rebuilds without caches and compares every file. Add `--profile release` to require a release specifically. The SDK, build profile, effective level and inputs separate compiler cache entries. `--clean` bypasses those entries. `--clear-cache` clears the shared compiler store. Changing only a project default leaves other profiles reusable.

Run the editor and debugger regressions against an assembled kit with `PSIDE_SDK` set to its absolute path.

```sh
node --test tests/debug-profile.node.mts tests/runtime-assets.node.mts tools/network-sdk.test.mts
node tools/browser-profiles.mts
```

## Checking a new release SDK

1. Start from a reviewed library recipe. Compile the library and its dependents together. Changing only the manifest cannot optimize a prebuilt object.
2. Refresh the archive digests, prefetch index, dependent Cargo manifests, bootstrap inventory and SDK fingerprints. Keep the application lock in sync with its selected profile.
3. Run `node tools/network-sdk.mjs /path/to/ide` to verify the release recipe, archive, network profile hashes and offline file list. The optional `--update` regenerates the offline list once the input hashes pass. Run the packaging tests with `node --test tools/network-sdk.test.mts` on Node 22.18 or newer.
4. Run clean builds with both kits using identical application sources and the corresponding locks. Check per-artifact raw byte counts and the overall budget. A compressed transfer size is a separate measure. Exercise the resulting build and run each browser suite.
