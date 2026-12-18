<p align="center"><img src="docs/img/icon.png" width="96" alt="Glance icon"></p>
<h1 align="center">Glance</h1>
<p align="center"><b>The 6 MB code editor for Mac, with Git built in.</b><br>Write code, read every change before you commit, and push it. Everything a full editor gives you for the job, at a fraction of the weight. Free and open source.</p>

<p align="center">
  <a href="https://github.com/RaseshBhavsarDev/glance/releases/latest"><img src="https://img.shields.io/github/v/release/RaseshBhavsarDev/glance?label=release" alt="Latest release"></a>
  <img src="https://img.shields.io/badge/platform-macOS%2011%2B%20(Apple%20Silicon)-lightgrey" alt="Platform: macOS">
  <a href="LICENSE"><img src="https://img.shields.io/github/license/RaseshBhavsarDev/glance" alt="MIT License"></a>
  <img src="https://img.shields.io/badge/built%20with-Tauri%20%2B%20Rust%20%2B%20React-24C8DB" alt="Built with Tauri, Rust and React">
</p>

<p align="center">
  <a href="https://github.com/RaseshBhavsarDev/glance/releases/latest"><b>⬇ Download the .dmg</b></a> ·
  <a href="https://raseshbhavsardev.github.io/glance/">Website</a>
</p>

<p align="center"><b>Requires macOS 11 Big Sur or later on Apple Silicon (M1 or newer).</b> Intel Macs aren't supported yet.</p>

![Glance showing changed files as cards next to a side-by-side diff](docs/img/dark.png)

## Why
Full editors are heavy, and Git clients don't let you work in the whole codebase next to the diff. Glance is both in one light app: a 6 MB download that uses about 90 MB of memory at launch, with no bundled browser engine. It does three things well: **write code, review every change, commit it.**

