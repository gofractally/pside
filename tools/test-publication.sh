#!/usr/bin/env bash
# Local release integration tests. Use a disposable scratch directory.
set -euo pipefail
if [[ $# != 2 ]]; then
    echo "Usage: test-publication.sh PSIBASE SCRATCH" >&2
    exit 2
fi
tools=$(cd "$(dirname "$0")" && pwd)
platform=$(cd "$1" && pwd)
mkdir -p "$2"
work=$(cd "$2" && pwd)
export CARGO_PROFILE_TEST_DEBUG=0 CARGO_PROFILE_DEV_DEBUG=0
host=$(rustc -vV | awk '/^host:/ { print $2 }')
export PSIDE_PUBLICATION_FIXTURE="$work/releases.json"
python3 "$tools/next-client.py" "$platform" "$work/compiler"
(
    cd "$work/compiler/packages/user"
    export CARGO_TARGET_DIR="$work/target-pside"
    # Resolve local path dependencies in the scratch copy of Cargo.lock.
    cargo metadata --format-version=1 --filter-platform "$host" >/dev/null
    cargo test --locked --target "$host" -p pside-client-plugin
    cargo test --locked --target "$host" -p pside-test-chain --features live
    cargo build --locked --target wasm32-wasip1 -p pside-client-plugin
    cargo build --locked --target wasm32-wasip1 -p pside-test-chain --features debug-hooks
)
(
    cd "$platform/packages/user"
    export CARGO_TARGET_DIR="$work/target-core"
    plugins=(-p accounts-client-plugin -p ipfs-client-plugin -p appstore-client-plugin)
    cargo test --locked --target "$host" -p accounts-client-api -p accounts-cli-view "${plugins[@]}"
    cargo build --locked --target wasm32-wasip1 "${plugins[@]}"
)
(
    cd "$platform/rust"
    export CARGO_TARGET_DIR="$work/target-broker"
    cargo test --locked -p psibase_broker
    cargo build --locked --target wasm32-unknown-unknown -p psibase_broker
)
inputs=("$platform" "$work/target-broker/wasm32-unknown-unknown/debug/psibase_broker.wasm"
    "$work/target-pside/wasm32-wasip1/debug/pside_client_plugin.wasm"
    "$work/target-core/wasm32-wasip1/debug" "$PSIDE_PUBLICATION_FIXTURE")
node --experimental-strip-types "$tools/wasm-publication.mjs" "${inputs[@]}"
node --experimental-strip-types "$tools/browser-publication.mjs" "${inputs[@]}"
