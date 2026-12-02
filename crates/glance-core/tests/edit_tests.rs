mod common;
use common::{s, Repo};
use glance_core::edit::*;
use glance_core::fs::{read_file, sha256_hex};
use glance_core::ReadResult;
use std::fs;

fn hash_of(r: &Repo, rel: &str) -> String {
    match read_file(r.path(), rel).unwrap() {
        ReadResult::Text { hash, .. } => hash,
        o => panic!("{o:?}"),
    }
}

fn no_temp(r: &Repo, dir: &str) {
    let left: Vec<_> = fs::read_dir(r.path().join(dir))
        .unwrap()
        .filter_map(|e| e.ok())
        .map(|e| e.file_name().to_string_lossy().into_owned())
        .filter(|n| n.contains(".glance-"))
        .collect();
    assert!(left.is_empty(), "temp files left: {left:?}");
}

#[test]
fn rejects_traversal_and_git() {
    let r = Repo::new();
    for bad in ["../x", "a/../../x", "/etc/passwd", "", ".", ".git/config", ".git/hooks/pre-commit", "sub/.GIT/x", ".git"] {
        assert!(write_file(r.path(), bad, "x", None).is_err(), "write {bad}");
        assert!(create_file(r.path(), bad).is_err(), "create {bad}");
        assert!(create_dir(r.path(), bad).is_err(), "mkdir {bad}");
    }
    assert!(rename_path(r.path(), ".git", "g").is_err());
    assert!(delete_paths(r.path(), &s(&[".git"])).is_err());
    assert!(duplicate_path(r.path(), ".git").is_err());
    assert!(!r.path().join("x").exists());
}

#[cfg(unix)]
#[test]
fn rejects_symlink_escapes() {
    let r = Repo::new();
    let outside = tempfile::tempdir().unwrap();
    fs::write(outside.path().join("secret"), "s").unwrap();
    std::os::unix::fs::symlink(outside.path(), r.path().join("out")).unwrap();
    std::os::unix::fs::symlink(outside.path().join("secret"), r.path().join("lnk")).unwrap();
    std::os::unix::fs::symlink(r.path().join(".git"), r.path().join("g")).unwrap();
    // dir symlink leaving the repo
    assert!(write_file(r.path(), "out/new", "x", None).is_err());
    assert!(create_file(r.path(), "out/new").is_err());
    assert!(rename_path(r.path(), "out/secret", "stolen").is_err());
    assert!(!outside.path().join("new").exists());
    // file symlink leaving the repo
    assert!(write_file(r.path(), "lnk", "pwned", None).is_err());
    assert_eq!(fs::read_to_string(outside.path().join("secret")).unwrap(), "s");
    // symlink into .git
    assert!(write_file(r.path(), "g/config", "x", None).is_err());
    // in-repo symlink: writes the target, keeps the link
    r.write("real.txt", "a");
    std::os::unix::fs::symlink("real.txt", r.path().join("alias")).unwrap();
    write_file(r.path(), "alias", "b", None).unwrap();
    assert_eq!(fs::read_to_string(r.path().join("real.txt")).unwrap(), "b");
    assert!(fs::symlink_metadata(r.path().join("alias")).unwrap().file_type().is_symlink());
}

#[test]
fn write_conflict_and_hash() {
    let r = Repo::new();
    r.write("a.txt", "one\n");
    let h = hash_of(&r, "a.txt");
    assert_eq!(h, sha256_hex(b"one\n"));
    let h2 = write_file(r.path(), "a.txt", "two\n", Some(&h)).unwrap();
    assert_eq!(h2, sha256_hex(b"two\n"));
    assert_eq!(hash_of(&r, "a.txt"), h2);
    // stale hash → CONFLICT, file untouched
    let e = write_file(r.path(), "a.txt", "three\n", Some(&h)).unwrap_err();
    assert!(e.starts_with("CONFLICT:"), "{e}");
    assert_eq!(fs::read_to_string(r.path().join("a.txt")).unwrap(), "two\n");
    // deleted on disk with expected hash → CONFLICT
    let e = write_file(r.path(), "gone.txt", "x", Some(&h)).unwrap_err();
    assert!(e.starts_with("CONFLICT:"));
    // null → overwrite / create
    write_file(r.path(), "a.txt", "four\n", None).unwrap();
    write_file(r.path(), "new.txt", "n", None).unwrap();
    assert_eq!(fs::read_to_string(r.path().join("new.txt")).unwrap(), "n");
    // parent must exist
    assert!(write_file(r.path(), "nodir/x.txt", "x", None).is_err());
    // size cap
    let big = "x".repeat(MAX_WRITE + 1);
    assert!(write_file(r.path(), "big.txt", &big, None).is_err());
    assert!(!r.path().join("big.txt").exists());
    no_temp(&r, ".");
}