Full guide: [raseshbhavsardev.github.io/glance/guide](https://raseshbhavsardev.github.io/glance/guide/)

## Features
- **Changes as cards**: status, +/− counts, a change bar and "changed 20s ago" for every file, with a pinned commit box (`⌘↵`)
- **Diffs** side by side or inline, `F7` / `⇧F7` between changes; renames, deletions and binary files handled
- **Line history**: who last changed the line you're on and when, shown after the line, with the full commit on hover. Uncommitted lines say so. Toggle with View › Line History
- **Stash**, the same as in VS Code: set changes aside from the Changes ⋯ menu (Stash, Include Untracked, Stash Staged), or right-click a file › Stash File… to set aside just that one. Apply, pop, view or drop a stash from a list showing its message, branch and age
- **Stage, unstage, discard** per file or all at once; discards always confirm and untracked files go to the Trash
- **Stage part of a file**: hover a changed block in a diff to stage or unstage just that hunk, or select lines to stage only those
- **History**: past commits as a simple list (`⌘⇧H`), each one opening to its files and diffs; **File history** for one file from its right-click menu
- **Fix the last commit**: Amend, or Undo Last Commit (its changes stay staged). **Commit & Push** in one step with `⌘⇧↵`
- **Committing as**: the commit box shows the name and email this repo will commit with. Glance never changes your global Git identity; if a repo has none, it offers to set one for that repo only
- **Live refresh**: edits from any tool or the terminal show up on their own
- **Merge conflicts**, the same as in VS Code: Accept Current, Incoming or Both, or Compare, above each conflict. Conflicted files get their own Merge Changes group, and a Merging box with Abort; Commit Merge (or Continue Rebase) finishes it
- **Go to Definition**: hold `⌘` over a name and click (or press `F12`) to jump to where it's defined, in the same file or another one. Follows imports, offers a short list when there are several candidates, and `⌃-` / `⌃⇧-` (or the ← → arrows) take you back and forward. Search-based: no language server, nothing to install
- **Change river**: a thin strip beside the file and diff views marks every change since the last commit (green added, blue changed, red removed, orange conflict). Click a mark to jump there, drag to scroll, hover for `+3 −1 · lines 35–37`
- **Whole codebase**: file tree, quick open `⌘P`, search across files `⌘⇧F` (uses `git grep`). The file tree follows the file you have open, opening its folders and highlighting it, and shows git-ignored files like `.env` and `node_modules` dimmed
- **Branches and sync** in the title bar: switch, create, rename and delete branches; fetch (also when you return to the window, at most once a minute), pull (fast-forward only) and push with your own git, SSH keys and credentials
- **Light editing** for quick fixes, including inside a diff, with conflict checks when the AI edits the same file
- **Settings window** (`⌘,`): theme, font size, word wrap, Line History, Auto Save, fetch and updates, saved in a plain `settings.json`
- **Open from anywhere**: `glance .` in Terminal, or Finder › Quick Actions › Open in Glance (set up in Settings › General)
- **Markdown preview** (`⌘⇧V`, Mermaid diagrams) and a **built-in terminal** (`` ⌃` ``) with your own shell
- **Huge files and logs**: text files over 2 MB, like a 500 MB pm2 log, open in a read-only viewer in about a second, with memory staying flat however big the file is. Logs open at the newest line and follow new output live; search the whole file with match counts and scrollbar marks; log colours shown as colours
- **Plain folders** work too, with one-click Initialize Git
- **Optional in-app updates**: a quiet banner when a new version is out; install with one click, remind me later, or skip that version. The daily check can be turned off
- **Private**: no AI, no accounts, no telemetry. Network use is your own pull/push and the optional update check
- **Lightweight**: Tauri on macOS's own WebKit, around 100 MB with a repo open

| Light mode |
|---|
| ![Light mode](docs/img/light.png) |

## Install
Download the `.dmg` from [Releases](../../releases), open it and drag Glance to Applications.

Glance is free and not notarized by Apple, so macOS asks you to confirm the first time (it may say the app "can't be opened"). Run this once in Terminal, then open Glance as usual:

```
xattr -dr com.apple.quarantine /Applications/Glance.app
```

It only removes the "downloaded from the internet" flag from Glance. Updates installed from inside the app don't need it again.

**Requirements:** macOS 11 Big Sur or later, on a Mac with Apple Silicon (M1 or newer). That covers every Apple Silicon Mac, since they all shipped with macOS 11 or later. Intel Macs aren't supported yet.

From 0.2.0 on, you only download once: new versions show up inside the app (Glance › Check for Updates…), and nothing installs until you press Install. Updates are signed, and the app refuses any update not signed with the project's key.

## Shortcuts
| Action | Shortcut | Action | Shortcut |
|---|---|---|---|
| Quick open | `⌘P` | Search across files | `⌘⇧F` |
| Explorer | `⌘⇧E` | Source Control | `⌃⇧G` |
| Toggle sidebar | `⌘B` | Close tab | `⌘W` |
| Next / previous change | `F7` / `⇧F7` | Commit | `⌘↵` |
| Markdown preview | `⌘⇧V` | Terminal | `` ⌃` `` |
| Open folder | `⌘O` | New window | `⌘⇧N` |
| Go to Definition | `⌘`-click / `F12` | Back / Forward | `⌃-` / `⌃⇧-` |

## Release (maintainer)
Releases are built, signed and published by GitHub Actions ([`.github/workflows/release.yml`](.github/workflows/release.yml)) when a `v*` tag is pushed.

1. Write `release-notes/<version>.md` (shown in the in-app update sheet and on GitHub) and commit it.
2. Run `npm run release -- <version>` (e.g. `npm run release -- 0.2.7`). It bumps the version in `package.json`, `package-lock.json`, `src-tauri/tauri.conf.json`, `Cargo.toml` and `Cargo.lock`, commits, tags `v<version>` and pushes `main` and the tag. Nothing is built locally. (`npm run release` without a version releases the version already committed.)
3. In GitHub › Actions › Release, press **Review deployments** › `release` › **Approve**. The update-signing key is only available to that approved job.
4. About 10–15 minutes later the release has the `.dmg`, `Glance.app.tar.gz` (+ `.sig`) and `latest.json`. Installed apps pick it up from `releases/latest/download/latest.json`.

Tags like `v1.2.3-beta.1` become prereleases, which installed apps don't receive.

**Setup (done once):** a GitHub environment `release` (required reviewer, `v*` tags only) holding the secrets `TAURI_SIGNING_PRIVATE_KEY` (the contents of `~/.tauri/glance.key`) and `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`. Never generate a new key: installed copies only accept updates signed with this one, whose public half is in `tauri.conf.json`.

**Fallback if Actions is down:** `npm run release:local` builds, signs and publishes on the Mac as before (asks for the key password; reject the Actions run its tag push starts).

## Build
```
npm install
npm run dmg      # writes release/*.dmg and release/Glance.app
npm run tauri dev
cargo test -p glance-core
```
Requires Node 20+, Rust (rustup) and the Xcode command line tools. `npm run dev` shows the UI in a browser (add `?update` to preview the update banner, `?update&sheet` for the update sheet).

`CONTRACT.md` describes the commands between the Rust core (`crates/glance-core`, `src-tauri`) and the React UI (`src`).

## License
[MIT](LICENSE) © 2026 Rasesh Bhavsar. Fork it, change it and build your own.

Created by [Rasesh Bhavsar](https://github.com/RaseshBhavsarDev).
