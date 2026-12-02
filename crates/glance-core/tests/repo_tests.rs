mod common;
use common::{s, Repo};
use glance_core::git::{branch, diff::diff_sides, ops, status::status};
use glance_core::{fs, recent, search, ChangeCode, ReadResult, SearchOpts};

fn text(c: &str) -> ReadResult {
    ReadResult::Text { content: c.into(), hash: fs::sha256_hex(c.as_bytes()) }
}

fn codes(v: &[glance_core::Change]) -> Vec<(String, ChangeCode)> {
    v.iter().map(|c| (c.path.clone(), c.code)).collect()
}

#[test]
fn no_commit_repo_status_unstage_commit() {
    let r = Repo::new();
    r.write("a.txt", "hello\n");
    let st = status(r.path()).unwrap();
    assert!(!st.has_commits);
    assert_eq!(st.head, None);
    assert_eq!(st.branch.as_deref(), Some("main"));
    assert_eq!(codes(&st.unstaged), vec![("a.txt".into(), ChangeCode::U)]);

    ops::stage(r.path(), &s(&["a.txt"])).unwrap();
    let st = status(r.path()).unwrap();
    assert_eq!(codes(&st.staged), vec![("a.txt".into(), ChangeCode::A)]);
    // staged diff in a no-commit repo: missing ↔ index
    let d = diff_sides(r.path(), "a.txt", true, None).unwrap();
    assert_eq!(d.original, ReadResult::Missing);
    assert_eq!(d.modified, text("hello\n"));

    ops::unstage(r.path(), &s(&["a.txt"])).unwrap();
    let st = status(r.path()).unwrap();
    assert!(st.staged.is_empty());
    assert_eq!(codes(&st.unstaged), vec![("a.txt".into(), ChangeCode::U)]);
    assert!(r.root.join("a.txt").exists());

    let oid = ops::commit(r.path(), "first", true).unwrap();
    assert!(oid.len() >= 7);
    let st = status(r.path()).unwrap();
    assert!(st.has_commits);
    assert_eq!(st.head.as_deref(), Some(&oid[..7]));
    assert!(st.staged.is_empty() && st.unstaged.is_empty());
}

#[test]
fn renames_deletions_untracked_unicode() {
    let r = Repo::new();
    r.write("old name.txt", "same content here\nline2\nline3\n");
    r.write("gone.txt", "bye\n");
    r.write("keep.txt", "k\n");
    r.commit_all("init");
    r.git(&["mv", "old name.txt", "new name.txt"]);
    r.git(&["rm", "-q", "gone.txt"]);
    std::fs::remove_file(r.root.join("keep.txt")).unwrap();
    r.write("dir with space/café ✓.md", "u\n");

    let st = status(r.path()).unwrap();
    let ren = st.staged.iter().find(|c| c.code == ChangeCode::R).unwrap();
    assert_eq!(ren.path, "new name.txt");
    assert_eq!(ren.orig_path.as_deref(), Some("old name.txt"));
    assert!(st.staged.iter().any(|c| c.path == "gone.txt" && c.code == ChangeCode::D));
    assert!(st.unstaged.iter().any(|c| c.path == "keep.txt" && c.code == ChangeCode::D));
    assert!(st.unstaged.iter().any(|c| c.path == "dir with space/café ✓.md" && c.code == ChangeCode::U));

    let d = diff_sides(r.path(), "new name.txt", true, Some("old name.txt")).unwrap();
    assert_eq!(d.original, d.modified);
    let d = diff_sides(r.path(), "gone.txt", true, None).unwrap();
    assert_eq!((d.original, d.modified), (text("bye\n"), ReadResult::Missing));
    let d = diff_sides(r.path(), "keep.txt", false, None).unwrap();
    assert_eq!((d.original, d.modified), (text("k\n"), ReadResult::Missing));
    let d = diff_sides(r.path(), "dir with space/café ✓.md", false, None).unwrap();
    assert_eq!((d.original, d.modified), (ReadResult::Missing, text("u\n")));

    // Unstaging the rename restores both sides.
    ops::unstage(r.path(), &s(&["new name.txt"])).unwrap();
    let st = status(r.path()).unwrap();
    assert!(!st.staged.iter().any(|c| c.path.contains("name")));
    assert!(st.unstaged.iter().any(|c| c.path == "old name.txt" && c.code == ChangeCode::D));
    assert!(st.unstaged.iter().any(|c| c.path == "new name.txt" && c.code == ChangeCode::U));

    let files = fs::list_files(r.path()).unwrap();
    assert!(files.contains(&"dir with space/café ✓.md".to_string()));
    assert_eq!(files.iter().filter(|f| *f == "new name.txt").count(), 1);
}

