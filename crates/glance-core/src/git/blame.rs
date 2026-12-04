//! Inline Git blame (M14): who last changed each line, and when.
//!
//! `git blame --porcelain --contents - -- <path>` with the editor's text on stdin, so line
//! numbers match what is on screen, including unsaved and uncommitted edits (those come back
//! as the all-zero commit). Full commit messages come from one `git log --no-walk --stdin`.
//! Results are cached per (repo, path, HEAD, content hash).
use super::resolve::git;
use crate::edit::{is_crlf, to_crlf};
use crate::fs::{check_rel, resolve_inside, sha256_hex};
use std::borrow::Cow;
use std::io::Read;
use crate::types::{BlameCommit, BlameResult};
use std::collections::{HashMap, VecDeque};
use std::path::{Path, PathBuf};
use std::sync::Mutex;

/// Same limit as the editor (files over 2 MB aren't shown as text), with headroom.
const MAX_CONTENT: usize = 4 * 1024 * 1024;
const CACHE_SIZE: usize = 16;
const ZERO: &str = "0000000000000000000000000000000000000000";

type Key = (PathBuf, String, String, String); // root, path, HEAD, content hash
static CACHE: Mutex<VecDeque<(Key, BlameResult)>> = Mutex::new(VecDeque::new());

pub fn blame(root: &Path, rel: &str, content: &str) -> Result<BlameResult, String> {
    check_rel(rel)?;
    if content.len() > MAX_CONTENT {
        return Err("File too large to blame.".into());
    }
    // The editor works in `\n`; give git the file's own line endings so CRLF files don't
    // look entirely uncommitted.
    let content: Cow<str> = if disk_is_crlf(root, rel) { Cow::Owned(to_crlf(content)) } else { Cow::Borrowed(content) };
    let content = content.as_ref();
    let lines = count_lines(content);
    // No commits yet: everything is uncommitted.
    let head = match git(root).args(["rev-parse", "-q", "--verify", "HEAD^{commit}"]).run_string() {
        Ok(h) if !h.trim().is_empty() => h.trim().to_string(),
        _ => return Ok(all_uncommitted(lines)),
    };
    let key: Key = (root.to_path_buf(), rel.to_string(), head, sha256_hex(content.as_bytes()));
    if let Some(hit) = cache_get(&key) {
        return Ok(hit);
    }
    let out = git(root)
        .args(["blame", "--porcelain", "--contents", "-"])
        .paths([rel])
        .stdin(content.as_bytes().to_vec())
        .output()?;
    let mut res = if out.status.success() {
        parse(&out.stdout)
    } else {
        let err = out.error_message();
        // Untracked, newly added or (staged) renamed file: not in HEAD yet.
        if err.contains("no such path") {
            all_uncommitted(lines)
        } else {
            return Err(err);
        }
    };
    add_bodies(root, &mut res);
    cache_put(key, res.clone());
    Ok(res)
}

fn disk_is_crlf(root: &Path, rel: &str) -> bool {
    let Ok(Some(abs)) = resolve_inside(root, rel) else { return false };
    let mut buf = Vec::new();
    match std::fs::File::open(abs) {
        Ok(f) => f.take(64 * 1024).read_to_end(&mut buf).is_ok() && is_crlf(&buf),
        Err(_) => false,
    }
}

fn count_lines(s: &str) -> usize {
    if s.is_empty() {
        0
    } else {
        s.matches('\n').count() + usize::from(!s.ends_with('\n'))
    }
}

fn uncommitted() -> BlameCommit {
    BlameCommit {
        sha: ZERO.into(),
        author: String::new(),
        email: String::new(),
        time: 0,
        summary: String::new(),
        body: String::new(),
        uncommitted: true,
    }
}

fn all_uncommitted(lines: usize) -> BlameResult {
    if lines == 0 {
        return BlameResult::default();
    }
    BlameResult { commits: vec![uncommitted()], lines: vec![0; lines] }
}

