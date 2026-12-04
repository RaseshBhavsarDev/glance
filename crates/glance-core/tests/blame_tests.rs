mod common;
use common::Repo;
use glance_core::git::blame::blame;

fn commit_as(r: &Repo, name: &str, email: &str, msg: &str) {
    r.git(&["add", "-A"]);
    r.git(&["-c", &format!("user.name={name}"), "-c", &format!("user.email={email}"), "commit", "-q", "-m", msg]);
}

#[test]
fn blames_authors_and_uncommitted_edits() {
    let r = Repo::new();
    r.write("src/a b ü.ts", "one\ntwo\nthree\n");
    commit_as(&r, "Ann", "ann@x.io", "First\n\nLonger body.");
    r.write("src/a b ü.ts", "one\nTWO\nthree\n");
    commit_as(&r, "Bob", "bob@x.io", "Second");
    // Unsaved/uncommitted edit: a new line 2, as the editor would send it.
    let res = blame(r.path(), "src/a b ü.ts", "one\nfresh\nTWO\nthree\n").unwrap();
    assert_eq!(res.lines.len(), 4);
    let who = |i: usize| &res.commits[res.lines[i] as usize];
    assert_eq!(who(0).author, "Ann");
    assert_eq!(who(0).summary, "First");
    assert_eq!(who(0).body, "First\n\nLonger body.");
    assert!(who(1).uncommitted);
    assert_eq!(who(2).author, "Bob");
    assert_eq!(who(2).email, "bob@x.io");
    assert!(who(2).time > 0);
    assert_eq!(who(3).author, "Ann");
    // Cached second call gives the same result.
    assert_eq!(blame(r.path(), "src/a b ü.ts", "one\nfresh\nTWO\nthree\n").unwrap(), res);
}

#[test]
fn untracked_and_no_commit_repos_are_all_uncommitted() {
    let r = Repo::new();
    let res = blame(r.path(), "new.txt", "a\nb\n").unwrap();
    assert_eq!(res.lines, vec![0, 0]);
    assert!(res.commits[0].uncommitted);
    r.write("x", "x\n");
    r.commit_all("init");
    let res = blame(r.path(), "untracked.txt", "a\n").unwrap();
    assert_eq!(res.lines, vec![0]);
    assert!(res.commits[0].uncommitted);
    assert!(blame(r.path(), "empty.txt", "").unwrap().lines.is_empty());
}

#[test]
fn rejects_bad_paths() {
    let r = Repo::new();
    r.write("x", "x\n");
    r.commit_all("init");
    for bad in ["../x", "/etc/passwd", ""] {
        assert!(blame(r.path(), bad, "x").is_err(), "{bad}");
    }
    // Pathspec magic is literal, never a glob.
    assert!(blame(r.path(), "*", "x\n").unwrap().commits[0].uncommitted);
}

#[test]
fn crlf_file_matches_head() {
    let r = Repo::new();
    r.write("w.txt", "a\r\nb\r\n");
    r.commit_all("crlf");
    // The editor sends `\n`; lines must still match the committed CRLF ones.
    let res = blame(r.path(), "w.txt", "a\nb\n").unwrap();
    assert_eq!(res.lines.len(), 2);
    assert!(res.commits.iter().all(|c| !c.uncommitted), "{res:?}");
}
