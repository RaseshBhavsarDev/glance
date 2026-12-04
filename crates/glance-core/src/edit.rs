//! Guarded worktree edits (M10): save, create, rename, duplicate, trash.
//!
//! Every path goes through [`guard`]: repo-relative, no `..`/absolute, no `.git`
//! component, and the (canonicalized) parent directory must stay inside the repo.
use crate::fs::{check_rel, sha256_hex};
use std::ffi::OsString;
use std::io::{ErrorKind, Write};
use std::path::{Component, Path, PathBuf};

pub const MAX_WRITE: usize = 10 * 1024 * 1024;

fn is_git(name: &std::ffi::OsStr) -> bool {
    // macOS volumes are usually case-insensitive: `.GIT` is the same directory.
    name.to_str().is_some_and(|s| s.eq_ignore_ascii_case(".git"))
}

fn canon_root(root: &Path) -> Result<PathBuf, String> {
    root.canonicalize().map_err(|e| format!("Repository not accessible: {e}"))
}

/// A real (canonical) path must be inside `root` and not inside its `.git`.
fn check_real(root: &Path, real: &Path, rel: &str) -> Result<(), String> {
    let inner = real.strip_prefix(root).map_err(|_| format!("Path escapes the repository: {rel}"))?;
    if inner.components().any(|c| is_git(c.as_os_str())) {
        return Err(format!("Refusing to modify .git: {rel}"));
    }
    Ok(())
}

/// Resolve `rel` for modification. The returned path is `<canonical parent>/<name>`;
/// the final component itself is NOT followed (it may be a symlink, or not exist).
/// The parent directory must exist.
pub fn guard(root: &Path, rel: &str) -> Result<PathBuf, String> {
    check_rel(rel)?;
    let parts: Vec<&std::ffi::OsStr> = Path::new(rel)
        .components()
        .filter_map(|c| match c {
            Component::Normal(n) => Some(n),
            _ => None,
        })
        .collect();
    let Some((name, dirs)) = parts.split_last() else {
        return Err(format!("Invalid path: {rel}"));
    };
    if parts.iter().any(|p| is_git(p)) {
        return Err(format!("Refusing to modify .git: {rel}"));
    }
    let root = canon_root(root)?;
    let parent: PathBuf = dirs.iter().fold(root.clone(), |acc, d| acc.join(d));
    let parent = parent.canonicalize().map_err(|e| match e.kind() {
        ErrorKind::NotFound => format!("Folder does not exist: {rel}"),
        _ => format!("{rel}: {e}"),
    })?;
    if !parent.is_dir() {
        return Err(format!("Not a folder: {}", dirs.iter().map(|d| d.to_string_lossy()).collect::<Vec<_>>().join("/")));
    }
    check_real(&root, &parent, rel)?;
    Ok(parent.join(name))
}

fn exists(p: &Path) -> bool {
    std::fs::symlink_metadata(p).is_ok()
}

fn must_exist(p: &Path, rel: &str) -> Result<std::fs::Metadata, String> {
    std::fs::symlink_metadata(p).map_err(|e| match e.kind() {
        ErrorKind::NotFound => format!("{rel} does not exist"),
        _ => format!("{rel}: {e}"),
    })
}

/// `\r\n` is the majority line ending in `bytes`.
pub(crate) fn is_crlf(bytes: &[u8]) -> bool {
    let crlf = bytes.windows(2).filter(|w| w == b"\r\n").count();
    let lf = bytes.iter().filter(|&&b| b == b'\n').count();
    crlf > 0 && crlf * 2 > lf
}

pub(crate) fn to_crlf(s: &str) -> String {
    s.replace("\r\n", "\n").replace('\n', "\r\n")
}