#[test]
fn staged_and_unstaged_same_file() {
    let r = Repo::new();
    r.write("f.txt", "v1\n");
    r.commit_all("init");
    r.write("f.txt", "v2\n");
    ops::stage(r.path(), &s(&["f.txt"])).unwrap();
    r.write("f.txt", "v3\n");
    let st = status(r.path()).unwrap();
    assert_eq!(codes(&st.staged), vec![("f.txt".into(), ChangeCode::M)]);
    assert_eq!(codes(&st.unstaged), vec![("f.txt".into(), ChangeCode::M)]);
    let d = diff_sides(r.path(), "f.txt", true, None).unwrap();
    assert_eq!((d.original, d.modified), (text("v1\n"), text("v2\n")));
    let d = diff_sides(r.path(), "f.txt", false, None).unwrap();
    assert_eq!((d.original, d.modified), (text("v2\n"), text("v3\n")));

    ops::discard(r.path(), &s(&["f.txt"])).unwrap();
    assert_eq!(std::fs::read_to_string(r.root.join("f.txt")).unwrap(), "v2\n");
}

#[test]
fn detached_head_and_branches() {
    let r = Repo::new();
    r.write("a", "1\n");
    r.commit_all("one");
    r.git(&["branch", "feat"]);
    r.git(&["remote", "add", "origin", "/nonexistent/repo.git"]);
    r.git(&["update-ref", "refs/remotes/origin/feat2", "HEAD"]);
    r.git(&["symbolic-ref", "refs/remotes/origin/HEAD", "refs/remotes/origin/feat2"]);
    let b = branch::branches(r.path()).unwrap();
    let names: Vec<_> = b.iter().map(|b| (b.name.as_str(), b.current, b.remote)).collect();
    assert_eq!(names, vec![("feat", false, false), ("main", true, false), ("origin/feat2", false, true)]);

    branch::switch(r.path(), "feat").unwrap();
    assert_eq!(status(r.path()).unwrap().branch.as_deref(), Some("feat"));
    branch::switch(r.path(), "origin/feat2").unwrap();
    assert_eq!(status(r.path()).unwrap().branch.as_deref(), Some("feat2"));
    let st = status(r.path()).unwrap();
    assert_eq!(st.upstream.as_deref(), Some("origin/feat2"));
    assert_eq!((st.ahead, st.behind), (0, 0));

    r.git(&["checkout", "-q", "--detach"]);
    let st = status(r.path()).unwrap();
    assert_eq!(st.branch, None);
    assert!(st.head.is_some());
    assert!(branch::switch(r.path(), "--force").is_err());
}

#[test]
fn binary_and_large_files() {
    let r = Repo::new();
    r.write("img.bin", [0u8, 1, 2, 3, 0, 255]);
    r.write("big.txt", vec![b'a'; 2 * 1024 * 1024 + 1]);
    r.commit_all("bin");
    assert_eq!(fs::read_file(r.path(), "img.bin").unwrap(), ReadResult::Binary { size: 6 });
    assert!(matches!(fs::read_file(r.path(), "big.txt").unwrap(), ReadResult::TooLarge { .. }));
    r.write("img.bin", [0u8, 9]);
    let d = diff_sides(r.path(), "img.bin", false, None).unwrap();
    assert_eq!(d.original, ReadResult::Binary { size: 6 });
    assert_eq!(d.modified, ReadResult::Binary { size: 2 });
    let d = diff_sides(r.path(), "big.txt", false, None).unwrap();
    assert!(matches!(d.original, ReadResult::TooLarge { .. }));
}