/// Parse `git blame --porcelain`. Each line: a header `<sha> <orig> <final> [<n>]`, commit
/// fields the first time a sha appears, then the content line prefixed by a tab.
pub fn parse(raw: &[u8]) -> BlameResult {
    let mut res = BlameResult::default();
    let mut index: HashMap<String, u32> = HashMap::new();
    let mut cur: Option<u32> = None;
    let mut expect_header = true;
    for line in raw.split(|&b| b == b'\n') {
        if line.first() == Some(&b'\t') {
            expect_header = true;
            continue;
        }
        let text = String::from_utf8_lossy(line);
        if expect_header {
            let mut it = text.split(' ');
            let (Some(sha), Some(_orig), Some(fin)) = (it.next(), it.next(), it.next()) else { continue };
            let Ok(fin) = fin.parse::<usize>() else { continue };
            if sha.len() < 40 || fin == 0 {
                continue;
            }
            let idx = *index.entry(sha.to_string()).or_insert_with(|| {
                let mut c = if sha == ZERO { uncommitted() } else { BlameCommit { sha: sha.to_string(), ..uncommitted() } };
                c.uncommitted = sha == ZERO;
                res.commits.push(c);
                (res.commits.len() - 1) as u32
            });
            if res.lines.len() < fin {
                res.lines.resize(fin, idx);
            }
            res.lines[fin - 1] = idx;
            cur = Some(idx);
            expect_header = false;
            continue;
        }
        let Some(i) = cur else { continue };
        let c = &mut res.commits[i as usize];
        if c.uncommitted {
            continue; // "External file (--contents)" etc. is noise
        }
        if let Some(v) = text.strip_prefix("author ") {
            c.author = v.to_string();
        } else if let Some(v) = text.strip_prefix("author-mail ") {
            c.email = v.trim_start_matches('<').trim_end_matches('>').to_string();
        } else if let Some(v) = text.strip_prefix("author-time ") {
            c.time = v.trim().parse().unwrap_or(0);
        } else if let Some(v) = text.strip_prefix("summary ") {
            c.summary = v.to_string();
        }
    }
    res
}

/// Fill in full commit messages with a single `git log`. Failures just leave them empty.
fn add_bodies(root: &Path, res: &mut BlameResult) {
    let shas: Vec<&str> = res.commits.iter().filter(|c| !c.uncommitted).map(|c| c.sha.as_str()).collect();
    if shas.is_empty() {
        return;
    }
    let input = shas.join("\n") + "\n";
    let Ok(out) = git(root)
        .args(["log", "--no-walk=unsorted", "--stdin", "--no-color", "--format=%H%x00%B%x1e"])
        .stdin(input.into_bytes())
        .run()
    else {
        return;
    };
    let mut bodies: HashMap<String, String> = HashMap::new();
    for rec in String::from_utf8_lossy(&out).split('\u{1e}') {
        if let Some((sha, body)) = rec.trim_start_matches('\n').split_once('\0') {
            bodies.insert(sha.to_string(), body.trim_end().to_string());
        }
    }
    for c in &mut res.commits {
        if let Some(b) = bodies.remove(&c.sha) {
            c.body = b;
        }
    }
}

fn cache_get(key: &Key) -> Option<BlameResult> {
    let mut q = CACHE.lock().ok()?;
    let pos = q.iter().position(|(k, _)| k == key)?;
    let item = q.remove(pos)?;
    let r = item.1.clone();
    q.push_back(item);
    Some(r)
}

fn cache_put(key: Key, res: BlameResult) {
    if let Ok(mut q) = CACHE.lock() {
        q.retain(|(k, _)| k != &key);
        q.push_back((key, res));
        while q.len() > CACHE_SIZE {
            q.pop_front();
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_porcelain() {
        let a = "a".repeat(40);
        let raw = format!(
            "{a} 1 1 2\nauthor Ann\nauthor-mail <ann@x.io>\nauthor-time 1700000000\nauthor-tz +0000\nsummary First\nfilename f\n\tone\n\
             {a} 2 2\n\ttwo\n\
             {ZERO} 3 3 1\nauthor External file (--contents)\nauthor-mail <external.file>\nauthor-time 1\nsummary x\nfilename f\n\tnew\n"
        );
        let r = parse(raw.as_bytes());
        assert_eq!(r.lines, vec![0, 0, 1]);
        assert_eq!(r.commits[0].author, "Ann");
        assert_eq!(r.commits[0].email, "ann@x.io");
        assert_eq!(r.commits[0].time, 1_700_000_000);
        assert_eq!(r.commits[0].summary, "First");
        assert!(!r.commits[0].uncommitted);
        assert!(r.commits[1].uncommitted);
        assert_eq!(r.commits[1].author, "");
    }

    #[test]
    fn counts_lines() {
        assert_eq!(count_lines(""), 0);
        assert_eq!(count_lines("a"), 1);
        assert_eq!(count_lines("a\n"), 1);
        assert_eq!(count_lines("a\nb"), 2);
    }
}
