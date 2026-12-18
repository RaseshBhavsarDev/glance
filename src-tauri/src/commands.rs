//! Thin #[tauri::command] wrappers. All git/fs work runs on a blocking thread.
use glance_core::git::{blame, branch, diff, numstat, op, ops, remote, stash, status as st};
use glance_core::watcher::WatchHandle;
use glance_core::{
    definition, edit, fs, recent, repo, search as gsearch, BlameResult, DefHit, Branch, Change, DiffSides, DirListing, Ignored, LineStat, ReadResult, RecentRepo, RepoInfo, SearchOpts,
    SearchResult, StashEntry, Status,
};
use std::path::PathBuf;
use std::collections::{HashMap, HashSet};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use glance_core::bigfile::{BigFile, BigLines, BigProgress, BigSearchOpts};
use tauri::{AppHandle, Emitter, Manager, State, WebviewWindow};
use tauri_plugin_dialog::DialogExt;

struct OpenRepo {
    root: PathBuf,
    _watcher: Option<WatchHandle>,
    /// Why live updates stopped (watcher failed to start or reported an error); None = fine.
    watch_error: Arc<Mutex<Option<String>>>,
}

/// Start the file watcher for `label`'s window. A failure is kept in `slot` (and later runtime
/// errors are too, with a `watch-paused` event) instead of blocking the repo from opening.
fn start_watcher(app: &AppHandle, label: &str, root: &std::path::Path, slot: &Arc<Mutex<Option<String>>>) -> Option<WatchHandle> {
    let emitter = app.clone();
    let target = label.to_string();
    let err_app = app.clone();
    let err_target = label.to_string();
    let err_slot = slot.clone();
    let res = glance_core::watcher::watch_with_errors(
        root,
        move |ev| {
            let _ = emitter.emit_to(target.as_str(), "repo-changed", ev);
        },
        move |e| {
            eprintln!("watcher: {e}");
            if let Ok(mut s) = err_slot.lock() {
                if s.is_none() {
                    *s = Some(e.clone());
                    let _ = err_app.emit_to(err_target.as_str(), "watch-paused", e);
                }
            }
        },
    );
    let (handle, err) = match res {
        Ok(h) => (Some(h), None),
        Err(e) => {
            eprintln!("watcher: {e}");
            (None, Some(e))
        }
    };
    if let Ok(mut s) = slot.lock() {
        *s = err;
    }
    handle
}

/// One open repo per window, keyed by window label.
#[derive(Default)]
pub struct AppState {
    repos: Mutex<HashMap<String, OpenRepo>>,
    /// Windows that have unsaved tabs (set by the UI via `set_dirty`).
    dirty: Mutex<HashSet<String>>,
    /// Windows whose close the UI has confirmed (`confirm_close`).
    close_allowed: Mutex<HashSet<String>>,
    quit_allowed: AtomicBool,
    /// M19 large files open in viewers: id → (window label, file).
    big: Mutex<HashMap<u64, (String, Arc<BigFile>)>>,
}

impl AppState {
    pub(crate) fn root(&self, window: &WebviewWindow) -> Result<PathBuf, String> {
        self.repos
            .lock()
            .map_err(|_| "Internal state error".to_string())?
            .get(window.label())
            .map(|r| r.root.clone())
            .ok_or_else(|| "No repository is open.".to_string())
    }

    /// 1.0: whether `label`'s window has a repository open (for Finder / CLI opens).
    #[cfg_attr(not(target_os = "macos"), allow(dead_code))]
    pub(crate) fn has_repo(&self, label: &str) -> bool {
        self.repos.lock().map(|m| m.contains_key(label)).unwrap_or(true)
    }

    /// Drop a closed window's repo (stops its watcher).
    pub fn forget(&self, label: &str) {
        if let Ok(mut m) = self.repos.lock() {
            m.remove(label);
        }
        if let Ok(mut d) = self.dirty.lock() {
            d.remove(label);
        }
        if let Ok(mut c) = self.close_allowed.lock() {
            c.remove(label);
        }
        if let Ok(mut b) = self.big.lock() {
            b.retain(|_, (l, f)| {
                if l == label {
                    f.close();
                }
                l != label
            });
        }
    }

    /// A large file opened by this window.
    fn big(&self, window: &WebviewWindow, id: u64) -> Result<Arc<BigFile>, String> {
        let m = self.big.lock().map_err(|_| "Internal state error".to_string())?;
        match m.get(&id) {
            Some((l, f)) if l == window.label() => Ok(f.clone()),
            _ => Err("This file is no longer open. Please reopen it.".into()),
        }
    }

