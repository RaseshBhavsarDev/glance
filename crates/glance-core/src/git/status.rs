//! `git status --porcelain=v2 -z --branch --untracked-files=all` → `Status`.
use super::resolve::git;
use crate::types::{Change, ChangeCode, Status};
use std::path::Path;

pub fn status(root: &Path) -> Result<Status, String> {
    let out = git(root)
        .args(["status", "--porcelain=v2", "-z", "--branch", "--untracked-files=all"])
        .run()?;
    let mut st = parse(&out);
    st.op = super::op::detect(root, st.branch.as_deref());
    Ok(st)
}

/// Parse NUL-separated porcelain v2 output.
pub fn parse(raw: &[u8]) -> Status {
    let mut st = Status { has_commits: true, ..Default::default() };
    let mut fields = raw.split(|&b| b == 0).map(|f| String::from_utf8_lossy(f).into_owned());

    while let Some(rec) = fields.next() {
        if rec.is_empty() {
            continue;
        }
        let mut chars = rec.chars();
        let kind = chars.next().unwrap();
        match kind {
            '#' => header(&mut st, &rec),
            '1' => {
                // 1 XY sub mH mI mW hH hI path
                let parts: Vec<&str> = rec.splitn(9, ' ').collect();
                if parts.len() == 9 {
                    push_xy(&mut st, parts[1], parts[8], None);
                }
            }
            '2' => {
                // 2 XY sub mH mI mW hH hI Xscore path \0 origPath
                let parts: Vec<&str> = rec.splitn(10, ' ').collect();
                let orig = fields.next();
                if parts.len() == 10 {
                    push_xy(&mut st, parts[1], parts[9], orig);
                }
            }
            'u' => {
                // u XY sub m1 m2 m3 mW h1 h2 h3 path
                let parts: Vec<&str> = rec.splitn(11, ' ').collect();
                if parts.len() == 11 {
                    st.unstaged.push(Change { path: parts[10].to_string(), orig_path: None, code: ChangeCode::Conflict });
                }
            }
            '?' => {
                if let Some(p) = rec.get(2..) {
                    st.unstaged.push(Change { path: p.to_string(), orig_path: None, code: ChangeCode::U });
                }
            }
            _ => {} // '!' ignored entries, unknown
        }
    }
    st
}

fn header(st: &mut Status, rec: &str) {
    let mut it = rec.splitn(3, ' ');
    let _hash = it.next();
    let key = it.next().unwrap_or("");
    let val = it.next().unwrap_or("").trim();
    match key {
        "branch.oid" => {
            if val == "(initial)" {
                st.has_commits = false;
                st.head = None;
            } else {
                st.head = Some(val.chars().take(7).collect());
            }
        }
        "branch.head" => st.branch = (val != "(detached)").then(|| val.to_string()),
        "branch.upstream" => st.upstream = Some(val.to_string()),
        "branch.ab" => {
            for part in val.split_whitespace() {
                if let Some(n) = part.strip_prefix('+') {
                    st.ahead = n.parse().unwrap_or(0);
                } else if let Some(n) = part.strip_prefix('-') {
                    st.behind = n.parse().unwrap_or(0);
                }
            }
        }
        _ => {}
    }
}

fn push_xy(st: &mut Status, xy: &str, path: &str, orig: Option<String>) {
    let mut c = xy.chars();
    let (x, y) = (c.next().unwrap_or('.'), c.next().unwrap_or('.'));
    if x == 'U' || y == 'U' {
        st.unstaged.push(Change { path: path.into(), orig_path: None, code: ChangeCode::Conflict });
        return;
    }
    if let Some(code) = ChangeCode::from_char(x) {
        let orig_path = if matches!(code, ChangeCode::R | ChangeCode::C) { orig.clone() } else { None };
        st.staged.push(Change { path: path.into(), orig_path, code });
    }
    if let Some(code) = ChangeCode::from_char(y) {
        // Worktree vs index: the index already holds `path`, so no origPath
        // unless the rename itself is unstaged (intent-to-add renames).
        let orig_path = if matches!(code, ChangeCode::R | ChangeCode::C) { orig } else { None };
        st.unstaged.push(Change { path: path.into(), orig_path, code });
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_fixture() {
        let raw = b"# branch.oid 1234567890abcdef\0# branch.head main\0# branch.upstream origin/main\0# branch.ab +2 -3\0\
1 .M N... 100644 100644 100644 aaa bbb dir/with space.txt\0\
1 MM N... 100644 100644 100644 aaa bbb both.rs\0\
2 R. N... 100644 100644 100644 aaa bbb R100 new name.rs\0old name.rs\0\
u UU N... 100644 100644 100644 100644 a b c conf.txt\0\
? caf\xc3\xa9 \xe2\x9c\x93.md\0";
        let s = parse(raw);
        assert_eq!(s.branch.as_deref(), Some("main"));
        assert_eq!(s.head.as_deref(), Some("1234567"));
        assert!(s.has_commits);
        assert_eq!(s.upstream.as_deref(), Some("origin/main"));
        assert_eq!((s.ahead, s.behind), (2, 3));
        assert_eq!(s.staged.len(), 2);
        assert_eq!(s.staged[1], Change { path: "new name.rs".into(), orig_path: Some("old name.rs".into()), code: ChangeCode::R });
        let un: Vec<_> = s.unstaged.iter().map(|c| (c.path.as_str(), c.code)).collect();
        assert_eq!(
            un,
            vec![
                ("dir/with space.txt", ChangeCode::M),
                ("both.rs", ChangeCode::M),
                ("conf.txt", ChangeCode::Conflict),
                ("café ✓.md", ChangeCode::U)
            ]
        );
    }

    #[test]
    fn initial_and_detached() {
        let s = parse(b"# branch.oid (initial)\0# branch.head main\0");
        assert!(!s.has_commits);
        assert_eq!(s.head, None);
        let s = parse(b"# branch.oid abcdef0123\0# branch.head (detached)\0");
        assert_eq!(s.branch, None);
        assert!(s.has_commits);
    }
}
