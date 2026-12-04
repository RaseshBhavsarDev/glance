//! M18: merge / rebase / cherry-pick state, abort, continue, commit guard.
mod common;
use common::Repo;
use glance_core::git::{op, ops, stash};
use glance_core::git::status::status;
use glance_core::{ChangeCode, OpKind};
use std::process::Command;

/// main and `feature` both change line 2 of a.txt.
fn diverged() -> Repo {
    let r = Repo::new();
    r.write("a.txt", "one\ntwo\nthree\n");
    r.commit_all("init");
    r.git(&["checkout", "-q", "-b", "feature/x"]);
    r.write("a.txt", "one\nTWO feature\nthree\n");
    r.commit_all("feature change");
    r.git(&["checkout", "-q", "main"]);
    r.write("a.txt", "one\nTWO main\nthree\n");
    r.commit_all("main change");
    r
}

/// Run git expecting failure (a conflict).
fn git_fails(r: &Repo, args: &[&str]) {
    let o = Command::new("git").current_dir(r.path()).args(args).env("GIT_EDITOR", "true").output().unwrap();
    assert!(!o.status.success(), "expected a conflict from git {args:?}");
}

fn conflicted(r: &Repo) -> Vec<String> {
    status(r.path()).unwrap().unstaged.into_iter().filter(|c| c.code == ChangeCode::Conflict).map(|c| c.path).collect()
}

#[test]
fn no_op_on_clean_repo() {
    let r = diverged();
    assert_eq!(status(r.path()).unwrap().op, None);
}

#[test]
fn merge_conflict_detect_resolve_commit() {
    let r = diverged();
    git_fails(&r, &["merge", "feature/x"]);
    let st = status(r.path()).unwrap();
    let o = st.op.clone().expect("merge in progress");
    assert_eq!(o.kind, OpKind::Merge);
    assert_eq!(o.incoming.as_deref(), Some("feature/x"));
    assert_eq!(o.current.as_deref(), Some("main"));
    assert!(o.message.as_deref().unwrap().starts_with("Merge branch 'feature/x'"));
    assert!(!o.message.as_deref().unwrap().contains('#'));
    assert_eq!(conflicted(&r), vec!["a.txt"]);

    // Commit with "stage all" must not stage the markers.
    let e = ops::commit(r.path(), "x", true).unwrap_err();
    assert!(e.contains("Resolve"), "{e}");

    r.write("a.txt", "one\nTWO both\nthree\n");
    ops::stage(r.path(), &["a.txt".to_string()]).unwrap();
    assert!(conflicted(&r).is_empty());
    ops::commit(r.path(), &o.message.unwrap(), false).unwrap();
    let st = status(r.path()).unwrap();
    assert_eq!(st.op, None);
    let parents = r.git(&["rev-list", "--parents", "-n", "1", "HEAD"]);
    assert_eq!(parents.split_whitespace().count(), 3, "merge commit has two parents");
}

#[test]
fn merge_abort_restores() {
    let r = diverged();
    git_fails(&r, &["merge", "feature/x"]);
    op::abort(r.path()).unwrap();
    let st = status(r.path()).unwrap();
    assert_eq!(st.op, None);
    assert!(st.unstaged.is_empty() && st.staged.is_empty());
    assert_eq!(std::fs::read_to_string(r.path().join("a.txt")).unwrap(), "one\nTWO main\nthree\n");
    assert!(op::abort(r.path()).is_err(), "nothing left to abort");
}

#[test]
fn rebase_conflict_continue() {
    let r = diverged();
    r.git(&["checkout", "-q", "feature/x"]);
    git_fails(&r, &["rebase", "main"]);
    let o = status(r.path()).unwrap().op.expect("rebase in progress");
    assert_eq!(o.kind, OpKind::Rebase);
    assert_eq!(o.current.as_deref(), Some("feature/x"));
    assert_eq!(o.incoming.as_deref(), Some("main"));
    assert!(op::continue_op(r.path()).unwrap_err().contains("Resolve"));
    r.write("a.txt", "one\nTWO rebased\nthree\n");
    ops::stage(r.path(), &["a.txt".to_string()]).unwrap();
    op::continue_op(r.path()).unwrap();
    let st = status(r.path()).unwrap();
    assert_eq!(st.op, None);
    assert_eq!(st.branch.as_deref(), Some("feature/x"));
    assert_eq!(r.git(&["log", "-1", "--format=%s"]).trim(), "feature change");
}

#[test]
fn rebase_abort() {
    let r = diverged();
    r.git(&["checkout", "-q", "feature/x"]);
    git_fails(&r, &["rebase", "main"]);
    op::abort(r.path()).unwrap();
    let st = status(r.path()).unwrap();
    assert_eq!(st.op, None);
    assert_eq!(st.branch.as_deref(), Some("feature/x"));
}

#[test]
fn cherry_pick_conflict() {
    let r = diverged();
    let sha = r.git(&["rev-parse", "feature/x"]);
    git_fails(&r, &["cherry-pick", sha.trim()]);
    let o = status(r.path()).unwrap().op.expect("cherry-pick in progress");
    assert_eq!(o.kind, OpKind::CherryPick);
    assert!(o.incoming.as_deref().unwrap().ends_with("feature change"));
    assert!(op::continue_op(r.path()).is_err(), "cherry-pick finishes with Commit");
    op::abort(r.path()).unwrap();
    assert_eq!(status(r.path()).unwrap().op, None);
}

#[test]
fn stash_pop_conflict_has_no_op() {
    let r = diverged();
    r.write("a.txt", "one\nstashed\nthree\n");
    r.git(&["stash", "-q"]);
    r.write("a.txt", "one\nnew\nthree\n");
    r.commit_all("after stash");
    assert!(stash::apply(r.path(), 0, r.git(&["rev-parse", "stash@{0}"]).trim(), false).is_err());
    let st = status(r.path()).unwrap();
    assert_eq!(conflicted(&r), vec!["a.txt"]);
    assert_eq!(st.op, None, "nothing to abort after a stash conflict");
}