/// Save `content` to `rel`. `expected`: the hash the editor loaded; `None` = overwrite/create.
/// Returns the SHA-256 hex of the bytes now on disk.
pub fn write_file(root: &Path, rel: &str, content: &str, expected: Option<&str>) -> Result<String, String> {
    if content.len() > MAX_WRITE {
        return Err(format!("{rel} is larger than 10 MB; not saved."));
    }
    let abs = guard(root, rel)?;
    // Saving through an in-repo symlink writes its target (and keeps the link).
    let target = match std::fs::symlink_metadata(&abs) {
        Ok(m) if m.file_type().is_symlink() => {
            let real = abs.canonicalize().map_err(|e| format!("{rel}: broken symlink ({e})"))?;
            check_real(&canon_root(root)?, &real, rel)?;
            real
        }
        _ => abs,
    };
    let (existing, meta) = match std::fs::read(&target) {
        Ok(b) => (Some(b), std::fs::metadata(&target).ok()),
        Err(e) if e.kind() == ErrorKind::NotFound => (None, None),
        Err(e) if target.is_dir() => return Err(format!("{rel} is a folder ({e})")),
        Err(e) => return Err(format!("{rel}: {e}")),
    };
    if let Some(want) = expected {
        match &existing {
            None => return Err(format!("CONFLICT: {rel} was deleted on disk.")),
            Some(b) if sha256_hex(b) != want => return Err(format!("CONFLICT: {rel} changed on disk.")),
            _ => {}
        }
    }
    let data = match &existing {
        Some(b) if is_crlf(b) => to_crlf(content),
        _ => content.to_string(),
    };
    if data.len() > MAX_WRITE {
        return Err(format!("{rel} is larger than 10 MB; not saved."));
    }
    atomic_write(&target, data.as_bytes(), meta.map(|m| m.permissions()))
        .map_err(|e| format!("Could not save {rel}: {e}"))?;
    Ok(sha256_hex(data.as_bytes()))
}

fn temp_path(target: &Path) -> PathBuf {
    let nanos = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.subsec_nanos())
        .unwrap_or(0);
    let mut name = OsString::from(".");
    name.push(target.file_name().unwrap_or_default());
    name.push(format!(".glance-{}-{nanos}.tmp", std::process::id()));
    target.with_file_name(name)
}

fn atomic_write(target: &Path, data: &[u8], perms: Option<std::fs::Permissions>) -> std::io::Result<()> {
    let tmp = temp_path(target);
    let res = (|| {
        let mut f = std::fs::OpenOptions::new().write(true).create_new(true).open(&tmp)?;
        f.write_all(data)?;
        if let Some(p) = perms {
            f.set_permissions(p)?;
        }
        f.sync_all()?;
        drop(f);
        std::fs::rename(&tmp, target)
    })();
    if res.is_err() {
        let _ = std::fs::remove_file(&tmp);
        return res;
    }
    // Persist the rename itself (best effort).
    #[cfg(unix)]
    if let Some(dir) = target.parent() {
        if let Ok(d) = std::fs::File::open(dir) {
            let _ = d.sync_all();
        }
    }
    Ok(())
}

/// Create an empty file. Fails if anything already exists at `rel`.
pub fn create_file(root: &Path, rel: &str) -> Result<(), String> {
    let abs = guard(root, rel)?;
    std::fs::OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(&abs)
        .map(|_| ())
        .map_err(|e| match e.kind() {
            ErrorKind::AlreadyExists => format!("{rel} already exists"),
            _ => format!("{rel}: {e}"),
        })
}

/// Create a folder (its parent must exist). Fails if it already exists.
pub fn create_dir(root: &Path, rel: &str) -> Result<(), String> {
    let abs = guard(root, rel)?;
    std::fs::create_dir(&abs).map_err(|e| match e.kind() {
        ErrorKind::AlreadyExists => format!("{rel} already exists"),
        _ => format!("{rel}: {e}"),
    })
}

#[cfg(unix)]
fn same_file(a: &std::fs::Metadata, b: &std::fs::Metadata) -> bool {
    use std::os::unix::fs::MetadataExt;
    a.dev() == b.dev() && a.ino() == b.ino()
}
#[cfg(not(unix))]
fn same_file(_: &std::fs::Metadata, _: &std::fs::Metadata) -> bool {
    false
}

/// Rename/move `from` → `to` (both repo-relative). Fails if `to` exists, except for a
/// case-only rename of the same file on a case-insensitive volume.
pub fn rename_path(root: &Path, from: &str, to: &str) -> Result<(), String> {
    let src = guard(root, from)?;
    let dst = guard(root, to)?;
    let sm = must_exist(&src, from)?;
    if let Ok(dm) = std::fs::symlink_metadata(&dst) {
        let case_only = from != to && from.eq_ignore_ascii_case(to) && same_file(&sm, &dm);
        if !case_only {
            return Err(format!("{to} already exists"));
        }
    }
    if sm.is_dir() && dst.starts_with(&src) {
        return Err(format!("Cannot move {from} into itself"));
    }
    std::fs::rename(&src, &dst).map_err(|e| format!("Could not rename {from}: {e}"))
}

