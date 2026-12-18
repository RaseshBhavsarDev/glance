//! pull / push (network timeout, no prompts).
use super::resolve::git;
use std::path::Path;

pub fn pull(root: &Path) -> Result<String, String> {
    let s = git(root).args(["pull", "--ff-only"]).network().run_combined()?;
    Ok(if s.is_empty() { "Already up to date.".into() } else { s })
}

pub fn has_upstream(root: &Path) -> bool {
    git(root)
        .args(["rev-parse", "--abbrev-ref", "--symbolic-full-name", "@{u}"])
        .output()
        .map(|o| o.status.success())
        .unwrap_or(false)
}

pub fn push(root: &Path) -> Result<String, String> {
    let cmd = if has_upstream(root) {
        git(root).arg("push")
    } else {
        git(root).args(["push", "-u", "origin", "HEAD"])
    };
    let s = cmd.network().run_combined()?;
    Ok(if s.is_empty() { "Pushed.".into() } else { s })
}

/// 1.0: `git fetch --prune` of every remote, so ahead/behind counts are true. No prompts.
pub fn fetch(root: &Path) -> Result<String, String> {
    let has_remote = git(root).arg("remote").run_string().map(|s| !s.trim().is_empty()).unwrap_or(false);
    if !has_remote {
        return Ok(String::new());
    }
    git(root).args(["fetch", "--all", "--prune", "--quiet"]).network().run_combined()
}
