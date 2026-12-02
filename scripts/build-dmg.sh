#!/bin/zsh
# Builds Glance.dmg and Glance.app into ./release (no update signing; use npm run release for that).
set -e
cd "$(dirname "$0")/.."
export PATH="$HOME/.cargo/bin:/opt/homebrew/bin:$PATH"
node node_modules/@tauri-apps/cli/tauri.js build --config '{"bundle":{"createUpdaterArtifacts":false}}' "$@"
B=target/release/bundle
rm -rf release && mkdir -p release
cp "$B"/dmg/*.dmg release/
ditto "$B/macos/Glance.app" release/Glance.app
ls -lh release