#[test]
fn read_file_guard() {
    let r = Repo::new();
    r.write("a.txt", "x");
    assert!(fs::read_file(r.path(), "../etc/passwd").is_err());
    assert!(fs::read_file(r.path(), "/etc/passwd").is_err());
    assert_eq!(fs::read_file(r.path(), "nope.txt").unwrap(), ReadResult::Missing);
    #[cfg(unix)]
    {
        std::os::unix::fs::symlink("/etc", r.root.join("evil")).unwrap();
        assert!(fs::read_file(r.path(), "evil/hostname").is_err());
    }
}

#[test]
fn commit_multiline_message() {
    let r = Repo::new();
    r.write("a", "1\n");
    let msg = "Subject line\n\nBody with \"quotes\" and $HOME and `ticks`\n# not a comment\n- bullet";
    ops::commit(r.path(), msg, true).unwrap();
    let got = r.git(&["log", "-1", "--format=%B"]);
    assert_eq!(got.trim_end(), msg);
    assert!(ops::commit(r.path(), "   \n", true).is_err());
    // Nothing to commit → git's message surfaces as error
    assert!(ops::commit(r.path(), "again", false).is_err());
}

#[test]
fn discard_untracked_and_deleted() {
    let r = Repo::new();
    r.write("t.txt", "t\n");
    r.commit_all("init");
    std::fs::remove_file(r.root.join("t.txt")).unwrap();
    ops::discard(r.path(), &s(&["t.txt"])).unwrap();
    assert!(r.root.join("t.txt").exists());
    r.write("junk.txt", "j");
    match ops::discard(r.path(), &s(&["junk.txt"])) {
        Ok(()) => assert!(!r.root.join("junk.txt").exists()),
        // Some CI sandboxes have no usable Trash; just make sure the error is sane.
        Err(e) => assert!(e.contains("Trash"), "{e}"),
    }
}

#[test]
fn search_behaviour() {
    let r = Repo::new();
    r.write("src/a.rs", "fn Foo() {}\nlet foobar = 1;\n");
    r.write("b b.txt", "foo\n");
    r.commit_all("init");
    r.write("new.txt", "foo untracked\n");
    r.write("bin.dat", b"foo\0bin".to_vec());

    let res = search::search(r.path(), "zzz_nothing", SearchOpts::default()).unwrap();
    assert!(res.files.is_empty() && !res.truncated);

    let res = search::search(r.path(), "foo", SearchOpts::default()).unwrap();
    let files: Vec<_> = res.files.iter().map(|f| f.path.as_str()).collect();
    assert_eq!(files, vec!["b b.txt", "new.txt", "src/a.rs"]);
    let a = res.files.iter().find(|f| f.path == "src/a.rs").unwrap();
    assert_eq!(a.matches.iter().map(|m| m.line).collect::<Vec<_>>(), vec![1, 2]);

    let cs = SearchOpts { case_sensitive: true, ..Default::default() };
    let res = search::search(r.path(), "Foo", cs).unwrap();
    assert_eq!(res.files.len(), 1);

    let ww = SearchOpts { whole_word: true, case_sensitive: true, ..Default::default() };
    let res = search::search(r.path(), "foo", ww).unwrap();
    let files: Vec<_> = res.files.iter().map(|f| f.path.as_str()).collect();
    assert_eq!(files, vec!["b b.txt", "new.txt"]);

    // literal vs regex
    assert!(search::search(r.path(), "f.o(", SearchOpts::default()).unwrap().files.is_empty());
    let re = SearchOpts { regex: true, ..Default::default() };
    assert_eq!(search::search(r.path(), "^let fo+bar", re).unwrap().files.len(), 1);
    assert!(search::search(r.path(), "(", re).is_err());
}

