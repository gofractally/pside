# What a build profile controls

A release links code compiled at two different times. The SDK maintainer builds the common Rust libraries once. The project build compiles the application using a locked toolchain. Reusing libraries saves every project a large Rust build, including on phones. It also means that an application flag cannot recompile functions already stored as object code in an archive. Rust can still specialize generic code within the application.

| Build | How the compiler selects optimization |
| --- | --- |
| Precompiled release SDK | The object-code recipe uses Rust level 1 for `psibase`. The manifest records the level, code generation units and archive digest. A separately qualified bitcode kit can defer optimization until linking. |
| Network or units release | The project Rust driver uses `-Copt-level=s` for size and strips symbols. The standalone Rust module driver defaults to level 1. |
| Debugger | Supported targets are compiled separately with symbols and level 0. The debugger currently selects single modules or supported Cargo components. There is no general debug selector for network and units projects. |
| Browser plugin tests | The test compiler disables optimization on project library units to accommodate WebKit. The same test profile runs on both engines. Measure deployable artifacts with **Build**. |

Release verification reproduces the locked build. A debug session must never overwrite its outputs or silently change the flags used by Verify. An application-level optimization setting would need to participate in both the verified recipe and the compiler cache key. Changing a flag in a local Cargo profile does not change PsiDE's locked compiler invocations.

## Checking a new release SDK

1. Start from a reviewed library recipe. Compile the library and its dependents together. Changing only the manifest cannot optimize a prebuilt object.
2. Refresh the archive digests, prefetch index, dependent Cargo manifests, bootstrap inventory and SDK fingerprints. Keep the application lock in sync with its selected profile.
3. Run `node tools/network-sdk.mjs /path/to/ide` to verify the release recipe, archive, network profile hashes and offline file list. The optional `--update` regenerates the offline list once the input hashes pass. Run the packaging tests with `node --test tools/network-sdk.test.mts` on Node 22.18 or newer.
4. Run clean builds with both kits using identical application sources and the corresponding locks. Check per-artifact raw byte counts and the overall budget. A compressed transfer size is a separate measure. Exercise the resulting build and run each browser suite.