    /// Should this window's close be held back for the unsaved-changes prompt?
    /// `busy`: the window has a terminal running something (M11).
    pub fn must_hold_close(&self, label: &str, busy: bool) -> bool {
        if self.quit_allowed.load(Ordering::SeqCst) {
            return false;
        }
        let dirty = self.dirty.lock().map(|d| d.contains(label)).unwrap_or(false);
        let allowed = self.close_allowed.lock().map(|c| c.contains(label)).unwrap_or(false);
        (dirty || busy) && !allowed
    }

    /// If quitting must be held back, the dirty or terminal-busy window to ask (first by label order).
    pub fn quit_blocker(&self, app: &AppHandle, busy: impl Fn(&str) -> bool) -> Option<String> {
        if self.quit_allowed.load(Ordering::SeqCst) {
            return None;
        }
        let d = self.dirty.lock().ok()?;
        let mut open: Vec<String> = app
            .webview_windows()
            .into_keys()
            .filter(|l| d.contains(l) || busy(l))
            .collect();
        open.sort();
        open.into_iter().next()
    }
}

type R<T> = Result<T, String>;

pub(crate) async fn blocking<T, F>(f: F) -> R<T>
where
    T: Send + 'static,
    F: FnOnce() -> R<T> + Send + 'static,
{
    tauri::async_runtime::spawn_blocking(f).await.map_err(|e| e.to_string())?
}

