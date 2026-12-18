//! 1.0 features: history, amend/undo, line staging via index content, branches, identity, settings.
mod common;
use common::Repo;
use glance_core::git::{branch, history, identity, ops, remote};
use glance_core::ChangeCode;

#[test]
fn history_files_and_sides() {
    let r = Repo::new();
    r.write("a.txt", "one\n");
    r.commit_all("first");
    r.write("a.txt", "one\ntwo\n");
    r.write("b.txt", "b\n");
    r.commit_all("second\n\nbody");
    let log = history::log(r.path(), None, 0, 50).unwrap();
    assert_eq!(log.len(), 2);
    assert_eq!(log[0].subject, "second");
    assert_eq!(log[0].author, "Test");
    assert!(log[0].refs.iter().any(|x| x.contains("main")));
    assert_eq!(history::log(r.path(), None, 1, 50).unwrap().len(), 1);
    let fh = history::log(r.path(), Some("b.txt"), 0, 50).unwrap();
    assert_eq!(fh.len(), 1);
    let files = history::files(r.path(), &log[0].sha).unwrap();
    assert_eq!(files.len(), 2);
    assert!(files.iter().any(|c| c.path == "b.txt" && c.code == ChangeCode::A));
    let root_files = history::files(r.path(), &log[1].sha).unwrap();
    assert_eq!(root_files.len(), 1);
    let d = history::diff_sides(r.path(), &log[0].sha, "a.txt", None).unwrap();
    assert!(matches!(d.original, glance_core::ReadResult::Text { ref content, .. } if content == "one\n"));
    let d = history::diff_sides(r.path(), &log[1].sha, "a.txt", None).unwrap();
    assert!(matches!(d.original, glance_core::ReadResult::Missing));
    assert_eq!(history::message(r.path(), &log[0].sha).unwrap(), "second\n\nbody");
    assert!(history::files(r.path(), "--all").is_err());
}

#[test]
fn rename_in_history() {
    let r = Repo::new();
    r.write("old.txt", "same content here\nline2\nline3\n");
    r.commit_all("first");
    r.git(&["mv", "old.txt", "new.txt"]);
    r.git(&["commit", "-q", "-m", "mv"]);
    let log = history::log(r.path(), None, 0, 5).unwrap();
    let f = history::files(r.path(), &log[0].sha).unwrap();
    assert_eq!(f[0].code, ChangeCode::R);
    assert_eq!(f[0].orig_path.as_deref(), Some("old.txt"));
    assert_eq!(history::log(r.path(), Some("new.txt"), 0, 5).unwrap().len(), 2);
}

#[test]
fn amend_and_undo() {
    let r = Repo::new();
    assert!(ops::undo_last_commit(r.path()).is_err());
    r.write("a.txt", "1\n");
    r.commit_all("first");
    r.write("a.txt", "2\n");
    ops::commit_with(r.path(), "first fixed", true, true).unwrap();
    let log = history::log(r.path(), None, 0, 5).unwrap();
    assert_eq!(log.len(), 1);
    assert_eq!(log[0].subject, "first fixed");
    r.write("b.txt", "b\n");
    r.commit_all("second");
    assert_eq!(ops::undo_last_commit(r.path()).unwrap(), "second");
    let st = glance_core::git::status::status(r.path()).unwrap();
    assert!(st.staged.iter().any(|c| c.path == "b.txt"));
    // Undo the very first commit: files stay staged, no commits left.
    assert_eq!(ops::undo_last_commit(r.path()).unwrap(), "first fixed");
    assert!(history::log(r.path(), None, 0, 5).unwrap().is_empty());
    let st = glance_core::git::status::status(r.path()).unwrap();
    assert_eq!(st.staged.len(), 2);
}

#[test]
fn set_index_content_stages_part() {
    let r = Repo::new();
    r.write("a.txt", "a\nb\nc\n");
    r.commit_all("first");
    r.write("a.txt", "A\nb\nC\n");
    ops::set_index_content(r.path(), "a.txt", "A\nb\nc\n").unwrap();
    let staged = r.git(&["diff", "--cached", "--unified=0"]);
    assert!(staged.contains("+A") && !staged.contains("+C"));
    let unstaged = r.git(&["diff", "--unified=0"]);
    assert!(unstaged.contains("+C") && !unstaged.contains("+A"));
    // New, untracked file: partial add.
    r.write("n.txt", "x\ny\n");
    ops::set_index_content(r.path(), "n.txt", "x\n").unwrap();
    assert_eq!(r.git(&["show", ":n.txt"]), "x\n");
    assert!(ops::set_index_content(r.path(), "../x", "").is_err());
}

#[test]
fn branch_create_rename_delete() {
    let r = Repo::new();
    r.write("a.txt", "1\n");
    r.commit_all("first");
    branch::create(r.path(), "feat/x", None, true).unwrap();
    assert!(branch::branches(r.path()).unwrap().iter().any(|b| b.name == "feat/x" && b.current));
    assert!(branch::create(r.path(), "feat/x", None, false).is_err());
    assert!(branch::create(r.path(), "bad..name", None, false).is_err());
    assert!(branch::create(r.path(), "-x", None, false).is_err());
    branch::create(r.path(), "other", Some("main"), false).unwrap();
    branch::rename(r.path(), "other", "renamed").unwrap();
    branch::delete(r.path(), "renamed", false).unwrap();
    assert!(!branch::branches(r.path()).unwrap().iter().any(|b| b.name == "renamed"));
    assert!(branch::delete(r.path(), "nope", false).is_err());
    assert_eq!(remote::fetch(r.path()).unwrap(), "");
}

#[test]
fn identity_reads_and_sets_local_only() {
    let r = Repo::new();
    let id = identity::identity(r.path()).unwrap();
    assert_eq!(id.name.as_deref(), Some("Test"));
    assert_eq!(id.email.as_deref(), Some("test@example.com"));
    identity::set_repo_identity(r.path(), "New Name", "new@example.com").unwrap();
    assert_eq!(r.git(&["config", "--local", "user.email"]).trim(), "new@example.com");
    assert!(identity::set_repo_identity(r.path(), "x", "noemail").is_err());
    assert!(identity::is_missing_identity_error("*** Please tell me who you are."));
}

#[test]
fn settings_merge() {
    let d = tempfile::tempdir().unwrap();
    let p = d.path().join("sub/settings.json");
    assert_eq!(glance_core::settings::read(&p), serde_json::json!({}));
    glance_core::settings::update(&p, &serde_json::json!({"a": 1, "b": 2})).unwrap();
    let v = glance_core::settings::update(&p, &serde_json::json!({"b": null, "c": "x"})).unwrap();
    assert_eq!(v, serde_json::json!({"a": 1, "c": "x"}));
    assert_eq!(glance_core::settings::read(&p), v);
}
