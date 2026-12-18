// Typed wrappers over Tauri invoke()/listen(). Types copied verbatim from CONTRACT.md.
import { Channel, invoke } from '@tauri-apps/api/core';
import type { EventCallback, UnlistenFn } from '@tauri-apps/api/event';
import { getCurrentWebviewWindow } from '@tauri-apps/api/webviewWindow';

/**
 * Listen for events sent to THIS window only. The global `listen()` from
 * `@tauri-apps/api/event` targets "Any", and Tauri 2 delivers every event to "Any"
 * listeners whatever window Rust aimed it at (`emit_to(label, …)`), so shortcuts,
 * close prompts and repo refreshes leaked into every open window.
 */
function listenHere<T>(event: string, fn: EventCallback<T>): Promise<UnlistenFn> {
  return getCurrentWebviewWindow().listen<T>(event, fn);
}

// ---- Contract types (verbatim) ----
/** `git: false` = plain folder (M12): files, search, editing; no git features. */
export interface RepoInfo { root: string; name: string; git: boolean }
export interface RecentRepo { path: string; name: string; openedAt: number } // unix ms

export type ReadResult =
  | { kind: 'text'; content: string; hash: string } // hash: SHA-256 hex of the bytes on disk (M10)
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
  op?: RepoOp | null;        // M18: merge / rebase / cherry-pick / revert in progress
}

/** M18: a multi-step git operation in progress. */
export type OpKind = 'merge' | 'rebase' | 'cherryPick' | 'revert';
export interface RepoOp {
  kind: OpKind;
  incoming: string | null;   // merged branch, picked commit ("abc1234 subject"), or rebase target
  current: string | null;    // current branch, or the branch being rebased
  message: string | null;    // prepared commit message (MERGE_MSG); null for rebase
}

export interface DiffSides { original: ReadResult; modified: ReadResult }

/** M12: added/removed line counts; null = binary or not counted. */
export interface LineStat { path: string; staged: boolean; added: number | null; removed: number | null }

/** M14 inline blame. `lines[i]` (line i+1) indexes `commits`; `time` is unix seconds. */
export interface BlameCommit {
  sha: string; author: string; email: string; time: number; summary: string; body: string;
  uncommitted: boolean;      // lines not committed yet (all-zero sha)
}
export interface BlameResult { commits: BlameCommit[]; lines: number[] }

/** M15: one `git stash` entry, newest first. `index` = n in `stash@{n}`; `time` unix seconds. */
export interface StashEntry { sha: string; index: number; time: number; message: string }
/** Stash push scope, VS Code's Stash / Stash (Include Untracked) / Stash Staged. */
export type StashMode = 'tracked' | 'includeUntracked' | 'staged';

export interface Branch { name: string; current: boolean; remote: boolean } // remote names like "origin/feat"

export interface SearchOpts { caseSensitive: boolean; regex: boolean; wholeWord: boolean }
export interface SearchMatch { line: number; text: string }              // line is 1-based
export interface SearchFile { path: string; matches: SearchMatch[] }
export interface SearchResult { files: SearchFile[]; truncated: boolean } // cap 2000 matches

/** M19 large file viewer (files over 2 MB). Line numbers are 0-based. */
export interface BigProgress { id: number; lines: number; indexed: number; size: number; done: boolean; generation: number }
export interface BigLines { start: number; lines: string[]; cut: number[] } // cut: indexes into lines
export interface BigSearchOpts { caseSensitive: boolean; regex: boolean }
export interface BigSearchBatch {
  id: number; searchId: number; hits: number[]; scanned: number; size: number; done: boolean; truncated: boolean;
}

export interface RepoChanged { paths: string[]; gitChanged: boolean; treeChanged: boolean }

/** M20 Go to Definition: one place that looks like it defines the name (best first). */
export interface DefHit { path: string; line: number; col: number; text: string; score: number }

export type MenuId =
  | 'open-folder' | 'quick-open' | 'view-explorer' | 'view-search' | 'view-scm'
  | 'toggle-sidebar' | 'close-tab' | 'prev-tab' | 'next-tab'
  | 'next-change' | 'prev-change' | 'toggle-diff-mode' | 'open-terminal'
  | 'md-preview' | 'md-preview-side'
  // M10
  | 'save' | 'save-all' | 'new-file' | 'new-folder' | 'toggle-auto-save' | 'toggle-read-only'
  // M14
  | 'toggle-inline-blame'
  | 'undo' | 'redo'
  // M20
  | 'go-to-definition' | 'go-back' | 'go-forward'
  // M11
  | 'toggle-terminal' | 'new-terminal'
  // M9
  | 'check-updates' | 'about'
  // 1.0
  | 'fetch' | 'view-history' | 'undo-last-commit' | 'new-branch';

