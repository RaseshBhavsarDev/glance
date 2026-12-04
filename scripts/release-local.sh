#!/bin/zsh
# EMERGENCY FALLBACK ONLY (npm run release:local). Normal releases: npm run release, which
# lets GitHub Actions build and publish (.github/workflows/release.yml).
# This builds, signs and publishes on this Mac, as before Dec 2026. Pushing the tag also starts
# the Actions workflow: reject that run in GitHub › Actions ("Review deployments" › Reject);
# its publish step would refuse anyway because the release already exists.
#   1. Bump the version in package.json, src-tauri/tauri.conf.json and Cargo.toml ([workspace.package])
#   2. Write release-notes/<version>.md (shown in the app's update sheet and on GitHub)
#   3. Commit, then run: npm run release
# You'll be asked for the update-signing key password. It is never stored.
set -euo pipefail
cd "$(dirname "$0")/.."
export PATH="$HOME/.cargo/bin:/opt/homebrew/bin:$PATH"
REPO="RaseshBhavsarDev/glance"
KEY="${GLANCE_SIGNING_KEY:-$HOME/.tauri/glance.key}"

[[ -f "$KEY" ]] || { echo "No update-signing key at $KEY.\nCreate one with: npm run tauri signer generate -- -w ~/.tauri/glance.key"; exit 1; }
PUBKEY="$(cat "$KEY.pub")"
CONF_KEY="$(node -p "require('./src-tauri/tauri.conf.json').plugins.updater.pubkey")"
if [[ "$CONF_KEY" == "PLACEHOLDER_SET_BY_RELEASE_SCRIPT" ]]; then
  # First release with this key: record the public key (safe to publish) in the app config.
  node -e '
const fs = require("fs"); const f = "src-tauri/tauri.conf.json";
const c = JSON.parse(fs.readFileSync(f, "utf8")); c.plugins.updater.pubkey = process.argv[1];
fs.writeFileSync(f, JSON.stringify(c, null, 2) + "\n");' "$PUBKEY"
  git add src-tauri/tauri.conf.json
  git commit -qm "Set update-signing public key"
  CONF_KEY="$PUBKEY"
fi
[[ "$PUBKEY" == "$CONF_KEY" ]] || { echo "plugins.updater.pubkey in src-tauri/tauri.conf.json doesn't match $KEY.pub"; exit 1; }

VERSION="$(node -p "require('./package.json').version")"
[[ "$(node -p "require('./src-tauri/tauri.conf.json').version")" == "$VERSION" ]] || { echo "src-tauri/tauri.conf.json version doesn't match $VERSION"; exit 1; }
grep -q "^version = \"$VERSION\"" Cargo.toml || { echo "Cargo.toml [workspace.package] version doesn't match $VERSION"; exit 1; }
NOTES="release-notes/$VERSION.md"
[[ -f "$NOTES" ]] || { echo "Write the release notes in $NOTES first."; exit 1; }
[[ -z "$(git status --porcelain)" ]] || { echo "Commit your changes first."; exit 1; }
if gh release view "v$VERSION" --repo "$REPO" >/dev/null 2>&1; then echo "v$VERSION is already released."; exit 1; fi

if [[ -z "${TAURI_SIGNING_PRIVATE_KEY_PASSWORD:-}" ]]; then
  read -rs "TAURI_SIGNING_PRIVATE_KEY_PASSWORD?Update-signing key password: "; echo
fi
export TAURI_SIGNING_PRIVATE_KEY_PASSWORD
export TAURI_SIGNING_PRIVATE_KEY="$(cat "$KEY")"

# A failed DMG step can leave its scratch image (target/release/bundle/*/rw.*.dmg) mounted,
# which makes the next build fail with "hdiutil: couldn't unmount ... Resource busy".
detach_leftover_dmgs() {
  local dev
  for dev in $(hdiutil info | awk '/^image-path/ { m = ($0 ~ /target\/release\/bundle\/.*rw\..*Glance_.*\.dmg/) } m && /^\/dev\/disk[0-9]+[ \t]/ { print $1; m = 0 }'); do
    echo "Detaching leftover disk image $dev"
    hdiutil detach "$dev" -quiet || hdiutil detach "$dev" -force -quiet || true
  done
  local leftovers=(target/release/bundle/*/rw.*.dmg(N))
  if (( ${#leftovers} )); then rm -f -- $leftovers; fi
}
build() { node node_modules/@tauri-apps/cli/tauri.js build 2>&1 | tee target/release-build.log; }

mkdir -p target
detach_leftover_dmgs
if ! build; then
  grep -q "bundle_dmg" target/release-build.log || exit 1
  echo "\nDMG step failed; detaching leftover images and retrying once…"
  detach_leftover_dmgs
  sleep 2
  build
fi
unset TAURI_SIGNING_PRIVATE_KEY TAURI_SIGNING_PRIVATE_KEY_PASSWORD

B="target/release/bundle"
TAR="$B/macos/Glance.app.tar.gz"
DMG="$B/dmg/Glance_${VERSION}_aarch64.dmg"
[[ -f "$TAR" && -f "$TAR.sig" && -f "$DMG" ]] || { echo "Build output missing"; exit 1; }

rm -rf release && mkdir -p release
cp "$DMG" "$TAR" "$TAR.sig" release/
ditto "$B/macos/Glance.app" release/Glance.app
node -e '
const fs = require("fs");
const [version, notes, sig, repo] = process.argv.slice(1);
fs.writeFileSync("release/latest.json", JSON.stringify({
  version,
  notes: fs.readFileSync(notes, "utf8").trim(),
  pub_date: new Date().toISOString(),
  platforms: { "darwin-aarch64": {
    signature: fs.readFileSync(sig, "utf8").trim(),
    url: `https://github.com/${repo}/releases/download/v${version}/Glance.app.tar.gz`,
  } },
}, null, 2));
' "$VERSION" "$NOTES" "$TAR.sig" "$REPO"

git tag "v$VERSION"
git push origin main "v$VERSION"
gh release create "v$VERSION" --repo "$REPO" --title "Glance $VERSION" --notes-file "$NOTES" --latest \
  "release/Glance_${VERSION}_aarch64.dmg" release/Glance.app.tar.gz release/latest.json
echo "\nReleased v$VERSION. Installed apps will offer the update within a day (or right away via Glance › Check for Updates…)."
