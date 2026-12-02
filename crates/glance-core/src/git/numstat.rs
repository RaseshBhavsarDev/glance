//! Per-file added/removed line counts for the Changes view (M12).
//!
//! Staged:   `git diff --cached --numstat -z` (index vs HEAD; empty tree when there are no commits).
//! Unstaged: `git diff --numstat -z` (worktree vs index), plus untracked files counted from disk.
use super::resolve::git;
use crate::types::LineStat;
use std::io::Read;
use std::path::Path;

/// Untracked files bigger than this, or past `MAX_UNTRACKED`, get no counts (shown as unknown).
const MAX_FILE: u64 = 2 * 1024 * 1024;
const MAX_UNTRACKED: usize = 300;

pub fn line_stats(root: &Path) -> Result<Vec<LineStat>, String> {
    let mut out = Vec::new();
    let staged = git(root)
        .args(["diff", "--cached", "--numstat", "-z", "--no-ext-diff", "--no-textconv"])
        .run()?;
    out.extend(parse(&staged, true));
    let unstaged = git(root)
        .args(["diff", "--numstat", "-z", "--no-ext-diff", "--no-textconv"])
        .run()?;
    out.extend(parse(&unstaged, false));
    let others = git(root)
        .args(["ls-files", "--others", "--exclude-standard", "-z"])
        .run()?;
    for (i, raw) in others.split(|&b| b == 0).filter(|p| !p.is_empty()).enumerate() {
        let path = String::from_utf8_lossy(raw).into_owned();
        let added = if i < MAX_UNTRACKED { count_lines(&root.join(&path)) } else { None };
        out.push(LineStat { path, staged: false, added, removed: added.map(|_| 0) });
    }
    Ok(out)
}

/// Parse `--numstat -z` output. Records are `A\tR\tpath\0`, or for renames `A\tR\t\0old\0new\0`.
/// Binary files report `-\t-`, which becomes `None`.
pub fn parse(raw: &[u8], staged: bool) -> Vec<LineStat> {
    let mut v = Vec::new();
    let mut fields = raw.split(|&b| b == 0);
    while let Some(rec) = fields.next() {
        if rec.is_empty() {
            continue;
        }
        let rec = String::from_utf8_lossy(rec);
        let mut parts = rec.splitn(3, '\t');
        let (a, r, p) = match (parts.next(), parts.next(), parts.next()) {
            (Some(a), Some(r), Some(p)) => (a, r, p),
            _ => continue,
        };
        let path = if p.is_empty() {
            // rename: skip the old path, keep the new one
            let _old = fields.next();
            match fields.next() {
                Some(n) => String::from_utf8_lossy(n).into_owned(),
                None => continue,
            }
        } else {
            p.to_string()
        };
        v.push(LineStat { path, staged, added: a.parse().ok(), removed: r.parse().ok() });
    }
    v
}

/// Line count of a regular text file; `None` for symlinks, binaries, huge or unreadable files.
fn count_lines(p: &Path) -> Option<u32> {
    let meta = std::fs::symlink_metadata(p).ok()?;
    if !meta.is_file() || meta.len() > MAX_FILE {
        return None;
    }
    let mut buf = Vec::with_capacity(meta.len() as usize);
    std::fs::File::open(p).ok()?.take(MAX_FILE).read_to_end(&mut buf).ok()?;
    if buf[..buf.len().min(8000)].contains(&0) {
        return None;
    }
    let mut n = buf.iter().filter(|&&b| b == b'\n').count() as u32;
    if !buf.is_empty() && *buf.last().unwrap() != b'\n' {
        n += 1;
    }
    Some(n)
}

#[cfg(test)]
mod tests {
    use super::parse;

    #[test]
    fn parses_plain_binary_and_rename() {
        let raw = b"3\t1\tsrc/a.rs\0-\t-\tlogo.png\x002\t0\t\0old.ts\0new.ts\0";
        let v = parse(raw, true);
        assert_eq!(v.len(), 3);
        assert_eq!((v[0].path.as_str(), v[0].added, v[0].removed), ("src/a.rs", Some(3), Some(1)));
        assert_eq!((v[1].path.as_str(), v[1].added, v[1].removed), ("logo.png", None, None));
        assert_eq!((v[2].path.as_str(), v[2].added, v[2].removed), ("new.ts", Some(2), Some(0)));
        assert!(v.iter().all(|s| s.staged));
    }
}
