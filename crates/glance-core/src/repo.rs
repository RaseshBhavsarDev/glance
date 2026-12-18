//! Opening a folder: a git repository (resolved to its top level) or a plain folder.
use crate::git::{git, resolve::check_git};
use crate::types::RepoInfo;
use std::path::{Path, PathBuf};

/// True when `root` is the top level of a git work tree (has a `.git` dir or file).
pub fn is_git(root: &Path) -> bool {
    root.join(".git").exists()
}

/// Resolve the folder to open. Inside a git repo → the repo's top level. Otherwise (or when git
/// isn't installed) → the folder itself, opened as a plain folder with git features off.
pub fn open(path: &Path) -> Result<(PathBuf, RepoInfo), String> {
    // A file (e.g. dropped on the Welcome screen) opens its folder.
    let path = match path.parent() { Some(p) if path.is_file() => p, _ => path };
    if !path.is_dir() {
        return Err(format!("Not a folder: {}", path.display()));
    }
    let top = if check_git().is_ok() {
        match git(path).args(["rev-parse", "--show-toplevel"]).run_string() {
            Ok(t) => {
                let t = t.trim_end_matches(['\n', '\r']);
                if t.is_empty() { None } else { Some(PathBuf::from(t)) }
            }
            Err(e) if e.to_lowercase().contains("not a git repository") => None,
            Err(e) => return Err(e),
        }
    } else {
        None
    };
    let git_repo = top.is_some();
    let root = top.unwrap_or_else(|| path.to_path_buf());
    let root = root.canonicalize().unwrap_or(root);
    let name = root
        .file_name()
        .map(|n| n.to_string_lossy().into_owned())
        .unwrap_or_else(|| root.to_string_lossy().into_owned());
    Ok((root.clone(), RepoInfo { root: root.to_string_lossy().into_owned(), name, git: git_repo }))
}

/// `git init` a plain folder (M12). Refuses if it is already a repository.
pub fn init(root: &Path) -> Result<(), String> {
    check_git()?;
    if is_git(root) {
        return Err("This folder is already a Git repository.".into());
    }
    git(root).args(["init", "-q"]).run().map(|_| ())
}