#[test]
fn search_cap() {
    let r = Repo::new();
    r.write("many.txt", "hit\n".repeat(2500));
    let res = search::search(r.path(), "hit", SearchOpts::default()).unwrap();
    assert!(res.truncated);
    assert_eq!(res.files[0].matches.len(), 2000);
}

#[test]
fn recent_list() {
    let d = tempfile::tempdir().unwrap();
    assert!(recent::load(d.path()).is_empty());
    for i in 0..12 {
        recent::add(d.path(), &format!("/p{i}"), &format!("p{i}")).unwrap();
    }
    recent::add(d.path(), "/p5", "p5").unwrap();
    let v = recent::load(d.path());
    assert_eq!(v.len(), 10);
    assert_eq!(v[0].path, "/p5");
    assert_eq!(v[1].path, "/p11");
    assert_eq!(v.iter().filter(|r| r.path == "/p5").count(), 1);
}

#[test]
fn open_plain_folder_list_search_init() {
    let d = tempfile::tempdir().unwrap();
    let root = d.path().canonicalize().unwrap();
    let w = |rel: &str, c: &str| {
        let p = root.join(rel);
        std::fs::create_dir_all(p.parent().unwrap()).unwrap();
        std::fs::write(p, c).unwrap();
    };
    w("src/a.txt", "hello world\n");
    w("node_modules/x/b.txt", "hello deps\n");
    w("notes/c.md", "say hello\n");
    w("skip/d.txt", "hello ignored\n");
    w(".gitignore", "skip/\n");

    let (r, info) = glance_core::repo::open(&root).unwrap();
    assert_eq!(r, root);
    assert!(!info.git);

    let mut files = fs::list_files(&root).unwrap();
    files.sort();
    assert_eq!(files, vec![".gitignore", "notes/c.md", "skip/d.txt", "src/a.txt"]);

    let opts = SearchOpts { case_sensitive: false, regex: false, whole_word: false };
    let res = search::search(&root, "hello", opts).unwrap();
    let mut hits: Vec<String> = res.files.iter().map(|f| f.path.clone()).collect();
    hits.sort();
    assert_eq!(hits, vec!["notes/c.md", "src/a.txt"]); // node_modules and .gitignored skip/ excluded

    glance_core::repo::init(&root).unwrap();
    let (_, info) = glance_core::repo::open(&root).unwrap();
    assert!(info.git);
    assert!(glance_core::repo::init(&root).is_err());
}

#[test]
fn open_repo_resolves_top_level() {
    let r = Repo::new();
    std::fs::create_dir(r.root.join("sub")).unwrap();
    let (root, info) = glance_core::repo::open(&r.root.join("sub")).unwrap();
    assert_eq!(root, r.root);
    assert_eq!(info.name, r.root.file_name().unwrap().to_string_lossy());
}

#[test]
fn watcher_reports_changes() {
    use std::sync::mpsc;
    use std::time::Duration;
    let r = Repo::new();
    r.write("a.txt", "1");
    r.commit_all("init");
    let (tx, rx) = mpsc::channel();
    let tx = std::sync::Mutex::new(tx);
    let h = glance_core::watcher::watch(r.path(), move |ev| {
        let _ = tx.lock().unwrap().send(ev);
    })
    .unwrap();
    std::thread::sleep(Duration::from_millis(200));
    r.write("node_modules/x.js", "ignored");
    r.write("new.txt", "n");
    let mut ev = rx.recv_timeout(Duration::from_secs(5)).expect("event");
    while !ev.paths.contains(&"new.txt".to_string()) {
        ev = rx.recv_timeout(Duration::from_secs(5)).expect("event with new.txt");
    }
    assert!(ev.paths.contains(&"new.txt".to_string()), "{ev:?}");
    assert!(ev.tree_changed);
    assert!(!ev.paths.iter().any(|p| p.contains("node_modules")));
    while rx.recv_timeout(Duration::from_millis(400)).is_ok() {}

    r.git(&["add", "new.txt"]);
    let mut git_changed = false;
    while let Ok(ev) = rx.recv_timeout(Duration::from_secs(3)) {
        if ev.git_changed {
            git_changed = true;
            break;
        }
    }
    assert!(git_changed);
    drop(h);
}

