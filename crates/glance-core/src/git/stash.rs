//! M15: `git stash` — list, push (all / include untracked / staged / chosen paths), show,
//! apply, pop, drop. Same commands VS Code runs; every call goes through the safe builder.
use super::diff::read_rev;
use super::resolve::{git, has_commits};
use crate::fs::check_rel;
use crate::types::{Change, ChangeCode, DiffSides, ReadResult, StashEntry};
use std::path::Path;

/// What `stash_push` takes: VS Code's Stash / Stash (Include Untracked) / Stash Staged.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum PushMode {
    Tracked,
    IncludeUntracked,
    Staged,
}

impl PushMode {
    pub fn parse(s: &str) -> Result<Self, String> {
        match s {
            "tracked" => Ok(Self::Tracked),
            "includeUntracked" => Ok(Self::IncludeUntracked),
            "staged" => Ok(Self::Staged),
            _ => Err(format!("Unknown stash mode: {s}")),
        }
    }
}

const SEP: char = '\u{1f}';

/// Newest first, like `git stash list`.
pub fn list(root: &Path) -> Result<Vec<StashEntry>, String> {
    if !has_commits(root) {
        return Ok(Vec::new());
    }
    let out = git(root).args(["stash", "list", "--format=%H%x1f%gd%x1f%ct%x1f%gs"]).run_string()?;
    Ok(parse_list(&out))
}

pub fn parse_list(out: &str) -> Vec<StashEntry> {
    out.lines()
        .filter_map(|l| {
            let mut it = l.splitn(4, SEP);
            let sha = it.next()?.trim().to_string();
            let index = it.next()?.strip_prefix("stash@{")?.strip_suffix('}')?.parse().ok()?;
            let time = it.next()?.parse().unwrap_or(0);
            let message = it.next().unwrap_or("").to_string();
            (!sha.is_empty()).then_some(StashEntry { sha, index, time, message })
        })
        .collect()
}

fn top_sha(root: &Path) -> Option<String> {
    let o = git(root).args(["rev-parse", "--verify", "--quiet", "refs/stash"]).output().ok()?;
    o.status.success().then(|| o.stdout_str().trim().to_string())
}

/// Stash changes. `paths` empty = everything in scope of `mode`. `message` empty = git's
/// default ("WIP on <branch>: …"). Errors when nothing was stashed.
pub fn push(root: &Path, mode: PushMode, paths: &[String], message: &str) -> Result<(), String> {
    if !has_commits(root) {
        return Err("You can’t stash before the first commit.".into());
    }
    paths.iter().try_for_each(|p| check_rel(p))?;
    let before = top_sha(root);
    // `git stash` runs `git clean -- :/` and other magic pathspecs internally, which the builder's
    // GIT_LITERAL_PATHSPECS=1 breaks (untracked files would be saved but left on disk). So magic
    // stays on here and every user path is made literal with `:(literal)` instead.
    let mut cmd = git(root).internal_pathspec_magic().args(["stash", "push"]);
    match mode {
        PushMode::Tracked => {}
        PushMode::IncludeUntracked => cmd = cmd.arg("--include-untracked"),
        PushMode::Staged => cmd = cmd.arg("--staged"),
    }
    let message = message.trim();
    if !message.is_empty() {
        // `-m` value is a separate argument: never parsed by a shell or as an option.
        cmd = cmd.arg("-m").arg(message);
    }
    if !paths.is_empty() {
        cmd = cmd.paths(paths.iter().map(|p| format!(":(literal){p}")));
    }
    cmd.run()?;
    // `git stash` exits 0 with "No local changes to save" when there was nothing to stash.
    if top_sha(root) == before {
        return Err(match mode {
            PushMode::Tracked => "There are no tracked changes to stash. Use Stash (Include Untracked) to stash new files.".into(),
            PushMode::Staged => "There are no staged changes to stash.".into(),
            PushMode::IncludeUntracked => "There are no changes to stash.".into(),
        });
    }
    Ok(())
}

fn valid_sha(sha: &str) -> bool {
    (sha.len() == 40 || sha.len() == 64) && sha.bytes().all(|b| b.is_ascii_hexdigit())
}

/// `stash@{index}`, after checking it still points at `sha` (a stash made or dropped in the
/// terminal meanwhile shifts the indexes; never act on the wrong one).
fn checked_ref(root: &Path, index: u32, sha: &str) -> Result<String, String> {
    let r = format!("stash@{{{index}}}");
    let o = git(root).args(["rev-parse", "--verify", "--quiet", &r]).output()?;
    if !valid_sha(sha) || !o.status.success() || o.stdout_str().trim() != sha {
        return Err("The stash list changed. Please try again.".into());
    }
    Ok(r)
}

