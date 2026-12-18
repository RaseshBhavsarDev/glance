//! 1.0: "Committing as" — read the identity git will use for THIS repo, and (only after a
//! commit failed for a missing identity) set it in this repo's .git/config. Glance never reads
//! for editing, sets or prompts for a global identity.
use super::resolve::git;
use crate::types::Identity;
use std::path::Path;

fn get(root: &Path, key: &str) -> (Option<String>, Option<String>) {
    // --show-scope (git 2.26+) says where the value came from; fall back without it.
    if let Ok(o) = git(root).args(["config", "--show-scope", "--get", key]).output() {
        if o.status.success() {
            let s = o.stdout_str();
            let s = s.trim();
            if let Some((scope, val)) = s.split_once('\t') {
                return (Some(val.to_string()), Some(scope.to_string()));
            }
            return (Some(s.to_string()), None);
        }
        if o.code() == Some(1) {
            return (None, None);
        }
    }
    let v = git(root).args(["config", "--get", key]).run_string().ok().map(|s| s.trim().to_string());
    (v.filter(|s| !s.is_empty()), None)
}

pub fn identity(root: &Path) -> Result<Identity, String> {
    let (name, s1) = get(root, "user.name");
    let (email, s2) = get(root, "user.email");
    Ok(Identity { name, email, scope: s2.or(s1) })
}

/// True when git's error text means "no user.name / user.email".
pub fn is_missing_identity_error(msg: &str) -> bool {
    let m = msg.to_lowercase();
    m.contains("please tell me who you are") || m.contains("empty ident") || m.contains("unable to auto-detect email")
}

/// Writes user.name / user.email to this repo's .git/config only (`git config --local`).
pub fn set_repo_identity(root: &Path, name: &str, email: &str) -> Result<(), String> {
    let (name, email) = (name.trim(), email.trim());
    if name.is_empty() || email.is_empty() || name.contains('\n') || email.contains('\n') {
        return Err("Enter a name and an email.".into());
    }
    if !email.contains('@') {
        return Err("That email doesn't look right.".into());
    }
    git(root).args(["config", "--local", "user.name", name]).run()?;
    git(root).args(["config", "--local", "user.email", email]).run()?;
    Ok(())
}
