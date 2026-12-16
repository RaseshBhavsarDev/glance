# IPC Contract (Rust ⇄ UI)

Single source of truth for the boundary. Rust structs use `#[serde(rename_all = "camelCase")]`; tagged enums use `#[serde(tag = "kind", rename_all = "camelCase")]`. All paths are repo-relative, `/`-separated. Commands reject with a plain `String` error message that the UI shows verbatim in a toast.

## Types (TypeScript; Rust mirrors exactly)

```ts
export interface RepoInfo { root: string; name: string }
export interface RecentRepo { path: string; name: string; openedAt: number } // unix ms

export type ReadResult =
  | { kind: 'text'; content: string }
  | { kind: 'binary'; size: number }
  | { kind: 'tooLarge'; size: number }   // > 2 MB
  | { kind: 'missing' };                 // e.g. no HEAD version, deleted file

// Status letter as Cursor shows it. Untracked = 'U'. Conflict = '!'.
export type ChangeCode = 'M' | 'A' | 'D' | 'R' | 'C' | 'T' | 'U' | '!';
export interface Change { path: string; origPath: string | null; code: ChangeCode }

export interface Status {
  branch: string | null;     // null when detached
  head: string | null;       // short oid; null when repo has no commits
  hasCommits: boolean;
  upstream: string | null;
  ahead: number;
  behind: number;
  staged: Change[];          // index vs HEAD
  unstaged: Change[];        // worktree vs index, plus untracked (code 'U')
}

export interface DiffSides { original: ReadResult; modified: ReadResult }

export interface Branch { name: string; current: boolean; remote: boolean } // remote names like "origin/feat"

export interface SearchOpts { caseSensitive: boolean; regex: boolean; wholeWord: boolean }
export interface SearchMatch { line: number; text: string }              // line is 1-based
export interface SearchFile { path: string; matches: SearchMatch[] }
export interface SearchResult { files: SearchFile[]; truncated: boolean } // cap 2000 matches

export interface RepoChanged { paths: string[]; gitChanged: boolean; treeChanged: boolean }
```

## Commands (`invoke(name, args)`; arg keys camelCase)