export interface WriteResult { hash: string }

// ---- Error reporting ----
let onError: (msg: string) => void = (m) => console.error(m);
export function setErrorHandler(fn: (msg: string) => void) { onError = fn; }

export function errText(e: unknown): string {
  if (typeof e === 'string') return e;
  if (e instanceof Error) return e.message;
  try { return JSON.stringify(e); } catch { return String(e); }
}

/** Invoke a command; on rejection the error is shown as a toast and re-thrown. */
async function call<T>(cmd: string, args?: Record<string, unknown>): Promise<T> {
  try {
    return await invoke<T>(cmd, args);
  } catch (e) {
    onError(errText(e));
    throw e;
  }
}

/** Git-ignored entries; `dirs` are wholly ignored folders, listed lazily with `listDir`. */
export interface Ignored { files: string[]; dirs: string[] }
/** Names of one folder's direct children. */
export interface DirListing { dirs: string[]; files: string[] }

export const api = {
  pickFolder: () => call<string | null>('pick_folder'),
  openRepo: (path: string) => call<RepoInfo>('open_repo', { path }),
  /** Why live updates (the file watcher) are paused for this window, or null when running. Quiet. */
  watchStatus: () => invoke<string | null>('watch_status'),
  /** Start the file watcher again; rejects (toasted) with the reason if it still can't. */
  restartWatcher: () => call<void>('restart_watcher'),
  recentRepos: () => call<RecentRepo[]>('recent_repos'),
  listFiles: () => call<string[]>('list_files'),
  /** Git-ignored files and wholly ignored folders (Files tree shows them dimmed). */
  listIgnored: () => invoke<Ignored>('list_ignored'), // quiet: a failure just hides them
  /** Direct children of a folder, for lazily expanding an ignored folder. */
  listDir: (path: string) => invoke<DirListing>('list_dir', { path }), // quiet: folder may be gone
  /** `git init` the open plain folder. */
  initRepo: () => call<void>('init_repo'),
  readFile: (path: string) => call<ReadResult>('read_file', { path }),
  // M19 large file viewer
  bigOpen: (path: string) => call<BigProgress>('big_open', { path }),
  bigLines: (id: number, start: number, count: number) => invoke<BigLines>('big_lines', { id, start, count }),
  /** Resolves when done or superseded; hits arrive as `bigfile-search` events tagged with `token`. */
  bigSearch: (id: number, query: string, opts: BigSearchOpts, token: number) =>
    invoke<void>('big_search', { id, query, opts, token }),
  bigSearchCancel: (id: number) => invoke<void>('big_search_cancel', { id }).catch(ignore),
  bigRefresh: (id: number) => invoke<void>('big_refresh', { id }).catch(ignore),
  bigClose: (id: number) => invoke<void>('big_close', { id }).catch(ignore),
  status: () => call<Status>('status'),
  diffSides: (path: string, staged: boolean, origPath: string | null) =>
    call<DiffSides>('diff_sides', { path, staged, origPath }),
  /** M21 change river: the file at the last commit (quiet; Missing for new / untracked files). */
  headText: (path: string) =>
    invoke<DiffSides>('diff_sides', { path, staged: true, origPath: null }).then((d) => d.original),
  /** Quiet (no toast): decoration only. */
  lineStats: () => invoke<LineStat[]>('line_stats'),
  /** M14. Quiet (no toast): decoration only. Blames `content` (the editor's text) for `path`. */
  blameFile: (path: string, content: string) => invoke<BlameResult>('blame_file', { path, content }),
  // ---- M15 Git stash ----
  /** Quiet (no toast): menus/pickers handle errors themselves. */
  stashList: () => invoke<StashEntry[]>('stash_list'),
  stashPush: (mode: StashMode, paths: string[], message: string) => call<void>('stash_push', { mode, paths, message }),
  stashApply: (index: number, sha: string, pop: boolean) => call<void>('stash_apply', { index, sha, pop }),
  stashDrop: (index: number, sha: string) => call<void>('stash_drop', { index, sha }),
  stashShow: (sha: string) => call<Change[]>('stash_show', { sha }),
  stashDiffSides: (sha: string, path: string, origPath: string | null, untracked: boolean) =>
    call<DiffSides>('stash_diff_sides', { sha, path, origPath, untracked }),
  stage: (paths: string[]) => call<void>('stage', { paths }),
  unstage: (paths: string[]) => call<void>('unstage', { paths }),
  discard: (paths: string[]) => call<void>('discard', { paths }),
  /** Quiet: the commit box shows errors itself (and offers the per-repo identity fix). */
  commit: (message: string, stageAll: boolean, amend = false) => invoke<string>('commit', { message, stageAll, amend }),
  // ---- M18 Merge conflicts ----
  opAbort: () => call<void>('op_abort'),
  opContinue: () => call<string>('op_continue'),
  branches: () => call<Branch[]>('branches'),
  switchBranch: (name: string) => call<void>('switch_branch', { name }),
  pull: () => call<string>('pull'),
  push: () => call<string>('push'),
  search: (query: string, opts: SearchOpts) => call<SearchResult>('search', { query, opts }),
  /** M20: `from` = current file, `prefer` = files it imports the name from, `nearby` = every file it imports. */
  findDefinitions: (name: string, from: string | null, prefer: string[], nearby: string[]) =>
    call<DefHit[]>('find_definitions', { name, from, prefer, nearby }),
  openInTerminal: () => call<void>('open_in_terminal'),
  openInEditor: (path: string, line: number | null) => call<void>('open_in_editor', { path, line }),
  /** Quiet (no toast): the Markdown preview shows a broken-image placeholder instead. */
  readImage: (path: string) => invoke<string>('read_image', { path }),
  openUrl: (url: string) => call<void>('open_url', { url }),
  /** Opens another Glance window (same as File › New Window). */
  newWindow: () => invoke<void>('new_window_cmd'),

  // ---- M10 Light editing ----
  /** Quiet (no toast): callers handle `CONFLICT:` themselves. `expectedHash` null = overwrite/create. */
  writeFile: (path: string, content: string, expectedHash: string | null) =>
    invoke<WriteResult>('write_file', { path, content, expectedHash }),
  createFile: (path: string) => call<void>('create_file', { path }),
  createDir: (path: string) => call<void>('create_dir', { path }),
  renamePath: (from: string, to: string) => call<void>('rename_path', { from, to }),
  duplicatePath: (path: string) => call<string>('duplicate_path', { path }),
  deletePaths: (paths: string[]) => call<void>('delete_paths', { paths }),
  revealInFinder: (path: string) => call<void>('reveal_in_finder', { path }),
  setDirty: (dirty: boolean) => invoke<void>('set_dirty', { dirty }),
  confirmClose: () => call<void>('confirm_close'),
  confirmQuit: () => call<void>('confirm_quit'),

  // ---- M11 Built-in terminal ----
  /** Spawns `$SHELL -l` in the repo root; raw output bytes stream to `onData`. Returns the session id. */
  terminalSpawn: (cols: number, rows: number, onData: (bytes: Uint8Array) => void) => {
    const ch = new Channel<ArrayBuffer | number[]>();
    ch.onmessage = (m) => onData(m instanceof ArrayBuffer ? new Uint8Array(m) : Uint8Array.from(m));
    return call<number>('terminal_spawn', { cols, rows, onData: ch });
  },
  /** Quiet: keystrokes to a session that just exited shouldn't toast. */
  terminalWrite: (id: number, data: string) => invoke<void>('terminal_write', { id, data }),
  terminalResize: (id: number, cols: number, rows: number) => invoke<void>('terminal_resize', { id, cols, rows }),
  terminalKill: (id: number) => invoke<void>('terminal_kill', { id }),
  /** Ids (this window) whose foreground process isn't the shell. */
  terminalBusy: () => invoke<number[]>('terminal_busy'),

  // ---- 1.0 ----
  /** Newest first, paged. `path` = file history (follows renames). */
  gitLog: (path: string | null, skip: number, limit: number) => call<CommitInfo[]>('git_log', { path, skip, limit }),
  commitFiles: (sha: string) => call<Change[]>('commit_files', { sha }),
  commitDiffSides: (sha: string, path: string, origPath: string | null) =>
    call<DiffSides>('commit_diff_sides', { sha, path, origPath }),
  /** Full message; `sha` may be "HEAD" (Amend prefill). */
  commitMessage: (sha: string) => call<string>('commit_message', { sha }),
  /** Soft reset: the commit's changes stay staged. Resolves to its message. */
  undoLastCommit: () => call<string>('undo_last_commit'),
  /** Hunk / line staging: write `content` as the index version of `path`. */
  setIndexContent: (path: string, content: string) => call<void>('set_index_content', { path, content }),
  branchCreate: (name: string, start: string | null, checkout: boolean) => call<void>('branch_create', { name, start, checkout }),
  branchRename: (old: string, name: string) => call<void>('branch_rename', { old, new: name }),
  /** Quiet: the caller asks before forcing an unmerged delete. */
  branchDelete: (name: string, force: boolean) => invoke<void>('branch_delete', { name, force }),
  /** Quiet: used on window focus too, where failures (offline) must not toast. */
  fetch: () => invoke<string>('fetch'),
  gitIdentity: () => invoke<Identity>('git_identity'),
  /** Writes user.name / user.email to THIS repo's .git/config only. Never global. */
  setRepoIdentity: (name: string, email: string) => call<void>('set_repo_identity', { name, email }),
  settingsGet: () => invoke<Record<string, unknown>>('settings_get'),
  /** Merge top-level keys (null removes). Every window gets `settings-changed`. */
  settingsUpdate: (patch: Record<string, unknown>) => call<Record<string, unknown>>('settings_update', { patch }),
  settingsOpenFile: () => call<void>('settings_open_file'),
  openSettings: () => invoke<void>('open_settings_cmd'),
  integrationsStatus: () => invoke<Integrations>('integrations_status'),
  installCli: () => call<void>('install_cli'),
  installFinderAction: () => call<void>('install_finder_action'),
  /** Folder handed over by Finder / the `glance` command for this window (once), or null. */
  takeOpenPath: () => invoke<string | null>('take_open_path'),
  /** First run "Git found": e.g. "git version 2.45.1"; rejects with install advice. Quiet. */
  gitVersion: () => invoke<string>('git_version'),
  /** Clone into `parent`/<repo name>; resolves to the new folder. Quiet: the Clone sheet shows errors. */
  cloneRepo: (url: string, parent: string) => invoke<string>('clone_repo', { url, parent }),
};

