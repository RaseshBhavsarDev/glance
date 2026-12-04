#!/usr/bin/env bash
# Starts a release. GitHub Actions does the build, signing and publishing
# (.github/workflows/release.yml); this script only bumps, tags and pushes.
#
#   npm run release -- 0.2.7   bump every version field to 0.2.7, commit, tag, push
#   npm run release            release the version already in package.json (already committed)
#
# Before running: write release-notes/<version>.md and commit your changes.
# After pushing: approve the run in GitHub › Actions › Release ("Review deployments").
# Emergency fallback if Actions is down: npm run release:local (old local build on this Mac).
set -euo pipefail
cd "$(dirname "$0")/.."
REPO="RaseshBhavsarDev/glance"
die() { echo "✗ $*" >&2; exit 1; }

[[ "$(git rev-parse --abbrev-ref HEAD)" == "main" ]] || die "Switch to main first."
[[ -z "$(git status --porcelain)" ]] || die "Commit your changes first (git status isn't clean)."

NEW="${1:-}"
if [[ -n "$NEW" ]]; then
  [[ "$NEW" =~ ^[0-9]+\.[0-9]+\.[0-9]+(-[0-9A-Za-z.]+)?$ ]] || die "Version must look like 1.2.3 (or 1.2.3-beta.1)."
  [[ -s "release-notes/$NEW.md" ]] || die "Write release-notes/$NEW.md and commit it first."
  # shellcheck disable=SC2016  # JavaScript, not shell
  node -e '
    const fs = require("fs"); const v = process.argv[1];
    const edit = (f, fn) => { const j = JSON.parse(fs.readFileSync(f, "utf8")); fn(j); fs.writeFileSync(f, JSON.stringify(j, null, 2) + "\n"); };
    edit("package.json", j => { j.version = v; });
    edit("package-lock.json", j => { j.version = v; if (j.packages && j.packages[""]) j.packages[""].version = v; });
    edit("src-tauri/tauri.conf.json", j => { j.version = v; });
    // Cargo.toml [workspace.package] and the two workspace crates in Cargo.lock.
    let t = fs.readFileSync("Cargo.toml", "utf8");
    t = t.replace(/^version = "[^"]*"/m, `version = "${v}"`); fs.writeFileSync("Cargo.toml", t);
    let l = fs.readFileSync("Cargo.lock", "utf8");
    for (const name of ["glance", "glance-core"])
      l = l.replace(new RegExp(`(\\[\\[package\\]\\]\\nname = "${name}"\\nversion = )"[^"]*"`), `$1"${v}"`);
    fs.writeFileSync("Cargo.lock", l);' "$NEW"
  if git diff --quiet; then
    echo "Versions already at $NEW."
  else
    git add package.json package-lock.json src-tauri/tauri.conf.json Cargo.toml Cargo.lock
    git commit -qm "$NEW"
    echo "Committed version bump to $NEW."
  fi
fi

V="$(node -p "require('./package.json').version")"
[[ "$(node -p "require('./package-lock.json').version")" == "$V" ]] || die "package-lock.json version doesn't match $V."
[[ "$(node -p "require('./src-tauri/tauri.conf.json').version")" == "$V" ]] || die "src-tauri/tauri.conf.json version doesn't match $V."
grep -q "^version = \"$V\"" Cargo.toml || die "Cargo.toml [workspace.package] version doesn't match $V."
[[ -s "release-notes/$V.md" ]] || die "Write release-notes/$V.md first."
git rev-parse -q --verify "refs/tags/v$V" >/dev/null && die "Tag v$V already exists here. Bump the version (npm run release -- <next>)."
if git ls-remote --exit-code --tags origin "refs/tags/v$V" >/dev/null 2>&1; then die "Tag v$V already exists on GitHub."; fi

echo "Releasing Glance $V: tag v$V and push main + tag."
git tag -a "v$V" -m "Glance $V"
git push --atomic origin main "refs/tags/v$V"

cat <<EOF

✓ Pushed v$V. GitHub Actions now builds and publishes it:
  https://github.com/$REPO/actions/workflows/release.yml
  1. Open the run and press "Review deployments" › release › Approve (signing key needs your OK).
  2. About 10–15 minutes later the release appears at https://github.com/$REPO/releases/tag/v$V
  3. Installed apps offer it within a day, or right away via Glance › Check for Updates…
EOF
