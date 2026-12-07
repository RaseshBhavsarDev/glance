//! File listing and guarded file reads.
use crate::git::git;
use crate::types::{DirListing, Ignored, ReadResult};
use std::collections::HashSet;
use std::io::ErrorKind;
use std::path::{Component, Path, PathBuf};

pub const MAX_SIZE: u64 = 2 * 1024 * 1024;
const SNIFF: usize = 8 * 1024;

/// Folders never listed in a plain (non-git) folder: heavy build/dependency output.
const WALK_SKIP: &[&str] = &[
    ".git", "node_modules", "target", "dist", "build", ".next", ".venv", "venv", "__pycache__",
    ".cache", ".turbo", ".gradle", "Pods", "DerivedData",
];
/// Cap for plain folders, so opening `~` by mistake can't hang the app.
pub const MAX_WALK_FILES: usize = 50_000;

/// Tracked + untracked (not ignored) files, repo-relative, deduped.
/// Plain folders (no `.git`): a walk that skips `WALK_SKIP`, never follows symlinks, capped.
pub fn list_files(root: &Path) -> Result<Vec<String>, String> {
    if !crate::repo::is_git(root) {
        return Ok(walk_files(root, MAX_WALK_FILES));
    }
    let out = git(root)
        .args(["ls-files", "-z", "--cached", "--others", "--exclude-standard"])
        .run()?;
    let mut seen = HashSet::new();
    Ok(out
        .split(|&b| b == 0)
        .filter(|s| !s.is_empty())
        .map(|s| String::from_utf8_lossy(s).into_owned())
        .filter(|s| seen.insert(s.clone()))
        .collect())
}

/// Regular files under `root`, relative with `/` separators. Symlinks are skipped entirely.
pub fn walk_files(root: &Path, cap: usize) -> Vec<String> {
    walk(root, cap, None)
}

/// Max entries `list_dir` returns for one folder.
pub const MAX_DIR_ENTRIES: usize = 20_000;

/// Ignored entries for the Files tree (shown dimmed, never in quick open or search).
/// Git: `git ls-files --others --ignored --exclude-standard --directory`, so a wholly ignored
/// folder like `node_modules` is one entry and git doesn't descend into it.
/// Plain folders: the `WALK_SKIP` folders the listing leaves out (except `.git`).
pub fn list_ignored(root: &Path) -> Result<Ignored, String> {
    let mut res = Ignored::default();
    if !crate::repo::is_git(root) {
        let mut skipped = Vec::new();
        walk(root, MAX_WALK_FILES, Some(&mut skipped));
        res.dirs = skipped;
        return Ok(res);
    }
    let out = git(root)
        .args(["ls-files", "-z", "--others", "--ignored", "--exclude-standard", "--directory"])
        .run()?;
    for s in out.split(|&b| b == 0).filter(|s| !s.is_empty()) {
        let s = String::from_utf8_lossy(s);
        match s.strip_suffix('/') {
            Some(d) if !d.is_empty() => res.dirs.push(d.to_string()),
            Some(_) => {}
            None => res.files.push(s.into_owned()),
        }
    }
    Ok(res)
}

/// Direct children of a repo-relative folder (names, sorted). Symlinks and `.DS_Store` skipped.
pub fn list_dir(root: &Path, rel: &str) -> Result<DirListing, String> {
    let dir = resolve_inside(root, rel)?.ok_or_else(|| format!("Folder not found: {rel}"))?;
    let rd = std::fs::read_dir(&dir).map_err(|e| format!("Can't read {rel}: {e}"))?;
    let mut res = DirListing::default();
    for entry in rd.flatten() {
        if res.dirs.len() + res.files.len() >= MAX_DIR_ENTRIES {
            break;
        }
        let Ok(ft) = entry.file_type() else { continue };
        let name = entry.file_name().to_string_lossy().into_owned();
        if ft.is_dir() {
            if name != ".git" {
                res.dirs.push(name);
            }
        } else if ft.is_file() && name != ".DS_Store" {
            res.files.push(name);
        }
    }
    res.dirs.sort();
    res.files.sort();
    Ok(res)
}

/// The walk behind `walk_files`; `skipped` (if given) collects the `WALK_SKIP` folders it
/// stepped over, except `.git`.
fn walk(root: &Path, cap: usize, mut skipped: Option<&mut Vec<String>>) -> Vec<String> {
    let mut out = Vec::new();
    let mut stack = vec![PathBuf::new()];
    while let Some(rel) = stack.pop() {
        let Ok(rd) = std::fs::read_dir(root.join(&rel)) else { continue };
        for entry in rd.flatten() {
            let Ok(ft) = entry.file_type() else { continue };
            let name = entry.file_name();
            let child = rel.join(&name);
            if ft.is_dir() {
                if !WALK_SKIP.iter().any(|s| name == std::ffi::OsStr::new(s)) {
                    stack.push(child);
                } else if let Some(v) = skipped.as_deref_mut() {
                    if name != ".git" {
                        v.push(child.to_string_lossy().replace(std::path::MAIN_SEPARATOR, "/"));
                    }
                }
            } else if ft.is_file() {
                if name == ".DS_Store" {
                    continue;
                }
                out.push(child.to_string_lossy().replace(std::path::MAIN_SEPARATOR, "/"));
                if out.len() >= cap {
                    return out;
                }
            }
        }
    }
    out
}

