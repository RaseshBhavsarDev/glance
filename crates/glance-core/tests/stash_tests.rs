mod common;
use common::{s, Repo};
use glance_core::git::stash::{self, PushMode};
use glance_core::git::status::status;
use glance_core::{ChangeCode, ReadResult};

fn base() -> Repo {
    let r = Repo::new();
    r.write("a.txt", "a\n");
    r.write("dir/b ü.txt", "b\n");
    r.write("keep.txt", "k\n");
    r.commit_all("init");
    r
}

fn text(r: &ReadResult) -> &str {
    match r {
        ReadResult::Text { content, .. } => content,
        other => panic!("not text: {other:?}"),
    }
}

#[test]
fn stash_one_file_then_pop_it_back() {
    let r = base();
    r.write("a.txt", "a2\n");
    r.write("dir/b ü.txt", "b2\n");
    // A file name that would be a glob or magic pathspec if it weren't literal.
    r.write("*.txt", "star\n");
    r.write(":(top)x", "magic\n");
    stash::push(r.path(), PushMode::IncludeUntracked, &s(&["dir/b ü.txt"]), "only b").unwrap();
    assert!(r.path().join("*.txt").exists() && r.path().join(":(top)x").exists());
    let st = status(r.path()).unwrap();
    let mut left: Vec<&str> = st.unstaged.iter().map(|c| c.path.as_str()).collect();
    left.sort();
    assert_eq!(left, vec!["*.txt", ":(top)x", "a.txt"]);
    let list = stash::list(r.path()).unwrap();
    assert_eq!(list.len(), 1);
    assert_eq!(list[0].index, 0);
    assert_eq!(list[0].message, "On main: only b");
    let files = stash::show(r.path(), &list[0].sha).unwrap();
    assert_eq!(files.len(), 1);
    assert_eq!(files[0].path, "dir/b ü.txt");
    // Stash a single untracked file whose name is a glob.
    stash::push(r.path(), PushMode::IncludeUntracked, &s(&["*.txt"]), "").unwrap();
    assert!(!r.path().join("*.txt").exists());
    assert!(r.path().join("a.txt").exists() && r.path().join(":(top)x").exists());
    stash::apply(r.path(), 0, &stash::list(r.path()).unwrap()[0].sha, true).unwrap();
    assert!(r.path().join("*.txt").exists());
    let d = stash::diff_sides(r.path(), &list[0].sha, "dir/b ü.txt", None, false).unwrap();
    assert_eq!((text(&d.original), text(&d.modified)), ("b\n", "b2\n"));
    stash::apply(r.path(), 0, &list[0].sha, true).unwrap();
    assert!(stash::list(r.path()).unwrap().is_empty());
    assert_eq!(std::fs::read_to_string(r.path().join("dir/b ü.txt")).unwrap(), "b2\n");
}

#[test]
fn tracked_leaves_untracked_and_include_untracked_takes_them() {
    let r = base();
    r.write("new.txt", "n\n");
    // Only an untracked file: plain Stash has nothing to do.
    let e = stash::push(r.path(), PushMode::Tracked, &[], "").unwrap_err();
    assert!(e.contains("no tracked changes"), "{e}");
    r.write("a.txt", "a2\n");
    stash::push(r.path(), PushMode::Tracked, &[], "").unwrap();
    assert!(r.path().join("new.txt").exists());
    let l = stash::list(r.path()).unwrap();
    assert!(l[0].message.starts_with("WIP on main:"), "{}", l[0].message);
    stash::push(r.path(), PushMode::IncludeUntracked, &[], "with new").unwrap();
    assert!(!r.path().join("new.txt").exists());
    let l = stash::list(r.path()).unwrap();
    assert_eq!(l.len(), 2);
    let files = stash::show(r.path(), &l[0].sha).unwrap();
    assert_eq!(files.len(), 1);
    assert_eq!((files[0].path.as_str(), files[0].code), ("new.txt", ChangeCode::U));
    let d = stash::diff_sides(r.path(), &l[0].sha, "new.txt", None, true).unwrap();
    assert_eq!(d.original, ReadResult::Missing);
    assert_eq!(text(&d.modified), "n\n");
    // Apply keeps the stash.
    stash::apply(r.path(), 0, &l[0].sha, false).unwrap();
    assert!(r.path().join("new.txt").exists());
    assert_eq!(stash::list(r.path()).unwrap().len(), 2);
}