#[test]
fn push_and_pull_with_local_remote() {
    use glance_core::git::remote;
    let bare = tempfile::tempdir().unwrap();
    std::process::Command::new("git").args(["init", "-q", "--bare"]).arg(bare.path()).status().unwrap();
    let r = Repo::new();
    r.git(&["remote", "add", "origin", bare.path().to_str().unwrap()]);
    r.write("a", "1\n");
    r.commit_all("one");
    assert!(!remote::has_upstream(r.path()));
    remote::push(r.path()).unwrap();
    assert!(remote::has_upstream(r.path()));
    let st = status(r.path()).unwrap();
    assert_eq!(st.upstream.as_deref(), Some("origin/main"));
    r.write("a", "2\n");
    r.commit_all("two");
    assert_eq!(status(r.path()).unwrap().ahead, 1);
    remote::push(r.path()).unwrap();
    assert!(!remote::pull(r.path()).unwrap().is_empty());
}

#[test]
fn discard_paths_are_literal_and_scoped() {
    let r = Repo::new();
    r.write("a*", "1\n");
    r.write("ab", "1\n");
    r.write("sub/c.txt", "1\n");
    r.commit_all("init");
    r.write("a*", "2\n");
    r.write("ab", "2\n");
    r.write("sub/c.txt", "2\n");
    // `a*` must not glob-match `ab`.
    ops::discard(r.path(), &s(&["a*"])).unwrap();
    assert_eq!(std::fs::read_to_string(r.root.join("a*")).unwrap(), "1\n");
    assert_eq!(std::fs::read_to_string(r.root.join("ab")).unwrap(), "2\n");
    // Pathspec magic / whole-dir / "." / traversal are refused, nothing restored.
    for bad in [".", "sub", ":(top)ab", ":/ab", "../x", "/etc/hosts"] {
        assert!(ops::discard(r.path(), &s(&[bad])).is_err(), "{bad}");
    }
    assert_eq!(std::fs::read_to_string(r.root.join("ab")).unwrap(), "2\n");
    assert_eq!(std::fs::read_to_string(r.root.join("sub/c.txt")).unwrap(), "2\n");
}

#[test]
fn stage_is_literal() {
    let r = Repo::new();
    r.write("x", "x");
    r.commit_all("init");
    r.write("a?", "1");
    r.write("ab", "1");
    ops::stage(r.path(), &s(&["a?"])).unwrap();
    let st = status(r.path()).unwrap();
    let staged: Vec<_> = st.staged.iter().map(|c| c.path.as_str()).collect();
    assert_eq!(staged, vec!["a?"]);
}

#[cfg(unix)]
#[test]
fn timeout_kills_hook_children_and_returns() {
    // A pre-commit hook that leaves a grandchild holding stdout must not hang us.
    let r = Repo::new();
    r.write("f", "1");
    r.git(&["add", "f"]);
    let hook = r.root.join(".git/hooks/pre-commit");
    std::fs::create_dir_all(hook.parent().unwrap()).unwrap();
    std::fs::write(&hook, "#!/bin/sh\n(sleep 30) &\nexit 0\n").unwrap();
    use std::os::unix::fs::PermissionsExt;
    std::fs::set_permissions(&hook, std::fs::Permissions::from_mode(0o755)).unwrap();
    let t = std::time::Instant::now();
    ops::commit(r.path(), "msg", false).unwrap();
    assert!(t.elapsed() < std::time::Duration::from_secs(15), "{:?}", t.elapsed());
}