/// Reject absolute paths and `..` components before touching the disk.
pub fn check_rel(rel: &str) -> Result<(), String> {
    let p = Path::new(rel);
    if rel.is_empty() || p.is_absolute() || p.components().any(|c| !matches!(c, Component::Normal(_) | Component::CurDir)) {
        return Err(format!("Invalid path: {rel}"));
    }
    Ok(())
}

/// Resolve a repo-relative path to an absolute one that is guaranteed to stay
/// inside `root` (symlinks included). Returns Ok(None) if it doesn't exist.
pub fn resolve_inside(root: &Path, rel: &str) -> Result<Option<PathBuf>, String> {
    check_rel(rel)?;
    let root = root.canonicalize().map_err(|e| format!("Repository not accessible: {e}"))?;
    let joined = root.join(rel);
    match joined.canonicalize() {
        Ok(real) if real.starts_with(&root) => Ok(Some(real)),
        Ok(_) => Err(format!("Path escapes the repository: {rel}")),
        Err(e) if e.kind() == ErrorKind::NotFound => Ok(None),
        Err(e) => Err(format!("{rel}: {e}")),
    }
}

/// Read a worktree file. Missing → `Missing`; NUL in first 8 KB → `Binary`; other files over
/// 2 MB → `TooLarge` (the UI opens those in the large file viewer, M19).
pub fn read_file(root: &Path, rel: &str) -> Result<ReadResult, String> {
    let Some(abs) = resolve_inside(root, rel)? else {
        return Ok(ReadResult::Missing);
    };
    let meta = std::fs::metadata(&abs).map_err(|e| format!("{rel}: {e}"))?;
    if meta.is_dir() {
        return Err(format!("{rel} is a directory"));
    }
    if meta.len() > MAX_SIZE {
        use std::io::Read;
        let mut head = Vec::with_capacity(SNIFF);
        std::fs::File::open(&abs)
            .and_then(|f| f.take(SNIFF as u64).read_to_end(&mut head))
            .map_err(|e| format!("{rel}: {e}"))?;
        if head.contains(&0) {
            return Ok(ReadResult::Binary { size: meta.len() });
        }
        return Ok(ReadResult::TooLarge { size: meta.len() });
    }
    match std::fs::read(&abs) {
        Ok(b) => Ok(classify(b)),
        Err(e) if e.kind() == ErrorKind::NotFound => Ok(ReadResult::Missing),
        Err(e) => Err(format!("{rel}: {e}")),
    }
}

pub fn classify(bytes: Vec<u8>) -> ReadResult {
    let size = bytes.len() as u64;
    if size > MAX_SIZE {
        return ReadResult::TooLarge { size };
    }
    if bytes[..bytes.len().min(SNIFF)].contains(&0) {
        return ReadResult::Binary { size };
    }
    let hash = sha256_hex(&bytes);
    let content = match String::from_utf8(bytes) {
        Ok(s) => s,
        Err(e) => String::from_utf8_lossy(e.as_bytes()).into_owned(),
    };
    ReadResult::Text { content, hash }
}

/// SHA-256 of `bytes` as lowercase hex.
pub fn sha256_hex(bytes: &[u8]) -> String {
    use sha2::{Digest, Sha256};
    Sha256::digest(bytes).iter().map(|b| format!("{b:02x}")).collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn rel_guard() {
        assert!(check_rel("a/b.txt").is_ok());
        assert!(check_rel("../x").is_err());
        assert!(check_rel("a/../../x").is_err());
        assert!(check_rel("/etc/passwd").is_err());
        assert!(check_rel("").is_err());
    }
    #[test]
    fn classify_works() {
        assert_eq!(classify(b"hi".to_vec()), ReadResult::Text { content: "hi".into(), hash: sha256_hex(b"hi") });
        assert_eq!(classify(vec![1, 0, 2]), ReadResult::Binary { size: 3 });
    }
    #[test]
    fn large_files_are_sniffed() {
        let d = tempfile::tempdir().unwrap();
        let big = vec![b'a'; MAX_SIZE as usize + 10];
        std::fs::write(d.path().join("t.log"), &big).unwrap();
        let mut bin = big.clone();
        bin[100] = 0;
        std::fs::write(d.path().join("b.bin"), &bin).unwrap();
        assert_eq!(read_file(d.path(), "t.log").unwrap(), ReadResult::TooLarge { size: big.len() as u64 });
        assert_eq!(read_file(d.path(), "b.bin").unwrap(), ReadResult::Binary { size: big.len() as u64 });
    }
}