#[test]
fn staged_only_leaves_unstaged() {
    let r = base();
    r.write("a.txt", "a2\n");
    r.git(&["add", "a.txt"]);
    r.write("keep.txt", "k2\n");
    let msg = "quote \" and 'apostrophe' --not-an-option";
    stash::push(r.path(), PushMode::Staged, &[], msg).unwrap();
    let st = status(r.path()).unwrap();
    assert!(st.staged.is_empty());
    assert_eq!(st.unstaged.len(), 1);
    assert_eq!(st.unstaged[0].path, "keep.txt");
    assert_eq!(stash::list(r.path()).unwrap()[0].message, format!("On main: {msg}"));
}

#[test]
fn pop_conflict_keeps_the_stash() {
    let r = base();
    r.write("a.txt", "stashed\n");
    stash::push(r.path(), PushMode::Tracked, &[], "").unwrap();
    r.write("a.txt", "committed\n");
    r.commit_all("other");
    let l = stash::list(r.path()).unwrap();
    let e = stash::apply(r.path(), 0, &l[0].sha, true).unwrap_err();
    assert!(e.to_lowercase().contains("conflict"), "{e}");
    assert_eq!(stash::list(r.path()).unwrap().len(), 1);
    // Local changes in the way: git refuses before touching anything.
    let r = base();
    r.write("a.txt", "one\n");
    stash::push(r.path(), PushMode::Tracked, &[], "").unwrap();
    r.write("a.txt", "dirty\n");
    let l = stash::list(r.path()).unwrap();
    assert!(stash::apply(r.path(), 0, &l[0].sha, false).is_err());
    assert_eq!(std::fs::read_to_string(r.path().join("a.txt")).unwrap(), "dirty\n");
}

#[test]
fn shifted_index_is_refused() {
    let r = base();
    r.write("a.txt", "1\n");
    stash::push(r.path(), PushMode::Tracked, &[], "first").unwrap();
    let old = stash::list(r.path()).unwrap()[0].clone();
    // A stash made elsewhere (e.g. the terminal) shifts "first" to stash@{1}.
    r.write("a.txt", "2\n");
    r.git(&["stash", "push", "-m", "second"]);
    let e = stash::drop(r.path(), 0, &old.sha).unwrap_err();
    assert!(e.contains("changed"), "{e}");
    assert_eq!(stash::list(r.path()).unwrap().len(), 2);
    stash::drop(r.path(), 1, &old.sha).unwrap();
    let l = stash::list(r.path()).unwrap();
    assert_eq!(l.len(), 1);
    assert_eq!(l[0].message, "On main: second");
    assert!(stash::drop(r.path(), 0, "not-a-sha").is_err());
}

#[test]
fn renames_deletes_and_bad_input() {
    let r = base();
    r.git(&["mv", "a.txt", "moved.txt"]);
    std::fs::remove_file(r.path().join("keep.txt")).unwrap();
    stash::push(r.path(), PushMode::Tracked, &[], "").unwrap();
    let l = stash::list(r.path()).unwrap();
    let files = stash::show(r.path(), &l[0].sha).unwrap();
    let rn = files.iter().find(|f| f.code == ChangeCode::R).expect("rename");
    assert_eq!((rn.path.as_str(), rn.orig_path.as_deref()), ("moved.txt", Some("a.txt")));
    assert!(files.iter().any(|f| f.code == ChangeCode::D && f.path == "keep.txt"));
    let d = stash::diff_sides(r.path(), &l[0].sha, "keep.txt", None, false).unwrap();
    assert_eq!(d.modified, ReadResult::Missing);
    assert!(stash::push(r.path(), PushMode::Tracked, &s(&["../x"]), "").is_err());
    assert!(stash::diff_sides(r.path(), &l[0].sha, "../x", None, false).is_err());
}

#[test]
fn no_commit_repo() {
    let r = Repo::new();
    r.write("a.txt", "a\n");
    assert!(stash::list(r.path()).unwrap().is_empty());
    assert!(stash::push(r.path(), PushMode::IncludeUntracked, &[], "").is_err());
}