/// Apply (`pop = false`) or pop a stash. On conflict git's message is returned as the error;
/// pop keeps the stash in that case (git's behaviour).
pub fn apply(root: &Path, index: u32, sha: &str, pop: bool) -> Result<(), String> {
    let r = checked_ref(root, index, sha)?;
    git(root).internal_pathspec_magic().args(["stash", if pop { "pop" } else { "apply" }, &r]).run().map(|_| ())
}

pub fn drop(root: &Path, index: u32, sha: &str) -> Result<(), String> {
    let r = checked_ref(root, index, sha)?;
    git(root).internal_pathspec_magic().args(["stash", "drop", &r]).run().map(|_| ())
}

/// Files in a stash: tracked changes (`<sha>^1` → `<sha>`), then untracked files (`<sha>^3`, code U).
pub fn show(root: &Path, sha: &str) -> Result<Vec<Change>, String> {
    if !valid_sha(sha) {
        return Err("Invalid stash.".into());
    }
    let out = git(root)
        .args(["diff", "--no-color", "--no-ext-diff", "--name-status", "-z", "-M"])
        .arg(format!("{sha}^1"))
        .arg(sha)
        .run()?;
    let mut files = parse_name_status(&out);
    if let Some(u) = untracked_tree(root, sha) {
        let out = git(root).args(["ls-tree", "-r", "-z", "--name-only"]).arg(u).run()?;
        for p in out.split(|b| *b == 0).filter(|p| !p.is_empty()) {
            files.push(Change { path: String::from_utf8_lossy(p).into_owned(), orig_path: None, code: ChangeCode::U });
        }
    }
    Ok(files)
}

fn untracked_tree(root: &Path, sha: &str) -> Option<String> {
    let spec = format!("{sha}^3");
    let o = git(root).args(["rev-parse", "--verify", "--quiet", &spec]).output().ok()?;
    o.status.success().then_some(spec)
}

/// Parse `git diff --name-status -z` (`M\0path\0`, `R100\0old\0new\0`).
pub fn parse_name_status(out: &[u8]) -> Vec<Change> {
    let mut parts = out.split(|b| *b == 0).filter(|p| !p.is_empty()).map(|p| String::from_utf8_lossy(p).into_owned());
    let mut v = Vec::new();
    while let Some(st) = parts.next() {
        let c = st.chars().next().unwrap_or('M');
        let code = match c {
            'A' => ChangeCode::A,
            'D' => ChangeCode::D,
            'R' => ChangeCode::R,
            'C' => ChangeCode::C,
            'T' => ChangeCode::T,
            _ => ChangeCode::M,
        };
        let Some(first) = parts.next() else { break };
        if matches!(code, ChangeCode::R | ChangeCode::C) {
            let Some(to) = parts.next() else { break };
            v.push(Change { path: to, orig_path: Some(first), code });
        } else {
            v.push(Change { path: first, orig_path: None, code });
        }
    }
    v
}

/// Both sides of one stashed file: the commit it was stashed on ↔ the stashed version.
/// `untracked`: missing ↔ `<sha>^3:<path>`.
pub fn diff_sides(root: &Path, sha: &str, path: &str, orig_path: Option<&str>, untracked: bool) -> Result<DiffSides, String> {
    if !valid_sha(sha) {
        return Err("Invalid stash.".into());
    }
    check_rel(path)?;
    if untracked {
        return Ok(DiffSides { original: ReadResult::Missing, modified: read_rev(root, &format!("{sha}^3"), path)? });
    }
    let base = orig_path.filter(|p| !p.is_empty()).unwrap_or(path);
    Ok(DiffSides { original: read_rev(root, &format!("{sha}^1"), base)?, modified: read_rev(root, sha, path)? })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_list() {
        let out = "aaa\u{1f}stash@{0}\u{1f}1700000000\u{1f}On main: try cache\nbbb\u{1f}stash@{1}\u{1f}1690000000\u{1f}WIP on main: 7af5209 x\u{1f}y\n";
        let v = parse_list(out);
        assert_eq!(v.len(), 2);
        assert_eq!(v[0], StashEntry { sha: "aaa".into(), index: 0, time: 1_700_000_000, message: "On main: try cache".into() });
        assert_eq!(v[1].index, 1);
        assert_eq!(v[1].message, "WIP on main: 7af5209 x\u{1f}y");
        assert!(parse_list("").is_empty());
    }

    #[test]
    fn parses_name_status() {
        let v = parse_name_status(b"M\0a b.ts\0R087\0old.rs\0new.rs\0D\0gone\0");
        assert_eq!(v.len(), 3);
        assert_eq!((v[0].code, v[0].path.as_str()), (ChangeCode::M, "a b.ts"));
        assert_eq!((v[1].code, v[1].path.as_str(), v[1].orig_path.as_deref()), (ChangeCode::R, "new.rs", Some("old.rs")));
        assert_eq!(v[2].code, ChangeCode::D);
    }
}
