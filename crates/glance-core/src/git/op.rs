//! M18: merge / rebase / cherry-pick / revert in progress: detect, abort, continue (rebase).
use super::resolve::git;
use super::status::status;
use crate::types::{ChangeCode, OpKind, RepoOp};
use std::path::{Path, PathBuf};

/// The repo's git dir (`.git`, or the worktree's own dir for linked worktrees).
fn git_dir(root: &Path) -> Option<PathBuf> {
    let d = root.join(".git");
    if d.is_dir() {
        return Some(d);
    }
    let out = git(root).args(["rev-parse", "--absolute-git-dir"]).run_string().ok()?;
    let p = PathBuf::from(out.trim());
    p.is_dir().then_some(p)
}

fn read_trim(p: &Path) -> Option<String> {
    let s = std::fs::read_to_string(p).ok()?;
    let s = s.trim();
    (!s.is_empty()).then(|| s.to_string())
}

/// MERGE_MSG without git's `#` comment lines.
fn prepared_message(gd: &Path) -> Option<String> {
    let raw = std::fs::read_to_string(gd.join("MERGE_MSG")).ok()?;
    let kept: Vec<&str> = raw.lines().filter(|l| !l.starts_with('#')).map(|l| l.trim_end()).collect();
    let msg = kept.join("\n").trim().to_string();
    (!msg.is_empty()).then_some(msg)
}

/// "Merge branch 'feature/x' into main" → "feature/x".
fn merged_name(msg: &str) -> Option<String> {
    let first = msg.lines().next()?;
    let rest = first
        .strip_prefix("Merge remote-tracking branch '")
        .or_else(|| first.strip_prefix("Merge branch '"))
        .or_else(|| first.strip_prefix("Merge tag '"))
        .or_else(|| first.strip_prefix("Merge commit '"))?;
    rest.split('\'').next().filter(|s| !s.is_empty()).map(str::to_string)
}

fn short(root: &Path, rev: &str) -> Option<String> {
    git(root).args(["rev-parse", "--short", rev]).run_string().ok().map(|s| s.trim().to_string())
}

/// "abc1234 subject" of a commit.
fn one_line(root: &Path, rev: &str) -> Option<String> {
    let s = git(root).args(["log", "-1", "--format=%h %s", rev]).run_string().ok()?;
    let s = s.trim();
    (!s.is_empty()).then(|| s.to_string())
}

/// A branch name pointing at `sha`, else its short sha.
fn name_of(root: &Path, sha: &str) -> Option<String> {
    let names = git(root)
        .args(["branch", "-a", "--points-at", sha, "--format=%(refname:short)"])
        .run_string()
        .unwrap_or_default();
    names
        .lines()
        .map(str::trim)
        .find(|n| !n.is_empty() && !n.starts_with('('))
        .map(str::to_string)
        .or_else(|| short(root, sha))
}

/// What is in progress, if anything. `branch` = current branch from status (None when detached).
pub fn detect(root: &Path, branch: Option<&str>) -> Option<RepoOp> {
    let gd = git_dir(root)?;
    for dir in ["rebase-merge", "rebase-apply"] {
        let d = gd.join(dir);
        if !d.is_dir() {
            continue;
        }
        if d.join("applying").exists() {
            return None; // `git am`, not a rebase: left to the terminal
        }
        let current = read_trim(&d.join("head-name")).map(|h| h.trim_start_matches("refs/heads/").to_string());
        let incoming = read_trim(&d.join("onto")).and_then(|o| name_of(root, &o));
        return Some(RepoOp { kind: OpKind::Rebase, incoming, current, message: None });
    }
    let current = branch.map(str::to_string).or_else(|| short(root, "HEAD"));
    if let Some(sha) = read_trim(&gd.join("MERGE_HEAD")) {
        let message = prepared_message(&gd);
        let incoming = message.as_deref().and_then(merged_name).or_else(|| name_of(root, &sha));
        return Some(RepoOp { kind: OpKind::Merge, incoming, current, message });
    }
    for (file, kind) in [("CHERRY_PICK_HEAD", OpKind::CherryPick), ("REVERT_HEAD", OpKind::Revert)] {
        if let Some(sha) = read_trim(&gd.join(file)) {
            return Some(RepoOp { kind, incoming: one_line(root, &sha), current, message: prepared_message(&gd) });
        }
    }
    None
}

fn verb(kind: OpKind) -> &'static str {
    match kind {
        OpKind::Merge => "merge",
        OpKind::Rebase => "rebase",
        OpKind::CherryPick => "cherry-pick",
        OpKind::Revert => "revert",
    }
}

/// `git <merge|rebase|cherry-pick|revert> --abort` for whatever is in progress.
pub fn abort(root: &Path) -> Result<(), String> {
    let st = status(root)?;
    let op = st.op.ok_or("Nothing to abort: no merge, rebase or cherry-pick is in progress.")?;
    git(root).args([verb(op.kind), "--abort"]).run()?;
    Ok(())
}

/// `git rebase --continue` (rebase only; merges, cherry-picks and reverts finish with Commit).
/// Keeps each commit's own message (no editor). Returns git's output.
pub fn continue_op(root: &Path) -> Result<String, String> {
    let st = status(root)?;
    match st.op.map(|o| o.kind) {
        Some(OpKind::Rebase) => {}
        Some(_) => return Err("Commit to finish this operation.".into()),
        None => return Err("No rebase is in progress.".into()),
    }
    if st.unstaged.iter().any(|c| c.code == ChangeCode::Conflict) {
        return Err("Resolve the files with conflicts and stage them first.".into());
    }
    git(root)
        .args(["rebase", "--continue"])
        .env("GIT_EDITOR", "true")
        .timeout(std::time::Duration::from_secs(120))
        .run_combined()
}

#[cfg(test)]
mod tests {
    use super::merged_name;

    #[test]
    fn merged_branch_names() {
        assert_eq!(merged_name("Merge branch 'feature/x'").as_deref(), Some("feature/x"));
        assert_eq!(merged_name("Merge branch 'a' into main\n\nbody").as_deref(), Some("a"));
        assert_eq!(merged_name("Merge remote-tracking branch 'origin/dev'").as_deref(), Some("origin/dev"));
        assert_eq!(merged_name("Merge commit 'abc123'").as_deref(), Some("abc123"));
        assert_eq!(merged_name("Something else"), None);
    }
}