/// Next free sibling name: `name copy.ext`, `name copy 2.ext`, …
fn copy_name(name: &str, is_dir: bool, taken: impl Fn(&str) -> bool) -> Option<String> {
    let (stem, ext) = match name.rfind('.') {
        Some(i) if !is_dir && i > 0 => name.split_at(i),
        _ => (name, ""),
    };
    (1..10_000).map(|n| {
        if n == 1 { format!("{stem} copy{ext}") } else { format!("{stem} copy {n}{ext}") }
    })
    .find(|c| !taken(c))
}

fn copy_tree(src: &Path, dst: &Path) -> std::io::Result<()> {
    let m = std::fs::symlink_metadata(src)?;
    let ft = m.file_type();
    if ft.is_symlink() {
        // Copy the link itself, never what it points at.
        #[cfg(unix)]
        return std::os::unix::fs::symlink(std::fs::read_link(src)?, dst);
        #[cfg(not(unix))]
        return Err(std::io::Error::new(ErrorKind::Unsupported, "symlink copy"));
    }
    if ft.is_dir() {
        std::fs::create_dir(dst)?;
        for e in std::fs::read_dir(src)? {
            let e = e?;
            copy_tree(&e.path(), &dst.join(e.file_name()))?;
        }
        std::fs::set_permissions(dst, m.permissions())?;
        return Ok(());
    }
    std::fs::copy(src, dst).map(|_| ())
}

/// Copy a file or folder next to itself. Returns the new repo-relative path.
pub fn duplicate_path(root: &Path, rel: &str) -> Result<String, String> {
    let src = guard(root, rel)?;
    let m = must_exist(&src, rel)?;
    let name = src.file_name().unwrap_or_default().to_string_lossy().into_owned();
    let dir = src.parent().map(Path::to_path_buf).unwrap_or_default();
    let new = copy_name(&name, m.is_dir(), |c| exists(&dir.join(c)))
        .ok_or_else(|| format!("Could not find a free name for {rel}"))?;
    let dst = dir.join(&new);
    if let Err(e) = copy_tree(&src, &dst) {
        // Don't leave half a copy behind.
        let _ = if dst.is_dir() { std::fs::remove_dir_all(&dst) } else { std::fs::remove_file(&dst) };
        return Err(format!("Could not duplicate {rel}: {e}"));
    }
    let rel_parent: Vec<String> = Path::new(rel)
        .parent()
        .into_iter()
        .flat_map(|p| p.components())
        .filter_map(|c| match c {
            Component::Normal(n) => Some(n.to_string_lossy().into_owned()),
            _ => None,
        })
        .collect();
    Ok(if rel_parent.is_empty() { new } else { format!("{}/{new}", rel_parent.join("/")) })
}

/// Move paths to the Trash (never a permanent delete). All are validated first.
pub fn delete_paths(root: &Path, paths: &[String]) -> Result<(), String> {
    let mut abs = Vec::with_capacity(paths.len());
    for p in paths {
        let a = guard(root, p)?;
        must_exist(&a, p)?;
        abs.push(a);
    }
    if abs.is_empty() {
        return Ok(());
    }
    crate::git::ops::trash_paths(&abs)
}

/// Absolute path of an existing repo item, for "Reveal in Finder".
pub fn existing(root: &Path, rel: &str) -> Result<PathBuf, String> {
    let a = guard(root, rel)?;
    must_exist(&a, rel)?;
    Ok(a)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn copy_names() {
        let none = |_: &str| false;
        assert_eq!(copy_name("a.txt", false, none).unwrap(), "a copy.txt");
        assert_eq!(copy_name(".env", false, none).unwrap(), ".env copy");
        assert_eq!(copy_name("dir.d", true, none).unwrap(), "dir.d copy");
        assert_eq!(copy_name("a.txt", false, |c| c == "a copy.txt").unwrap(), "a copy 2.txt");
    }
    #[test]
    fn crlf_detect() {
        assert!(is_crlf(b"a\r\nb\r\n"));
        assert!(!is_crlf(b"a\nb\r\nc\n"));
        assert!(!is_crlf(b"none"));
        assert_eq!(to_crlf("a\nb\r\n"), "a\r\nb\r\n");
    }
}
