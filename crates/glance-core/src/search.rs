//! Full-text search via `git grep`, streamed and capped.
use crate::git::git;
use crate::git::resolve::LOCAL_TIMEOUT;
use crate::types::{SearchFile, SearchMatch, SearchOpts, SearchResult};
use std::io::{BufRead, BufReader, Read};
use std::path::Path;
use std::sync::mpsc;
use std::time::Instant;

pub const MAX_MATCHES: usize = 2000;
const MAX_LINE_CHARS: usize = 500;

pub fn search(root: &Path, query: &str, opts: SearchOpts) -> Result<SearchResult, String> {
    if query.is_empty() {
        return Ok(SearchResult::default());
    }
    let plain = !crate::repo::is_git(root);
    let mut g = if plain {
        // Plain folder: search the files on disk, honouring any .gitignore files.
        git(root).args(["grep", "--no-index", "--exclude-standard", "-n", "-I", "-z", "--no-color"])
    } else {
        git(root).args(["grep", "-n", "-I", "-z", "--untracked", "--full-name", "--no-color"])
    };
    if !opts.case_sensitive {
        g = g.arg("-i");
    }
    g = g.arg(if opts.regex { "-E" } else { "-F" });
    if opts.whole_word {
        g = g.arg("-w");
    }
    g = g.arg("-e").arg(query);
    if plain {
        g = g.internal_pathspec_magic().arg("--").arg(".");
        for d in ["node_modules", "target", "dist", "build", ".next", ".venv", "venv", "__pycache__"] {
            g = g.arg(format!(":(exclude,glob)**/{d}/**"));
        }
    }
    let mut child = g
        .command()?
        .spawn()
        .map_err(|e| format!("Failed to run git: {e}"))?;

    // Drain stderr in the background so git never blocks on it.
    let mut stderr = child.stderr.take().ok_or("git stderr unavailable")?;
    let err_t = std::thread::spawn(move || {
        let mut s = String::new();
        let _ = stderr.read_to_string(&mut s);
        s
    });

    // Lines arrive over a channel so we can enforce a deadline and the cap.
    let stdout = child.stdout.take().ok_or("git stdout unavailable")?;
    let (tx, rx) = mpsc::channel::<Vec<u8>>();
    std::thread::spawn(move || {
        let mut r = BufReader::new(stdout);
        loop {
            let mut buf = Vec::new();
            match r.read_until(b'\n', &mut buf) {
                Ok(0) | Err(_) => break,
                Ok(_) => {
                    if tx.send(buf).is_err() {
                        break;
                    }
                }
            }
        }
    });

    let deadline = Instant::now() + LOCAL_TIMEOUT;
    let mut res = SearchResult::default();
    let mut count = 0usize;
    let mut timed_out = false;
    loop {
        let left = deadline.saturating_duration_since(Instant::now());
        match rx.recv_timeout(left) {
            Ok(line) => {
                if let Some((path, m)) = parse_line(&line) {
                    if count >= MAX_MATCHES {
                        res.truncated = true;
                        break;
                    }
                    count += 1;
                    match res.files.last_mut() {
                        Some(f) if f.path == path => f.matches.push(m),
                        _ => res.files.push(SearchFile { path, matches: vec![m] }),
                    }
                }
            }
            Err(mpsc::RecvTimeoutError::Disconnected) => break,
            Err(mpsc::RecvTimeoutError::Timeout) => {
                timed_out = true;
                break;
            }
        }
    }
    let early = res.truncated || timed_out;
    if early {
        crate::git::resolve::kill_tree(&mut child);
    }
    let status = child.wait().map_err(|e| e.to_string())?;
    let err = err_t.join().unwrap_or_default();
    if timed_out {
        res.truncated = true;
        return Ok(res);
    }
    if early {
        return Ok(res);
    }
    match status.code() {
        Some(0) | Some(1) => Ok(res), // 1 = no matches
        _ => {
            let e = err.trim();
            Err(if e.is_empty() { format!("git grep failed ({status})") } else { e.to_string() })
        }
    }
}

/// `path\0line\0text\n`
fn parse_line(raw: &[u8]) -> Option<(String, SearchMatch)> {
    let raw = raw.strip_suffix(b"\n").unwrap_or(raw);
    let mut it = raw.splitn(3, |&b| b == 0);
    let path = String::from_utf8_lossy(it.next()?).into_owned();
    let line: u32 = std::str::from_utf8(it.next()?).ok()?.parse().ok()?;
    let text = String::from_utf8_lossy(it.next().unwrap_or(b""));
    let text = text.strip_suffix('\r').unwrap_or(&text);
    let text: String = if text.chars().count() > MAX_LINE_CHARS {
        text.chars().take(MAX_LINE_CHARS).collect()
    } else {
        text.to_string()
    };
    Some((path, SearchMatch { line, text }))
}

#[cfg(test)]
mod tests {
    #[test]
    fn parse_line() {
        let (p, m) = super::parse_line(b"a b.rs\x0012\x00  let x = 1;\n").unwrap();
        assert_eq!(p, "a b.rs");
        assert_eq!(m.line, 12);
        assert_eq!(m.text, "  let x = 1;");
    }
}