fn data_dir(app: &AppHandle) -> R<PathBuf> {
    app.path().app_data_dir().map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn pick_folder(app: AppHandle) -> R<Option<String>> {
    blocking(move || {
        Ok(app
            .dialog()
            .file()
            .set_title("Open Folder")
            .blocking_pick_folder()
            .and_then(|p| p.into_path().ok())
            .map(|p| p.to_string_lossy().into_owned()))
    })
    .await
}

#[tauri::command]
pub async fn open_repo(
    app: AppHandle,
    window: WebviewWindow,
    state: State<'_, AppState>,
    path: String,
) -> R<RepoInfo> {
    let app2 = app.clone();
    let label = window.label().to_string();
    let target = label.clone();
    let watch_error = Arc::new(Mutex::new(None));
    let slot = watch_error.clone();
    let (root, info, watcher) = blocking(move || {
        let (root, info) = repo::open(std::path::Path::new(&path))?;
        if let Ok(dir) = data_dir(&app2) {
            let _ = recent::add(&dir, &info.root, &info.name);
        }
        // A watcher failure shouldn't block opening the repo; the UI asks `watch_status`.
        let watcher = start_watcher(&app2, &target, &root, &slot);
        Ok((root, info, watcher))
    })
    .await?;
    let mut guard = state.repos.lock().map_err(|_| "Internal state error".to_string())?;
    guard.insert(label, OpenRepo { root, _watcher: watcher, watch_error }); // old watcher dropped → stopped
    drop(guard);
    let _ = window.set_title(&format!("{} — Glance", info.name));
    Ok(info)
}

/// Why live updates are paused for this window's folder, or None when the watcher is running.
#[tauri::command]
pub fn watch_status(window: WebviewWindow, state: State<'_, AppState>) -> R<Option<String>> {
    let m = state.repos.lock().map_err(|_| "Internal state error".to_string())?;
    Ok(m.get(window.label()).and_then(|r| r.watch_error.lock().ok().and_then(|e| e.clone())))
}

/// "Live updates paused" → click: start the watcher again. Err = still not watching (reason).
#[tauri::command]
pub async fn restart_watcher(app: AppHandle, window: WebviewWindow, state: State<'_, AppState>) -> R<()> {
    let root = state.root(&window)?;
    let label = window.label().to_string();
    let slot = Arc::new(Mutex::new(None));
    let (s2, l2) = (slot.clone(), label.clone());
    let watcher = blocking(move || Ok(start_watcher(&app, &l2, &root, &s2))).await?;
    let err = slot.lock().ok().and_then(|e| e.clone());
    let mut m = state.repos.lock().map_err(|_| "Internal state error".to_string())?;
    if let Some(r) = m.get_mut(&label) {
        r._watcher = watcher; // old one dropped → stopped
        r.watch_error = slot;
    }
    match err {
        Some(e) => Err(format!("Live updates are still paused: {e}")),
        None => Ok(()),
    }
}

#[tauri::command]
pub async fn recent_repos(app: AppHandle) -> R<Vec<RecentRepo>> {
    blocking(move || Ok(recent::load(&data_dir(&app)?))).await
}

/// `git init` the open plain folder (M12). The UI re-opens the folder afterwards.
#[tauri::command]
pub async fn init_repo(window: WebviewWindow, state: State<'_, AppState>) -> R<()> {
    let root = state.root(&window)?;
    blocking(move || repo::init(&root)).await
}

#[tauri::command]
pub async fn list_files(window: WebviewWindow, state: State<'_, AppState>) -> R<Vec<String>> {
    let root = state.root(&window)?;
    blocking(move || fs::list_files(&root)).await
}

/// Git-ignored files/folders for the Files tree (shown dimmed).
#[tauri::command]
pub async fn list_ignored(window: WebviewWindow, state: State<'_, AppState>) -> R<Ignored> {
    let root = state.root(&window)?;
    blocking(move || fs::list_ignored(&root)).await
}

/// Direct children of one folder, for expanding an ignored folder like `node_modules`.
#[tauri::command]
pub async fn list_dir(window: WebviewWindow, state: State<'_, AppState>, path: String) -> R<DirListing> {
    let root = state.root(&window)?;
    blocking(move || fs::list_dir(&root, &path)).await
}

#[tauri::command]
pub async fn read_file(window: WebviewWindow, state: State<'_, AppState>, path: String) -> R<ReadResult> {
    let root = state.root(&window)?;
    blocking(move || fs::read_file(&root, &path)).await
}

/// M19: open a large text file in the viewer. Indexing runs in the background and reports
/// `bigfile-progress` events to the calling window.
#[tauri::command]
pub async fn big_open(app: AppHandle, window: WebviewWindow, state: State<'_, AppState>, path: String) -> R<BigProgress> {
    let root = state.root(&window)?;
    let label = window.label().to_string();
    let l2 = label.clone();
    let bf = blocking(move || {
        let abs = fs::resolve_inside(&root, &path)?.ok_or_else(|| format!("{path} does not exist."))?;
        BigFile::open(&abs, move |p| {
            let _ = app.emit_to(l2.as_str(), "bigfile-progress", p);
        })
    })
    .await?;
    let p = bf.progress();
    state.big.lock().map_err(|_| "Internal state error".to_string())?.insert(bf.id, (label, Arc::new(bf)));
    Ok(p)
}

#[tauri::command]
pub async fn big_lines(window: WebviewWindow, state: State<'_, AppState>, id: u64, start: u64, count: u64) -> R<BigLines> {
    let bf = state.big(&window, id)?;
    blocking(move || bf.lines(start, count)).await
}

/// Search the whole file; hits stream as `bigfile-search` events carrying `token` as `searchId`.
/// Resolves when the search finishes or is superseded.
#[tauri::command]
pub async fn big_search(
    app: AppHandle, window: WebviewWindow, state: State<'_, AppState>,
    id: u64, query: String, opts: BigSearchOpts, token: u64,
) -> R<()> {
    let bf = state.big(&window, id)?;
    let label = window.label().to_string();
    blocking(move || {
        bf.search(&query, opts, |mut b| {
            b.search_id = token;
            let _ = app.emit_to(label.as_str(), "bigfile-search", b);
        })
        .map(|_| ())
    })
    .await
}

#[tauri::command]
pub fn big_search_cancel(window: WebviewWindow, state: State<'_, AppState>, id: u64) -> R<()> {
    state.big(&window, id)?.cancel_search();
    Ok(())
}

/// The file changed on disk: index new lines, or start over if it shrank or was replaced.
#[tauri::command]
pub fn big_refresh(window: WebviewWindow, state: State<'_, AppState>, id: u64) -> R<()> {
    state.big(&window, id)?.refresh();
    Ok(())
}

#[tauri::command]
pub fn big_close(window: WebviewWindow, state: State<'_, AppState>, id: u64) -> R<()> {
    let mut m = state.big.lock().map_err(|_| "Internal state error".to_string())?;
    if m.get(&id).is_some_and(|(l, _)| l == window.label()) {
        if let Some((_, f)) = m.remove(&id) {
            f.close(); // stops the indexer and any search still running
        }
    }
    Ok(())
}

#[tauri::command]
pub async fn status(window: WebviewWindow, state: State<'_, AppState>) -> R<Status> {
    let root = state.root(&window)?;
    blocking(move || st::status(&root)).await
}

/// Added/removed line counts per changed file (M12 Changes cards).
#[tauri::command]
pub async fn line_stats(window: WebviewWindow, state: State<'_, AppState>) -> R<Vec<LineStat>> {
    let root = state.root(&window)?;
    blocking(move || numstat::line_stats(&root)).await
}

/// M14: blame of the editor's current text (`content`) for `path`.
#[tauri::command]
pub async fn blame_file(window: WebviewWindow, state: State<'_, AppState>, path: String, content: String) -> R<BlameResult> {
    let root = state.root(&window)?;
    blocking(move || blame::blame(&root, &path, &content)).await
}

/// M15 git stash. See CONTRACT.md "M15 additions".
#[tauri::command]
pub async fn stash_list(window: WebviewWindow, state: State<'_, AppState>) -> R<Vec<StashEntry>> {
    let root = state.root(&window)?;
    blocking(move || stash::list(&root)).await
}

#[tauri::command]
pub async fn stash_push(
    window: WebviewWindow,
    state: State<'_, AppState>,
    mode: String,
    paths: Vec<String>,
    message: String,
) -> R<()> {
    let root = state.root(&window)?;
    let mode = stash::PushMode::parse(&mode)?;
    blocking(move || stash::push(&root, mode, &paths, &message)).await
}

#[tauri::command]
pub async fn stash_apply(window: WebviewWindow, state: State<'_, AppState>, index: u32, sha: String, pop: bool) -> R<()> {
    let root = state.root(&window)?;
    blocking(move || stash::apply(&root, index, &sha, pop)).await
}

#[tauri::command]
pub async fn stash_drop(window: WebviewWindow, state: State<'_, AppState>, index: u32, sha: String) -> R<()> {
    let root = state.root(&window)?;
    blocking(move || stash::drop(&root, index, &sha)).await
}

#[tauri::command]
pub async fn stash_show(window: WebviewWindow, state: State<'_, AppState>, sha: String) -> R<Vec<Change>> {
    let root = state.root(&window)?;
    blocking(move || stash::show(&root, &sha)).await
}

#[tauri::command]
pub async fn stash_diff_sides(
    window: WebviewWindow,
    state: State<'_, AppState>,
    sha: String,
    path: String,
    orig_path: Option<String>,
    untracked: bool,
) -> R<DiffSides> {
    let root = state.root(&window)?;
    blocking(move || stash::diff_sides(&root, &sha, &path, orig_path.as_deref(), untracked)).await
}

#[tauri::command]
pub async fn diff_sides(
    window: WebviewWindow,
    state: State<'_, AppState>,
    path: String,
    staged: bool,
    orig_path: Option<String>,
) -> R<DiffSides> {
    let root = state.root(&window)?;
    blocking(move || diff::diff_sides(&root, &path, staged, orig_path.as_deref())).await
}

#[tauri::command]
pub async fn stage(window: WebviewWindow, state: State<'_, AppState>, paths: Vec<String>) -> R<()> {
    let root = state.root(&window)?;
    blocking(move || ops::stage(&root, &paths)).await
}

#[tauri::command]
pub async fn unstage(window: WebviewWindow, state: State<'_, AppState>, paths: Vec<String>) -> R<()> {
    let root = state.root(&window)?;
    blocking(move || ops::unstage(&root, &paths)).await
}

#[tauri::command]
pub async fn discard(window: WebviewWindow, state: State<'_, AppState>, paths: Vec<String>) -> R<()> {
    let root = state.root(&window)?;
    blocking(move || ops::discard(&root, &paths)).await
}

#[tauri::command]
pub async fn commit(window: WebviewWindow, state: State<'_, AppState>, message: String, stage_all: bool, amend: Option<bool>) -> R<String> {
    let root = state.root(&window)?;
    blocking(move || ops::commit_with(&root, &message, stage_all, amend.unwrap_or(false))).await
}

/// M18: abort the merge / rebase / cherry-pick / revert in progress.
#[tauri::command]
pub async fn op_abort(window: WebviewWindow, state: State<'_, AppState>) -> R<()> {
    let root = state.root(&window)?;
    blocking(move || op::abort(&root)).await
}

/// M18: `git rebase --continue` (no editor). Returns git's output.
#[tauri::command]
pub async fn op_continue(window: WebviewWindow, state: State<'_, AppState>) -> R<String> {
    let root = state.root(&window)?;
    blocking(move || op::continue_op(&root)).await
}

#[tauri::command]
pub async fn branches(window: WebviewWindow, state: State<'_, AppState>) -> R<Vec<Branch>> {
    let root = state.root(&window)?;
    blocking(move || branch::branches(&root)).await
}

#[tauri::command]
pub async fn switch_branch(window: WebviewWindow, state: State<'_, AppState>, name: String) -> R<()> {
    let root = state.root(&window)?;
    blocking(move || branch::switch(&root, &name)).await
}

#[tauri::command]
pub async fn pull(window: WebviewWindow, state: State<'_, AppState>) -> R<String> {
    let root = state.root(&window)?;
    blocking(move || remote::pull(&root)).await
}

#[tauri::command]
pub async fn push(window: WebviewWindow, state: State<'_, AppState>) -> R<String> {
    let root = state.root(&window)?;
    blocking(move || remote::push(&root)).await
}

#[tauri::command]
pub async fn search(window: WebviewWindow, state: State<'_, AppState>, query: String, opts: SearchOpts) -> R<SearchResult> {
    let root = state.root(&window)?;
    blocking(move || gsearch::search(&root, &query, opts)).await
}

/// Go to Definition (M20). Paths are repo-relative: the current file, files it imports the name from,
/// and every file it imports.
#[tauri::command]
pub async fn find_definitions(
    window: WebviewWindow,
    state: State<'_, AppState>,
    name: String,
    from: Option<String>,
    prefer: Vec<String>,
    nearby: Vec<String>,
) -> R<Vec<DefHit>> {
    let root = state.root(&window)?;
    blocking(move || definition::find_definitions(&root, &name, from.as_deref(), &prefer, &nearby)).await
}

#[tauri::command]
pub async fn open_in_editor(window: WebviewWindow, state: State<'_, AppState>, path: String, line: Option<u32>) -> R<()> {
    let root = state.root(&window)?;
    blocking(move || {
        let abs = fs::resolve_inside(&root, &path)?.ok_or_else(|| format!("{path} does not exist"))?;
        open_external(&abs, line)
    })
    .await
}

/// Repo image as a `data:` URL (Markdown preview). Guarded: inside repo, image type, ≤ 10 MB.
#[tauri::command]
pub async fn read_image(window: WebviewWindow, state: State<'_, AppState>, path: String) -> R<String> {
    let root = state.root(&window)?;
    blocking(move || glance_core::media::read_image(&root, &path)).await
}

/// Open an http(s) URL in the default browser. Never a shell; other schemes rejected.
#[tauri::command]
pub async fn open_url(url: String) -> R<()> {
    blocking(move || {
        let url = glance_core::media::validate_url(&url)?.to_string();
        #[cfg(target_os = "macos")]
        let ok = run_ok(std::process::Command::new("/usr/bin/open").arg(&url));
        #[cfg(not(target_os = "macos"))]
        let ok = run_ok(std::process::Command::new("xdg-open").arg(&url));
        if ok { Ok(()) } else { Err(format!("Could not open {url}")) }
    })
    .await
}

/// Open macOS Terminal in the repo root (a directory, so nothing is executed).
#[tauri::command]
pub async fn open_in_terminal(window: WebviewWindow, state: State<'_, AppState>) -> R<()> {
    let root = state.root(&window)?;
    blocking(move || {
        #[cfg(target_os = "macos")]
        let ok = run_ok(std::process::Command::new("/usr/bin/open").args(["-a", "Terminal"]).arg(&root));
        #[cfg(not(target_os = "macos"))]
        let ok = run_ok(std::process::Command::new("x-terminal-emulator").current_dir(&root));
        if ok { Ok(()) } else { Err("Could not open Terminal.".to_string()) }
    })
    .await
}

pub(crate) fn run_ok(cmd: &mut std::process::Command) -> bool {
    cmd.stdin(std::process::Stdio::null())
        .stdout(std::process::Stdio::null())
        .stderr(std::process::Stdio::null())
        .status()
        .map(|s| s.success())
        .unwrap_or(false)
}

#[cfg(target_os = "macos")]
fn open_external(abs: &std::path::Path, line: Option<u32>) -> R<()> {
    use std::process::Command;
    // With a line: Cursor's URL handler jumps straight to it.
    if let Some(l) = line {
        let url = format!("cursor://file{}:{}", percent_encode(&abs.to_string_lossy()), l);
        if run_ok(Command::new("/usr/bin/open").arg(&url)) {
            return Ok(());
        }
    }
    if run_ok(Command::new("/usr/bin/open").args(["-a", "Cursor"]).arg(abs)) {
        return Ok(());
    }
    // Never plain `open <file>`: for .app/.command/.terminal/.webloc etc. that
    // launches/executes repo content. Reveal in Finder instead.
    if run_ok(Command::new("/usr/bin/open").arg("-R").arg(abs)) {
        return Ok(());
    }
    Err(format!("Could not open {}", abs.display()))
}

#[cfg(not(target_os = "macos"))]
fn open_external(abs: &std::path::Path, _line: Option<u32>) -> R<()> {
    if run_ok(std::process::Command::new("xdg-open").arg(abs)) {
        Ok(())
    } else {
        Err(format!("Could not open {}", abs.display()))
    }
}

#[cfg(target_os = "macos")]
fn percent_encode(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    for b in s.bytes() {
        if b.is_ascii_alphanumeric() || b"/-_.~".contains(&b) {
            out.push(b as char);
        } else {
            out.push_str(&format!("%{b:02X}"));
        }
    }
    out
}

// ---- M10 light editing ----

#[tauri::command]
pub async fn write_file(
    window: WebviewWindow,
    state: State<'_, AppState>,
    path: String,
    content: String,
    expected_hash: Option<String>,
) -> R<WriteResult> {
    let root = state.root(&window)?;
    blocking(move || {
        let hash = edit::write_file(&root, &path, &content, expected_hash.as_deref())?;
        Ok(WriteResult { hash })
    })
    .await
}

#[derive(serde::Serialize)]
pub struct WriteResult {
    hash: String,
}

#[tauri::command]
pub async fn create_file(window: WebviewWindow, state: State<'_, AppState>, path: String) -> R<()> {
    let root = state.root(&window)?;
    blocking(move || edit::create_file(&root, &path)).await
}

#[tauri::command]
pub async fn create_dir(window: WebviewWindow, state: State<'_, AppState>, path: String) -> R<()> {
    let root = state.root(&window)?;
    blocking(move || edit::create_dir(&root, &path)).await
}

#[tauri::command]
pub async fn rename_path(window: WebviewWindow, state: State<'_, AppState>, from: String, to: String) -> R<()> {
    let root = state.root(&window)?;
    blocking(move || edit::rename_path(&root, &from, &to)).await
}

#[tauri::command]
pub async fn duplicate_path(window: WebviewWindow, state: State<'_, AppState>, path: String) -> R<String> {
    let root = state.root(&window)?;
    blocking(move || edit::duplicate_path(&root, &path)).await
}

#[tauri::command]
pub async fn delete_paths(window: WebviewWindow, state: State<'_, AppState>, paths: Vec<String>) -> R<()> {
    let root = state.root(&window)?;
    blocking(move || edit::delete_paths(&root, &paths)).await
}

#[tauri::command]
pub async fn reveal_in_finder(window: WebviewWindow, state: State<'_, AppState>, path: String) -> R<()> {
    let root = state.root(&window)?;
    blocking(move || {
        // "." or "" = the repo root itself.
        let abs = if path == "." || path.is_empty() { root.clone() } else { edit::existing(&root, &path)? };
        #[cfg(target_os = "macos")]
        let ok = run_ok(std::process::Command::new("/usr/bin/open").arg("-R").arg(&abs));
        #[cfg(not(target_os = "macos"))]
        let ok = run_ok(std::process::Command::new("xdg-open").arg(abs.parent().unwrap_or(&abs)));
        if ok { Ok(()) } else { Err(format!("Could not reveal {path}")) }
    })
    .await
}

#[tauri::command]
pub fn set_dirty(window: WebviewWindow, state: State<'_, AppState>, dirty: bool) -> R<()> {
    let mut d = state.dirty.lock().map_err(|_| "Internal state error".to_string())?;
    if dirty {
        d.insert(window.label().to_string());
    } else {
        d.remove(window.label());
    }
    Ok(())
}

#[tauri::command]
pub fn confirm_close(window: WebviewWindow, state: State<'_, AppState>) -> R<()> {
    state
        .close_allowed
        .lock()
        .map_err(|_| "Internal state error".to_string())?
        .insert(window.label().to_string());
    window.close().map_err(|e| e.to_string())
}

#[tauri::command]
pub fn confirm_quit(app: AppHandle, state: State<'_, AppState>) -> R<()> {
    state.quit_allowed.store(true, Ordering::SeqCst);
    app.exit(0);
    Ok(())
}
