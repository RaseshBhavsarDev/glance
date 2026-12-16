//! Debounced recursive file watcher that reports `RepoChanged` batches.
use crate::types::RepoChanged;
use notify::{EventKind, RecursiveMode};
use notify_debouncer_full::{new_debouncer_opt, DebounceEventResult, NoCache};
use std::collections::BTreeSet;
use std::path::{Component, Path, PathBuf};
use std::time::Duration;

const DEBOUNCE: Duration = Duration::from_millis(150);
const IGNORED_DIRS: &[&str] = &["node_modules", "target", "dist", "build", ".next"];

/// Stops watching when dropped.
pub struct WatchHandle {
    _debouncer: Box<dyn Send>,
}

pub fn watch<F>(root: &Path, on_change: F) -> Result<WatchHandle, String>
where
    F: Fn(RepoChanged) + Send + 'static,
{
    watch_with_errors(root, on_change, |_| {})
}

/// Like [`watch`], and `on_error` hears when the OS watcher reports a problem after it started
/// (for example macOS dropped events), so the UI can say live updates paused.
pub fn watch_with_errors<F, E>(root: &Path, on_change: F, on_error: E) -> Result<WatchHandle, String>
where
    F: Fn(RepoChanged) + Send + 'static,
    E: Fn(String) + Send + 'static,
{
    let root: PathBuf = root.canonicalize().map_err(|e| e.to_string())?;
    let r2 = root.clone();
    // NoCache: the default macOS FileIdMap walks the whole tree up front (following
    // symlinks, into node_modules/target) and re-walks on every directory create —
    // unbounded CPU/memory on big repos, or the whole disk via a symlink to `/`.
    let handler = move |res: DebounceEventResult| {
        let events = match res {
            Ok(events) => events,
            Err(errs) => {
                if let Some(e) = errs.first() {
                    on_error(e.to_string());
                }
                return;
            }
        };
        let mut ev = RepoChanged::default();
        let mut paths = BTreeSet::new();
        for e in events {
            let structural = matches!(
                e.event.kind,
                EventKind::Create(_) | EventKind::Remove(_) | EventKind::Modify(notify::event::ModifyKind::Name(_))
            );
            for p in &e.event.paths {
                match classify(&r2, p) {
                    Kind::Ignore => {}
                    Kind::Git => ev.git_changed = true,
                    Kind::Tree(rel) => {
                        if structural || !p.exists() {
                            ev.tree_changed = true;
                        }
                        paths.insert(rel);
                    }
                }
            }
        }
        if paths.is_empty() && !ev.git_changed {
            return;
        }
        ev.paths = paths.into_iter().collect();
        on_change(ev);
    };
    let mut debouncer = new_debouncer_opt::<_, notify::RecommendedWatcher, NoCache>(
        DEBOUNCE,
        None,
        handler,
        NoCache,
        notify::Config::default(),
    )
    .map_err(|e| format!("Could not start file watcher: {e}"))?;
    debouncer
        .watch(&root, RecursiveMode::Recursive)
        .map_err(|e| format!("Could not watch {}: {e}", root.display()))?;
    Ok(WatchHandle { _debouncer: Box::new(debouncer) })
}

#[derive(Debug, PartialEq)]
enum Kind {
    Ignore,
    Git,
    Tree(String),
}

/// Top-level `.git` files whose change means status changed. M18: operation markers too.
const GIT_TOP: &[&str] = &["HEAD", "index", "MERGE_HEAD", "CHERRY_PICK_HEAD", "REVERT_HEAD", "REBASE_HEAD"];

fn classify(root: &Path, p: &Path) -> Kind {
    let Ok(rel) = p.strip_prefix(root) else { return Kind::Ignore };
    let parts: Vec<String> = rel
        .components()
        .filter_map(|c| match c {
            Component::Normal(s) => Some(s.to_string_lossy().into_owned()),
            _ => None,
        })
        .collect();
    if parts.is_empty() {
        return Kind::Ignore;
    }
    if parts[0] == ".git" {
        let interesting = parts.len() == 2 && GIT_TOP.contains(&parts[1].as_str())
            || parts.len() >= 3 && parts[1] == "refs" && !parts.last().unwrap().ends_with(".lock");
        return if interesting { Kind::Git } else { Kind::Ignore };
    }
    if parts[..parts.len()].iter().any(|s| IGNORED_DIRS.contains(&s.as_str()) || s == ".git") {
        return Kind::Ignore;
    }
    Kind::Tree(parts.join("/"))
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn classify_paths() {
        let r = Path::new("/r");
        assert_eq!(classify(r, Path::new("/r/src/a.rs")), Kind::Tree("src/a.rs".into()));
        assert_eq!(classify(r, Path::new("/r/node_modules/x/y.js")), Kind::Ignore);
        assert_eq!(classify(r, Path::new("/r/web/dist/x.js")), Kind::Ignore);
        assert_eq!(classify(r, Path::new("/r/.git/HEAD")), Kind::Git);
        assert_eq!(classify(r, Path::new("/r/.git/index")), Kind::Git);
        assert_eq!(classify(r, Path::new("/r/.git/index.lock")), Kind::Ignore);
        assert_eq!(classify(r, Path::new("/r/.git/refs/heads/main")), Kind::Git);
        assert_eq!(classify(r, Path::new("/r/.git/objects/ab/cd")), Kind::Ignore);
        assert_eq!(classify(r, Path::new("/r/.git")), Kind::Ignore);
        assert_eq!(classify(r, Path::new("/other/x")), Kind::Ignore);
    }
}