/** 1.0 history row. `time` is unix seconds; `refs` like "HEAD -> main", "origin/main", "tag: v1". */
export interface CommitInfo {
  sha: string; short: string; parents: string[]; author: string; email: string;
  time: number; refs: string[]; subject: string;
}
/** What git will commit as in this repo; `scope` = 'local' | 'global' | 'system' | null. */
export interface Identity { name: string | null; email: string | null; scope: string | null }
export interface Integrations { cliInstalled: boolean; finderInstalled: boolean }
/** Git's error for a missing user.name / user.email. */
export const isMissingIdentity = (e: unknown) =>
  /please tell me who you are|empty ident|unable to auto-detect email/i.test(errText(e));

export const isConflict = (e: unknown) => errText(e).startsWith('CONFLICT:');

export function onCloseRequested(fn: () => void): Promise<UnlistenFn> {
  return listenHere('close-requested', () => fn());
}
/** 1.0: a folder handed to this window by Finder / the `glance` command. */
export function onOpenPath(fn: (path: string) => void): Promise<UnlistenFn> {
  return listenHere<string>('open-path', (ev) => fn(ev.payload));
}
export function onQuitRequested(fn: () => void): Promise<UnlistenFn> {
  return listenHere('quit-requested', () => fn());
}

export interface TerminalExit { id: number; code: number | null }
export function onTerminalExit(fn: (e: TerminalExit) => void): Promise<UnlistenFn> {
  return listenHere<TerminalExit>('terminal-exit', (ev) => fn(ev.payload));
}

/** The file watcher stopped (payload: reason). The UI shows "Live updates paused". */
export function onWatchPaused(fn: (reason: string) => void): Promise<UnlistenFn> {
  return listenHere<string>('watch-paused', (ev) => fn(ev.payload));
}

export function onRepoChanged(fn: (e: RepoChanged) => void): Promise<UnlistenFn> {
  return listenHere<RepoChanged>('repo-changed', (ev) => fn(ev.payload));
}

export function onBigProgress(fn: (e: BigProgress) => void): Promise<UnlistenFn> {
  return listenHere<BigProgress>('bigfile-progress', (ev) => fn(ev.payload));
}
export function onBigSearch(fn: (e: BigSearchBatch) => void): Promise<UnlistenFn> {
  return listenHere<BigSearchBatch>('bigfile-search', (ev) => fn(ev.payload));
}

export function onMenu(fn: (id: MenuId) => void): Promise<UnlistenFn> {
  return listenHere<string>('menu', (ev) => fn(ev.payload as MenuId));
}

export const ignore = () => {};
