//! List and switch branches.
use super::resolve::git;
use crate::types::Branch;
use std::path::Path;

pub fn branches(root: &Path) -> Result<Vec<Branch>, String> {
    let out = git(root)
        .args(["for-each-ref", "--format=%(HEAD)%09%(refname)", "refs/heads", "refs/remotes"])
        .run_string()?;
    Ok(parse(&out))
}

pub fn parse(out: &str) -> Vec<Branch> {
    let mut v = Vec::new();
    for line in out.lines() {
        let Some((head, refname)) = line.split_once('\t') else { continue };
        if let Some(n) = refname.strip_prefix("refs/heads/") {
            v.push(Branch { name: n.into(), current: head == "*", remote: false });
        } else if let Some(n) = refname.strip_prefix("refs/remotes/") {
            if n.ends_with("/HEAD") || !n.contains('/') {
                continue;
            }
            v.push(Branch { name: n.into(), current: false, remote: true });
        }
    }
    v
}

fn ref_exists(root: &Path, r: &str) -> bool {
    git(root)
        .args(["show-ref", "--verify", "--quiet", r])
        .output()
        .map(|o| o.status.success())
        .unwrap_or(false)
}

/// Switch to `name`. A remote name like `origin/x` switches to local `x`
/// (creating it to track the remote branch when it doesn't exist yet).
pub fn switch(root: &Path, name: &str) -> Result<(), String> {
    if name.is_empty() || name.starts_with('-') {
        return Err(format!("Invalid branch name: {name}"));
    }
    if ref_exists(root, &format!("refs/heads/{name}")) {
        return git(root).args(["switch", name]).run().map(|_| ());
    }
    if ref_exists(root, &format!("refs/remotes/{name}")) {
        let local = name.split_once('/').map(|(_, b)| b).unwrap_or(name);
        if ref_exists(root, &format!("refs/heads/{local}")) {
            return git(root).args(["switch", local]).run().map(|_| ());
        }
        return git(root).args(["switch", "--track", name]).run().map(|_| ());
    }
    git(root).args(["switch", name]).run().map(|_| ())
}

/// 1.0: refuses names git wouldn't accept (`git check-ref-format --branch`).
fn check_name(root: &Path, name: &str) -> Result<(), String> {
    let ok = !name.is_empty()
        && !name.starts_with('-')
        && git(root).args(["check-ref-format", "--branch", name]).output().map(|o| o.status.success()).unwrap_or(false);
    if ok { Ok(()) } else { Err(format!("\"{name}\" isn't a valid branch name.")) }
}

/// Create `name` from `start` (default: HEAD); switch to it when `checkout`.
pub fn create(root: &Path, name: &str, start: Option<&str>, checkout: bool) -> Result<(), String> {
    check_name(root, name)?;
    if ref_exists(root, &format!("refs/heads/{name}")) {
        return Err(format!("A branch named {name} already exists."));
    }
    let start = start.filter(|s| !s.is_empty());
    if let Some(s) = start {
        if s.starts_with('-') {
            return Err(format!("Invalid start point: {s}"));
        }
    }
    let mut cmd = if checkout { git(root).args(["switch", "-c", name]) } else { git(root).args(["branch", name]) };
    if let Some(s) = start {
        cmd = cmd.arg(s);
    }
    cmd.run().map(|_| ())
}

pub fn rename(root: &Path, old: &str, new: &str) -> Result<(), String> {
    check_name(root, new)?;
    if old.is_empty() || old.starts_with('-') || !ref_exists(root, &format!("refs/heads/{old}")) {
        return Err(format!("No local branch named {old}."));
    }
    git(root).args(["branch", "-m", old, new]).run().map(|_| ())
}

/// `force` deletes even when not merged (the UI asks first).
pub fn delete(root: &Path, name: &str, force: bool) -> Result<(), String> {
    if name.is_empty() || name.starts_with('-') || !ref_exists(root, &format!("refs/heads/{name}")) {
        return Err(format!("No local branch named {name}."));
    }
    git(root).args(["branch", if force { "-D" } else { "-d" }, name]).run().map(|_| ())
}