#[test]
fn crlf_round_trip() {
    let r = Repo::new();
    r.write("w.txt", "a\r\nb\r\n");
    let h = write_file(r.path(), "w.txt", "a\nb\nc\n", None).unwrap();
    assert_eq!(fs::read(r.path().join("w.txt")).unwrap(), b"a\r\nb\r\nc\r\n");
    assert_eq!(h, sha256_hex(b"a\r\nb\r\nc\r\n"));
    r.write("u.txt", "a\nb\n");
    write_file(r.path(), "u.txt", "x\ny\n", None).unwrap();
    assert_eq!(fs::read(r.path().join("u.txt")).unwrap(), b"x\ny\n");
}

#[cfg(unix)]
#[test]
fn permissions_preserved() {
    use std::os::unix::fs::PermissionsExt;
    let r = Repo::new();
    r.write("run.sh", "#!/bin/sh\n");
    fs::set_permissions(r.path().join("run.sh"), fs::Permissions::from_mode(0o751)).unwrap();
    write_file(r.path(), "run.sh", "#!/bin/sh\necho hi\n", None).unwrap();
    let mode = fs::metadata(r.path().join("run.sh")).unwrap().permissions().mode() & 0o777;
    assert_eq!(mode, 0o751);
}

#[cfg(unix)]
#[test]
fn atomic_no_temp_on_failure() {
    use std::os::unix::fs::PermissionsExt;
    let r = Repo::new();
    fs::create_dir(r.path().join("ro")).unwrap();
    r.write("ro/f.txt", "old");
    write_file(r.path(), "ro/f.txt", "new", None).unwrap();
    no_temp(&r, "ro");
    fs::set_permissions(r.path().join("ro"), fs::Permissions::from_mode(0o555)).unwrap();
    let res = write_file(r.path(), "ro/f.txt", "newer", None);
    fs::set_permissions(r.path().join("ro"), fs::Permissions::from_mode(0o755)).unwrap();
    if res.is_err() {
        // (root ignores dir permissions; only meaningful as non-root)
        assert_eq!(fs::read_to_string(r.path().join("ro/f.txt")).unwrap(), "new");
    }
    no_temp(&r, "ro");
}

#[test]
fn create_rename_duplicate() {
    let r = Repo::new();
    create_dir(r.path(), "d").unwrap();
    assert!(create_dir(r.path(), "d").is_err());
    create_file(r.path(), "d/a.txt").unwrap();
    assert!(create_file(r.path(), "d/a.txt").is_err());
    r.write("d/a.txt", "A");
    r.write("b.txt", "B");
    // rename onto existing fails
    assert!(rename_path(r.path(), "b.txt", "d/a.txt").is_err());
    assert_eq!(fs::read_to_string(r.path().join("d/a.txt")).unwrap(), "A");
    rename_path(r.path(), "b.txt", "d/b.txt").unwrap();
    assert!(r.path().join("d/b.txt").exists() && !r.path().join("b.txt").exists());
    assert!(rename_path(r.path(), "missing", "x").is_err());
    assert!(rename_path(r.path(), "d", "d/inner").is_err());
    // duplicate naming
    assert_eq!(duplicate_path(r.path(), "d/a.txt").unwrap(), "d/a copy.txt");
    assert_eq!(duplicate_path(r.path(), "d/a.txt").unwrap(), "d/a copy 2.txt");
    assert_eq!(fs::read_to_string(r.path().join("d/a copy 2.txt")).unwrap(), "A");
    // folder duplicate is recursive
    assert_eq!(duplicate_path(r.path(), "d").unwrap(), "d copy");
    assert_eq!(fs::read_to_string(r.path().join("d copy/b.txt")).unwrap(), "B");
    assert!(existing(r.path(), "d copy/a copy.txt").is_ok());
    assert!(existing(r.path(), "nope").is_err());
}

#[test]
fn delete_moves_to_trash() {
    let r = Repo::new();
    r.write("t.txt", "x");
    r.write("dd/y.txt", "y");
    assert!(delete_paths(r.path(), &s(&["t.txt", "missing"])).is_err());
    assert!(r.path().join("t.txt").exists(), "nothing deleted when one path is invalid");
    match delete_paths(r.path(), &s(&["t.txt", "dd"])) {
        Ok(()) => assert!(!r.path().join("t.txt").exists() && !r.path().join("dd").exists()),
        // No usable trash on this machine (e.g. tmp on a different mount): skip.
        Err(e) => eprintln!("skipping trash check: {e}"),
    }
}