#[test]
fn read_image_guards() {
    use glance_core::media::read_image;
    let r = Repo::new();
    let png = b"\x89PNG\r\n\x1a\n\0\0\0\rIHDR".to_vec();
    std::fs::create_dir_all(r.root.join("img")).unwrap();
    std::fs::write(r.root.join("img/a.png"), &png).unwrap();
    std::fs::write(r.root.join("img/fake.png"), b"<script>").unwrap();
    std::fs::write(r.root.join("img/a.svg"), "<?xml version=\"1.0\"?><svg/>").unwrap();
    std::fs::write(r.root.join("img/bad.svg"), "<html><script>x</script>").unwrap();
    std::fs::write(r.root.join("notes.txt"), "hi").unwrap();
    let url = read_image(r.path(), "img/a.png").unwrap();
    assert!(url.starts_with("data:image/png;base64,iVBORw0KGgo"));
    assert!(read_image(r.path(), "img/a.svg").unwrap().starts_with("data:image/svg+xml;base64,"));
    assert!(read_image(r.path(), "IMG/../img/a.png").is_err()); // `..` rejected
    assert!(read_image(r.path(), "img/fake.png").is_err()); // wrong magic
    assert!(read_image(r.path(), "img/bad.svg").is_err());
    assert!(read_image(r.path(), "notes.txt").is_err()); // wrong type
    assert!(read_image(r.path(), "img/missing.png").is_err());
    assert!(read_image(r.path(), "../x.png").is_err());
    assert!(read_image(r.path(), "/etc/x.png").is_err());
    // oversize
    let mut big = png.clone();
    big.resize(10 * 1024 * 1024 + 1, 0);
    std::fs::write(r.root.join("big.png"), &big).unwrap();
    assert!(read_image(r.path(), "big.png").unwrap_err().contains("too large"));
    #[cfg(unix)]
    {
        let outside = tempfile::tempdir().unwrap();
        std::fs::write(outside.path().join("o.png"), &png).unwrap();
        std::os::unix::fs::symlink(outside.path().join("o.png"), r.root.join("esc.png")).unwrap();
        assert!(read_image(r.path(), "esc.png").unwrap_err().contains("escapes"));
        std::os::unix::fs::symlink(outside.path(), r.root.join("escdir")).unwrap();
        assert!(read_image(r.path(), "escdir/o.png").is_err());
    }
}

#[test]
fn line_stats_staged_unstaged_untracked() {
    use glance_core::git::numstat::line_stats;
    let r = Repo::new();
    r.write("a.txt", "one\ntwo\nthree\n");
    r.commit_all("init");
    r.write("a.txt", "one\nTWO\nthree\nfour\n");
    r.git(&["add", "a.txt"]);
    r.write("a.txt", "one\nTWO\nthree\nfour\nfive\n");
    r.write("new.txt", "x\ny");
    r.write("bin.dat", b"\x00\x01\x02".to_vec());
    let v = line_stats(r.path()).unwrap();
    let get = |p: &str, staged: bool| v.iter().find(|s| s.path == p && s.staged == staged).map(|s| (s.added, s.removed));
    assert_eq!(get("a.txt", true), Some((Some(2), Some(1))));
    assert_eq!(get("a.txt", false), Some((Some(1), Some(0))));
    assert_eq!(get("new.txt", false), Some((Some(2), Some(0))));
    assert_eq!(get("bin.dat", false), Some((None, None)));
}

#[test]
fn line_stats_no_commit_repo() {
    use glance_core::git::numstat::line_stats;
    let r = Repo::new();
    r.write("a.txt", "a\nb\n");
    r.git(&["add", "a.txt"]);
    let v = line_stats(r.path()).unwrap();
    assert!(v.iter().any(|s| s.path == "a.txt" && s.staged && s.added == Some(2)));
}
