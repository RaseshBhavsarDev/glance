//! Fetch the two sides of a diff (HEAD / index / worktree).
use super::resolve::git;
use crate::fs::{classify, read_file};
use crate::types::{DiffSides, ReadResult};
use std::path::Path;

/// staged: HEAD ↔ index. unstaged: index ↔ worktree (untracked: missing ↔ worktree).
/// When `orig_path` is given (renames), the original side is read from it.
pub fn diff_sides(root: &Path, path: &str, staged: bool, orig_path: Option<&str>) -> Result<DiffSides, String> {
    let base = orig_path.filter(|p| !p.is_empty()).unwrap_or(path);
    if staged {
        Ok(DiffSides { original: read_rev(root, "HEAD", base)?, modified: read_rev(root, "", path)? })
    } else {
        Ok(DiffSides { original: read_rev(root, "", base)?, modified: read_file(root, path)? })
    }
}

/// Read `<rev>:<path>` from the object DB. `rev == ""` means the index (stage 0).
/// Anything that doesn't exist there (no commits, deleted, untracked) → Missing.
pub fn read_rev(root: &Path, rev: &str, path: &str) -> Result<ReadResult, String> {
    crate::fs::check_rel(path)?;
    let spec = format!("{rev}:{path}");
    let size = git(root).args(["cat-file", "-s", &spec]).output()?;
    if !size.status.success() {
        return Ok(ReadResult::Missing);
    }
    let n: u64 = size.stdout_str().trim().parse().unwrap_or(0);
    if n > crate::fs::MAX_SIZE {
        return Ok(ReadResult::TooLarge { size: n });
    }
    let out = git(root).args(["cat-file", "blob", &spec]).output()?;
    if !out.status.success() {
        return Ok(ReadResult::Missing);
    }
    Ok(classify(out.stdout))
}
