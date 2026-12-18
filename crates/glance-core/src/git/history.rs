//! 1.0: commit history (paged `git log`), file history, one commit's files and diff sides.
use super::diff::read_rev;
use super::resolve::{git, has_commits};
use crate::types::{Change, ChangeCode, CommitInfo, DiffSides, ReadResult};
use std::path::Path;

const SEP: char = '\u{1f}';

/// Commits newest first, `limit` at a time from `skip`. `path` = file history (follows renames).
pub fn log(root: &Path, path: Option<&str>, skip: usize, limit: usize) -> Result<Vec<CommitInfo>, String> {
    if !has_commits(root) {
        return Ok(Vec::new());
    }
    let mut cmd = git(root).args([
        "log".to_string(),
        format!("--skip={skip}"),
        format!("--max-count={}", limit.clamp(1, 500)),
        "--format=%H%x1f%h%x1f%P%x1f%an%x1f%ae%x1f%at%x1f%D%x1f%s".to_string(),
    ]);
    if let Some(p) = path.filter(|p| !p.is_empty()) {
        crate::fs::check_rel(p)?;
        cmd = cmd.arg("--follow").arg("--").arg(p);
    }
    Ok(parse_log(&cmd.run_string()?))
}

pub fn parse_log(out: &str) -> Vec<CommitInfo> {
    out.lines()
        .filter_map(|l| {
            let f: Vec<&str> = l.splitn(8, SEP).collect();
            if f.len() < 8 {
                return None;
            }
            Some(CommitInfo {
                sha: f[0].into(),
                short: f[1].into(),
                parents: f[2].split_whitespace().map(String::from).collect(),
                author: f[3].into(),
                email: f[4].into(),
                time: f[5].parse().unwrap_or(0),
                refs: f[6].split(", ").filter(|s| !s.is_empty()).map(String::from).collect(),
                subject: f[7].into(),
            })
        })
        .collect()
}

fn check_sha(sha: &str) -> Result<(), String> {
    if sha.len() < 4 || sha.len() > 64 || !sha.chars().all(|c| c.is_ascii_hexdigit()) {
        return Err(format!("Invalid commit: {sha}"));
    }
    Ok(())
}

/// Full message of a commit (subject + body).
pub fn message(root: &Path, sha: &str) -> Result<String, String> {
    check_sha(sha)?;
    Ok(git(root).args(["log", "-1", "--format=%B", sha]).run_string()?.trim_end().to_string())
}

/// Files a commit changed against its first parent (or the empty tree for a root commit).
pub fn files(root: &Path, sha: &str) -> Result<Vec<Change>, String> {
    check_sha(sha)?;
    let out = git(root)
        .args(["diff-tree", "-r", "-M", "--root", "--no-commit-id", "--name-status", "-z", "--first-parent", sha])
        .run()?;
    Ok(parse_name_status(&out))
}

pub fn parse_name_status(out: &[u8]) -> Vec<Change> {
    let parts: Vec<String> = out
        .split(|b| *b == 0)
        .filter(|p| !p.is_empty())
        .map(|p| String::from_utf8_lossy(p).into_owned())
        .collect();
    let mut v = Vec::new();
    let mut i = 0;
    while i < parts.len() {
        let st = parts[i].as_str();
        let code = match st.chars().next() {
            Some('A') => ChangeCode::A,
            Some('D') => ChangeCode::D,
            Some('R') => ChangeCode::R,
            Some('C') => ChangeCode::C,
            Some('T') => ChangeCode::T,
            _ => ChangeCode::M,
        };
        if matches!(code, ChangeCode::R | ChangeCode::C) && i + 2 < parts.len() {
            v.push(Change { path: parts[i + 2].clone(), orig_path: Some(parts[i + 1].clone()), code });
            i += 3;
        } else if i + 1 < parts.len() {
            v.push(Change { path: parts[i + 1].clone(), orig_path: None, code });
            i += 2;
        } else {
            break;
        }
    }
    v
}

/// Both sides of `path` in commit `sha`: first parent ↔ commit.
pub fn diff_sides(root: &Path, sha: &str, path: &str, orig_path: Option<&str>) -> Result<DiffSides, String> {
    check_sha(sha)?;
    let base = orig_path.filter(|p| !p.is_empty()).unwrap_or(path);
    let has_parent = git(root).args(["rev-parse", "--verify", "--quiet", &format!("{sha}^")]).output()?.status.success();
    let original = if has_parent { read_rev(root, &format!("{sha}^"), base)? } else { ReadResult::Missing };
    Ok(DiffSides { original, modified: read_rev(root, sha, path)? })
}
