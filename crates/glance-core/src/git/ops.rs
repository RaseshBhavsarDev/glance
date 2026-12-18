//! stage / unstage / discard / commit.
use super::resolve::{git, has_commits, NETWORK_TIMEOUT};
use super::status::status;
use crate::fs::check_rel;
use crate::types::ChangeCode;
use std::collections::HashSet;
use std::path::Path;
use std::time::Duration;

fn validate(paths: &[String]) -> Result<(), String> {
    if paths.is_empty() {
        return Err("No files given.".into());
    }
    paths.iter().try_for_each(|p| check_rel(p))
}

pub fn stage(root: &Path, paths: &[String]) -> Result<(), String> {
    validate(paths)?;
    git(root).arg("add").paths(paths).run().map(|_| ())
}

pub fn unstage(root: &Path, paths: &[String]) -> Result<(), String> {
    validate(paths)?;
    if !has_commits(root) {
        return git(root).args(["rm", "--cached", "-r", "-f", "-q"]).paths(paths).run().map(|_| ());
    }
    // Unstaging a rename should also restore its original path in the index.
    let mut all: Vec<String> = paths.to_vec();
    if let Ok(st) = status(root) {
        let wanted: HashSet<&str> = paths.iter().map(String::as_str).collect();
        for c in &st.staged {
            if let (true, Some(o)) = (wanted.contains(c.path.as_str()), &c.orig_path) {
                if c.code == ChangeCode::R && !all.contains(o) {
                    all.push(o.clone());
                }
            }
        }
    }
    git(root).args(["restore", "--staged"]).paths(&all).run().map(|_| ())
}

/// Tracked → `git restore` (worktree from index). Untracked → system Trash.
pub fn discard(root: &Path, paths: &[String]) -> Result<(), String> {
    validate(paths)?;
    let st = status(root)?;
    let untracked: HashSet<&str> = st
        .unstaged
        .iter()
        .filter(|c| c.code == ChangeCode::U)
        .map(|c| c.path.as_str())
        .collect();
    // Only discard exactly what status reports as changed in the worktree, so a
    // stray "." / directory / unrelated path can never restore more than intended.
    let changed: HashSet<&str> = st.unstaged.iter().map(|c| c.path.as_str()).collect();
    if let Some(p) = paths.iter().find(|p| !changed.contains(p.as_str())) {
        return Err(format!("{p} has no changes to discard."));
    }
    let (u, t): (Vec<&String>, Vec<&String>) = paths.iter().partition(|p| untracked.contains(p.as_str()));
    if !t.is_empty() {
        git(root).arg("restore").paths(&t).run()?;
    }
    if !u.is_empty() {
        let root = root.canonicalize().map_err(|e| e.to_string())?;
        let mut abs = Vec::with_capacity(u.len());
        for p in &u {
            let a = root.join(p.as_str());
            // The item itself may be a symlink (trashing moves the link), but its
            // parent directory must really be inside the repo.
            let parent = a.parent().and_then(|d| d.canonicalize().ok());
            if !parent.is_some_and(|d| d.starts_with(&root)) {
                return Err(format!("Path escapes the repository: {p}"));
            }
            abs.push(a);
        }
        trash_paths(&abs)?;
    }
    Ok(())
}

pub(crate) fn trash_paths(abs: &[std::path::PathBuf]) -> Result<(), String> {
    #[allow(unused_mut)]
    let mut ctx = trash::TrashContext::default();
    #[cfg(target_os = "macos")]
    {
        // NSFileManager: no Finder automation permission prompt.
        use trash::macos::{DeleteMethod, TrashContextExtMacos};
        ctx.set_delete_method(DeleteMethod::NsFileManager);
    }
    ctx.delete_all(abs).map_err(|e| format!("Could not move to Trash: {e}"))
}

/// Commit with `message` (via stdin, multi-line safe). Returns the new short oid.
pub fn commit(root: &Path, message: &str, stage_all: bool) -> Result<String, String> {
    commit_with(root, message, stage_all, false)
}

/// 1.0: `amend` replaces the last commit (message + staged changes).
pub fn commit_with(root: &Path, message: &str, stage_all: bool, amend: bool) -> Result<String, String> {
    if amend && !has_commits(root) {
        return Err("There is no commit to amend yet.".into());
    }
    if message.trim().is_empty() {
        return Err("Commit message is empty.".into());
    }
    if stage_all {
        // M18: `add -A` would mark conflicted files resolved, markers and all.
        if status(root)?.unstaged.iter().any(|c| c.code == ChangeCode::Conflict) {
            return Err("Resolve the files with conflicts and stage them before committing.".into());
        }
        git(root).args(["add", "-A"]).run()?;
    }
    // Hooks may be slow; allow more than the local default.
    git(root)
        .args(if amend { &["commit", "--amend", "-F", "-"][..] } else { &["commit", "-F", "-"][..] })
        .stdin(message.as_bytes().to_vec())
        .timeout(NETWORK_TIMEOUT.max(Duration::from_secs(120)))
        .run()?;
    Ok(git(root).args(["rev-parse", "--short", "HEAD"]).run_string()?.trim().to_string())
}

/// 1.0 "Undo last commit": soft reset, so the commit's changes stay staged. Returns the undone
/// commit's message (to put back in the commit box). Refused during a merge/rebase.
pub fn undo_last_commit(root: &Path) -> Result<String, String> {
    if !has_commits(root) {
        return Err("There is no commit to undo.".into());
    }
    if super::op::detect(root, None).is_some() {
        return Err("Finish or abort the operation in progress first.".into());
    }
    let msg = git(root).args(["log", "-1", "--format=%B", "HEAD"]).run_string()?.trim_end().to_string();
    let has_parent = git(root).args(["rev-parse", "--verify", "--quiet", "HEAD^"]).output()?.status.success();
    if has_parent {
        git(root).args(["reset", "--soft", "HEAD^"]).run()?;
    } else {
        // First commit: drop the branch ref; the index keeps every file staged.
        git(root).args(["update-ref", "-d", "HEAD"]).run()?;
    }
    Ok(msg)
}

/// 1.0 hunk / line staging: put `content` into the index for `path` as is (the UI builds it by
/// applying or reverting the chosen lines). Keeps the index file mode; new files get the
/// worktree's executable bit.
pub fn set_index_content(root: &Path, path: &str, content: &str) -> Result<(), String> {
    check_rel(path)?;
    let ls = git(root).args(["ls-files", "-s", "--"]).arg(path).run_string()?;
    let mode = match ls.split_whitespace().next() {
        Some(m) if ls.lines().count() == 1 => m.to_string(),
        Some(_) => return Err(format!("{path} has unresolved conflicts.")),
        None => {
            #[cfg(unix)]
            {
                use std::os::unix::fs::PermissionsExt;
                let exec = std::fs::metadata(root.join(path)).map(|m| m.permissions().mode() & 0o111 != 0).unwrap_or(false);
                if exec { "100755".into() } else { "100644".into() }
            }
            #[cfg(not(unix))]
            {
                "100644".to_string()
            }
        }
    };
    if mode == "120000" || mode == "160000" {
        return Err("Line staging isn't available for links or submodules.".into());
    }
    let sha = git(root)
        .args(["hash-object", "-w", "--stdin"])
        .stdin(content.as_bytes().to_vec())
        .run_string()?
        .trim()
        .to_string();
    git(root)
        .args(["update-index", "--add", "--cacheinfo"])
        .arg(format!("{mode},{sha},{path}"))
        .run()
        .map(|_| ())
}
