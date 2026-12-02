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