| Command | Args | Returns |
|---|---|---|
| `pick_folder` | – | `string \| null` (native folder dialog) |
| `open_repo` | `{ path }` | `RepoInfo` (also records recent, starts watcher) |
| `watch_status` | — | `string \| null`: why live updates (watcher) are paused for this window; null = running |
| `restart_watcher` | — | `void`; Err(reason) if it still can't watch |
| `recent_repos` | – | `RecentRepo[]` (max 10, newest first) |
| `list_files` | – | `string[]` (tracked + untracked, not ignored) |
| `read_file` | `{ path }` | `ReadResult` |
| `status` | – | `Status` |
| `diff_sides` | `{ path, staged, origPath }` | `DiffSides` (staged: HEAD↔index; unstaged: index↔worktree; untracked: missing↔worktree; renames read original from `origPath`) |
| `stage` / `unstage` / `discard` | `{ paths: string[] }` | `void` (discard: tracked → `git restore`, untracked → macOS Trash) |
| `commit` | `{ message, stageAll }` | `string` (new short oid) |
| `branches` | – | `Branch[]` |
| `switch_branch` | `{ name }` | `void` (remote `origin/x` → `git switch x`) |
| `pull` / `push` | – | `string` (git's summary output) |
| `search` | `{ query, opts }` | `SearchResult` |
| `open_in_editor` | `{ path, line: number \| null }` | `void` (`open -a Cursor`; fallback: reveal in Finder) |
| `open_in_terminal` | – | `void` (`open -a Terminal <repo root>`) |
| `read_image` | `{ path }` | `string` — `data:` URL. Path must resolve inside the repo (symlinks included); png/jpg/jpeg/gif/webp/svg/avif/bmp/ico by extension **and** magic bytes (svg: text starting `<svg`/`<?xml`, served as `image/svg+xml`, only ever used in `<img>`); max 10 MB. |
| `open_url` | `{ url }` | `void` — `http://`/`https://` only (no whitespace/control chars, host required); `/usr/bin/open <url>` as an argv arg, never a shell. |

## Windows

Each window has its own repo. Rust keeps one open repo per window label, and every command acts on the repo of the window that called it. `repo-changed` and `menu` events go only to the window concerned: the watcher's window, or the focused window for menu shortcuts. Closing a window drops its repo and stops its watcher. **New Window** (⌘⇧N) and **Close Window** (⌘⇧W) are handled entirely in Rust and never reach the UI. The welcome screen's New Window button calls `new_window_cmd` (no arguments, returns nothing).

## Events (Rust → UI)

- `repo-changed` with `RepoChanged`: debounced (~150 ms) file-watcher batch.
- `watch-paused` with `string` (reason): the watcher reported an error after starting; UI shows "Live updates paused · Retry".
- `menu` with a string id from the native menu: `open-folder` ⌘O · `quick-open` ⌘P · `view-explorer` ⌘⇧E · `view-search` ⌘⇧F · `view-scm` ⌃⇧G · `toggle-sidebar` ⌘B · `close-tab` ⌘W · `prev-tab` ⌘⇧[ · `next-tab` ⌘⇧] · `next-change` F7 · `prev-change` ⇧F7 · `toggle-diff-mode` (no shortcut) · `open-terminal` ⌃` · `md-preview` ⌘⇧V · `md-preview-side` (no menu accelerator; the ⌘K V chord is handled in the webview).

The native menu also includes the standard App menu (About, Hide, Quit) and the Edit menu (Copy, Select All, …). Without the Edit menu, ⌘C doesn't work in a macOS webview. ⌘F, ⌃G, ⌘↵ and ⌘K V are handled inside the UI, not the menu. The Edit menu must not define ⌘⇧V (Paste and Match Style).


## M10 Light editing (added 30 Nov)

**Type change:** `ReadResult` text variant gains a hash: `{ kind: 'text'; content: string; hash: string }`, where `hash` is the SHA-256 hex of the file's bytes on disk. `diff_sides` returns this hash on the worktree side.

| Command | Args | Returns |
|---|---|---|
| `write_file` | `{ path, content, expectedHash: string \| null }` | `{ hash: string }`. If the on-disk hash ≠ `expectedHash`, rejects with a message starting `CONFLICT:`. `null` means overwrite or create. Atomic: write a temp file in the same folder, fsync, then rename. Keeps the file's permissions. If the existing file used CRLF line endings, `\n` is converted back to `\r\n`. Refuses paths outside the repo, inside `.git/`, through symlinks that leave the repo, or content over 10 MB. |
| `create_file` | `{ path }` | `void` (fails if it already exists) |
| `create_dir` | `{ path }` | `void` |
| `rename_path` | `{ from, to }` | `void` (fails if `to` exists) |
| `duplicate_path` | `{ path }` | `string`, the new path (`name copy.ext`, `name copy 2.ext`, …) |
| `delete_paths` | `{ paths: string[] }` | `void` (always to the macOS Trash, never a permanent delete) |
| `reveal_in_finder` | `{ path }` | `void` (`open -R`) |
| `set_dirty` | `{ dirty: boolean }` | `void` (tells Rust whether the calling window has unsaved tabs) |
| `confirm_close` | – | `void` (UI has resolved unsaved changes; close the calling window) |
| `confirm_quit` | – | `void` (UI has resolved unsaved changes; quit the app) |

All paths are repo-relative and go through the same rules as reads (inside the root, no `.git/`, no symlink escape).

**Close and quit flow:**
1. A window close is requested and that window is dirty. Rust prevents it and emits `close-requested` to that window.
2. The UI asks Save / Don't Save / Cancel. If the user doesn't cancel, the UI calls `confirm_close`.
3. ⌘Q (or a quit request) with any dirty window: Rust prevents the exit and emits `quit-requested` to the first dirty window. The UI resolves it, then calls `confirm_quit`. If the user cancels, nothing happens.

**New menu ids** (sent to the focused window as `menu` events):
- File menu: `save` ⌘S · `save-all` ⌥⌘S · `new-file` ⌘N · `new-folder` (no shortcut) · `toggle-auto-save` (shows "Auto Save")
- View menu: `toggle-read-only` (shows "Read-Only Mode")
- `undo` ⌘Z · `redo` ⌘⇧Z: these replace the predefined Undo/Redo, so CodeMirror's own history handles them.

## M11 Built-in terminal (added 30 Nov)

Each window has its own terminal sessions; ids are unique app-wide.

| Command | Args | Returns |
|---|---|---|
| `terminal_spawn` | `{ cols, rows, onData: Channel }` | `number` (id). Starts `$SHELL -l` (fallback `/bin/zsh`) in the window's repo root with `TERM=xterm-256color`, `COLORTERM=truecolor`, `TERM_PROGRAM=Glance`, and `LANG=en_US.UTF-8` if LANG is unset. Output bytes stream over `onData` as **raw binary** (an ArrayBuffer in JS, using `InvokeResponseBody::Raw`), batched about every 8 ms or 64 KB. |
| `terminal_write` | `{ id, data: string }` | `void` (UTF-8 keystrokes or a paste) |
| `terminal_resize` | `{ id, cols, rows }` | `void` |
| `terminal_kill` | `{ id }` | `void` (SIGHUP to the process group, then SIGKILL after 1 s) |
| `terminal_busy` | – | `number[]`: ids in the calling window whose foreground process group isn't the shell (something is running) |

**Events:**
- `terminal-exit` `{ id, code: number \| null }` goes to the owning window when the shell exits.

**Lifecycle:**
- Closing a window kills its sessions. App exit kills all of them.
- A window's close or quit needs confirming if it's dirty **or** has a busy terminal; the same `close-requested` / `quit-requested` flow as M10 applies. The UI checks `terminal_busy` itself and words the prompt to match.
- Terminal commands use the same per-window repo root. With no repo open, `terminal_spawn` starts in the home folder.

**Menu ids:**
- `toggle-terminal` Ctrl+` (View menu)
- `new-terminal` Ctrl+Shift+`
- `open-terminal` (external macOS Terminal) moves to Cmd+Shift+C, labelled "Open in External Terminal".

## M12 additions

| Command | Args | Returns | Notes |
|---|---|---|---|
| `line_stats` | — | `LineStat[]` | `{ path, staged, added: number\|null, removed: number\|null }`. Staged from `git diff --cached --numstat -z`, unstaged from `git diff --numstat -z`, untracked counted from disk (≤300 files, ≤2 MB each). `null` = binary or not counted. Called quietly after every `status()`. |

"Changed N ago" times come from `repo-changed` events in the UI (no new command); they cover changes seen since the repo was opened.

### Plain folders (M12)

- `RepoInfo` gains `git: boolean`. `open_repo` accepts any folder; `git: false` when it isn't inside a repository.
- `init_repo` — no args, returns nothing. Runs `git init` in the open plain folder; errors if it is already a repository.
- `list_files` / `search` work for plain folders (directory walk / `git grep --no-index`). `status`, `diff_sides`, `stage`, … still need a repository; the UI doesn't call them when `git` is false.

## M9 additions: in-app updates

- Plugins: `tauri-plugin-updater` and `tauri-plugin-process`, called directly from the UI (`src/updates.tsx`). No new Glance commands. Capabilities: `updater:allow-check`, `updater:allow-download-and-install`, `process:allow-restart`.
- Endpoint: `https://github.com/RaseshBhavsarDev/glance/releases/latest/download/latest.json`. Updates must be signed with the key whose public half is `plugins.updater.pubkey` in `tauri.conf.json` (written by `scripts/release.sh` on the first release).
- **Menu id:** `check-updates` (Glance menu, "Check for Updates…"). Sent to the focused window, or to any window if none is focused.
- Settings live in the webview's `localStorage` (`glance.update.*`): auto-check on/off, last check, snooze, skipped version. Windows stay in sync through `storage` events.

## M14 additions: inline Git blame

```ts
export interface BlameCommit {
  sha: string; author: string; email: string;
  time: number;          // author time, unix seconds
  summary: string;       // first line of the message
  body: string;          // full message ('' if uncommitted or unreadable)
  uncommitted: boolean;  // lines not in HEAD yet (all-zero sha)
}
export interface BlameResult { commits: BlameCommit[]; lines: number[] } // lines[i] = commit index of line i+1
```

| Command | Args | Returns | Notes |
|---|---|---|---|
| `blame_file` | `{ path, content }` | `BlameResult` | `git blame --porcelain --contents - -- <path>` with `content` (the editor's text) on stdin, so lines match the screen, including unsaved/uncommitted edits. `\n` is turned back into `\r\n` when the file on disk is CRLF. Full messages from one `git log --no-walk --stdin`. Not in HEAD (untracked, new, renamed, or no commits yet) → every line uncommitted. Cached per (repo, path, HEAD, content hash), 16 entries. Content over 4 MB is refused. Called quietly (no toast). |

- **Menu id:** `toggle-inline-blame` (View › Line History; shown as "Inline Blame" before the 16 Dec rename). Setting in `localStorage` `glance.inlineBlame` (`'0'` = off; on by default).
- UI: `src/editor/blame.ts`. File tabs in git repos only (not diffs, not plain folders). Re-blames ~0.7 s after edits or live reloads settle, and when `status().head` changes.

## M15 additions: Git stash

```ts
export interface StashEntry { sha: string; index: number; time: number; message: string } // index = n in stash@{n}; time unix s
export type StashMode = 'tracked' | 'includeUntracked' | 'staged';
```

| Command | Args | Returns | Notes |
|---|---|---|---|
| `stash_list` | – | `StashEntry[]` | Newest first. `git stash list --format=%H%x1f%gd%x1f%ct%x1f%gs`. Empty in a repo with no commits. Called quietly (menus, pickers). |
| `stash_push` | `{ mode, paths: string[], message }` | `void` | `git stash push [--include-untracked \| --staged] [-m <message>] [-- :(literal)<path>…]`. `paths` empty = everything in scope. Empty `message` = git's "WIP on …". Errors when nothing was stashed (git itself exits 0 then) and before the first commit. |
| `stash_apply` | `{ index, sha, pop }` | `void` | `git stash apply\|pop stash@{index}`, only if `stash@{index}` still resolves to `sha` (else "The stash list changed. Please try again."). Conflicts/refusals come back as git's message; pop keeps the stash on conflict. |
| `stash_drop` | `{ index, sha }` | `void` | Same `sha` check, then `git stash drop`. The UI always confirms first. |
| `stash_show` | `{ sha }` | `Change[]` | Tracked files from `git diff --name-status -z -M <sha>^1 <sha>` (renames carry `origPath`), then untracked files from `<sha>^3` with code `'U'`. |
| `stash_diff_sides` | `{ sha, path, origPath, untracked }` | `DiffSides` | `<sha>^1:<origPath ?? path>` ↔ `<sha>:<path>`; untracked: missing ↔ `<sha>^3:<path>`. Same size/binary rules as `diff_sides`. |

- Stash commands keep git's own pathspec magic on (`git stash -u` runs `git clean -- :/` internally, which `GIT_LITERAL_PATHSPECS=1` breaks); user paths are made literal with `:(literal)`.
- No new menu ids. UI (VS Code's flow): Changes header ⋯ › Stash submenu (Stash, Stash (Include Untracked), Stash Staged, Apply/Pop Latest Stash, Apply/Pop Stash…, View Stash…, Drop Stash…), message box and stash picker in the palette style, View Stash tab (`kind: 'stash'`, id `stash:<sha>`), right-click › Stash File… / Stash Folder… on changes. Code: `src/views/stash.ts`, `src/overlays/StashUi.tsx`, `src/editor/StashView.tsx` (lazy).

## Ignored files in Files (added 4 Dec 2026)

| Command | Args | Returns |
|---|---|---|
| `list_ignored` | – | `Ignored { files: string[]; dirs: string[] }`. Git: `git ls-files --others --ignored --exclude-standard --directory`; a wholly ignored folder (e.g. `node_modules`) is one entry in `dirs`, and git doesn't descend into it. Plain folders: the folders the walk skips (`node_modules`, `target`, `dist`…), never `.git`. |
| `list_dir` | `path` (repo-relative folder) | `DirListing { dirs: string[]; files: string[] }`: names of direct children, sorted; symlinks, `.git` and `.DS_Store` skipped; capped at 20,000 entries; path must stay inside the repo. |

- Only the Files tree uses these: ignored entries are shown dimmed. `list_files`, quick open and search still leave them out.
- The UI calls both without error toasts (a failure just hides ignored entries). Contents of an ignored folder are listed only when it is expanded, and re-listed on file refresh while expanded.

## M18 additions: merge conflicts (added 4 Dec 2026)

```ts
export type OpKind = 'merge' | 'rebase' | 'cherryPick' | 'revert';
export interface RepoOp {
  kind: OpKind;
  incoming: string | null;   // merged branch, picked/reverted commit ("abc1234 subject"), or the rebase target
  current: string | null;    // current branch, or the branch being rebased
  message: string | null;    // .git/MERGE_MSG without # lines; null for rebase
}
// Status gains: op?: RepoOp | null
```

| Command | Args | Returns | Notes |
|---|---|---|---|
| `status` | – | `Status` | Now also fills `op` from the git dir: `rebase-merge/` or `rebase-apply/` (not `git am`), else `MERGE_HEAD`, `CHERRY_PICK_HEAD`, `REVERT_HEAD`. A stash apply/pop conflict has no `op` (nothing to abort). |
| `op_abort` | – | `void` | `git merge\|rebase\|cherry-pick\|revert --abort` for the op in progress. The UI always confirms first. |
| `op_continue` | – | `string` | Rebase only: `git rebase --continue` with `GIT_EDITOR=true` (each commit keeps its message), 120 s timeout. Refuses while conflicted files remain. Merges, cherry-picks and reverts finish with `commit`. |
| `commit` | `{ message, stageAll }` | `string` | Unchanged, except `stageAll` now refuses while conflicted files remain (`add -A` would stage the markers). |

- Watcher: `.git/MERGE_HEAD`, `CHERRY_PICK_HEAD`, `REVERT_HEAD`, `REBASE_HEAD` count as git changes.
- `GitCmd::env(k, v)` added (extra env vars for one git call).
- UI: conflict blocks are parsed and resolved in the editor (`src/editor/mergeConflicts.ts`); no Rust involved. Store: `mergeCounts: Record<path, number>`. Actions: `src/views/merge.ts`.

## M19 additions: large file viewer (added 7 Dec 2026)

`read_file` still returns `tooLarge` for text files over 2 MB, but now sniffs the first 8 KB first: a NUL byte → `binary`. The UI opens `tooLarge` file tabs in the read-only large file viewer (`src/editor/BigFileView.tsx`) instead of a message.

```ts
export interface BigProgress { id: number; lines: number; indexed: number; size: number; done: boolean; generation: number }
export interface BigLines { start: number; lines: string[]; cut: number[] }   // 0-based; cut = indexes of lines cut at 10,000 bytes
export interface BigSearchOpts { caseSensitive: boolean; regex: boolean }
export interface BigSearchBatch { id: number; searchId: number; hits: number[]; scanned: number; size: number; done: boolean; truncated: boolean }
```

| Command | Args | Returns | Notes |
|---|---|---|---|
| `big_open` | `{ path }` | `BigProgress` | Starts a background indexer (`glance-core/src/bigfile.rs`): sparse index, a checkpoint every 1,024 lines or 1 MB. Plain reads, no mmap (logs get truncated under us). Progress goes to the calling window as `bigfile-progress` events (~10/s, plus one when caught up). |
| `big_lines` | `{ id, start, count }` | `BigLines` | Up to 5,000 lines from `start`; `\r` stripped, invalid UTF-8 replaced. Quiet (no toast). |
| `big_search` | `{ id, query, opts, token }` | `void` | Regex (Rust `regex` syntax) or plain text, over the whole file as indexed at the start. Hits stream as `bigfile-search` events with `searchId = token`; at most 1,000,000 kept (`truncated`). A newer search or `big_search_cancel` stops it. Resolves when done or stopped. |
| `big_search_cancel` | `{ id }` | `void` | |
| `big_refresh` | `{ id }` | `void` | The UI calls it when `repo-changed` lists the file. Growth is indexed incrementally; a shrink (`pm2 flush`) or a replaced file (rotation) starts over with `generation + 1`. |
| `big_close` | `{ id }` | `void` | Also done for every file of a window when the window closes. |

- Ids belong to the window that opened them; other windows get "This file is no longer open".
- UI: opens at the end with Follow on for `*.log`/`.out`/`.err` and files under a `log/` or `logs/` folder, at the top otherwise. No Editable toggle; header badge "Large file · read-only". Footer shows `Ln a–b of N · size`. ANSI SGR colours are rendered (`src/editor/ansi.ts`); other escape codes are dropped. No line wrapping.

## M20 additions: Go to Definition (added 16 Dec 2026)

```ts
export interface DefHit { path: string; line: number; col: number; text: string; score: number } // path repo-relative; line, col 1-based
```

| Command | Args | Returns | Notes |
|---|---|---|---|
| `find_definitions` | `{ name, from, prefer, nearby }` | `DefHit[]` | `git grep -F -w` for `name` (same scope as `search`), keeps lines that define it (function/class/method/const/def/fn/func/type/SQL create…), best first, max 20. `from` = current file (ranked first), `prefer` = files the name is imported from (+600), `nearby` = every file `from` imports (+300). Markdown/JSON/text files and comment lines are skipped. |

- Menu ids: `go-to-definition` F12 · `go-back` ⌃- · `go-forward` ⌃⇧- (Go menu).
- Events are per window: the UI listens with `getCurrentWebviewWindow().listen` (`listenHere` in `ipc.ts`), so an event Rust sends to one window (`emit_to(label, …)`) never reaches another. Never use the global `listen()` from `@tauri-apps/api/event` (its "Any" target receives events aimed at every window).

## M21 additions: Change river (added 16 Dec 2026)

No new Rust command. For the file view, the frontend gets the last commit's text from the existing `diff_sides` with `staged: true` and uses its `original` side (HEAD), then diffs it against the editor text itself. Diff views use the sides they already have. No river for untracked files, non-git folders (`git` false), the large-file viewer or Markdown preview.
