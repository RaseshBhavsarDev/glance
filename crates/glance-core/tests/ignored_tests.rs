mod common;
use common::Repo;
use glance_core::fs;

#[test]
fn ignored_files_and_folders_listed_and_lazy() {
    let r = Repo::new();
    r.write(".gitignore", ".env\nnode_modules/\n*.log\n");
    r.write("src/a.ts", "a\n");
    r.write(".env", "SECRET=1\n");
    r.write("src/debug.log", "x\n");
    r.write("node_modules/pkg/index.js", "x\n");
    r.write("node_modules/pkg/sub/deep.js", "x\n");

    // Normal listing still hides ignored entries (quick open / search stay clean).
    let files = fs::list_files(r.path()).unwrap();
    assert!(files.contains(&".gitignore".to_string()) && files.contains(&"src/a.ts".to_string()));
    assert!(!files.iter().any(|f| f == ".env" || f.ends_with(".log") || f.starts_with("node_modules")));

    let mut ig = fs::list_ignored(r.path()).unwrap();
    ig.files.sort();
    assert_eq!(ig.files, vec![".env".to_string(), "src/debug.log".to_string()]);
    // A wholly ignored folder is one entry; git doesn't list what's inside it.
    assert_eq!(ig.dirs, vec!["node_modules".to_string()]);

    let l = fs::list_dir(r.path(), "node_modules").unwrap();
    assert_eq!(l.dirs, vec!["pkg".to_string()]);
    assert!(l.files.is_empty());
    let l = fs::list_dir(r.path(), "node_modules/pkg").unwrap();
    assert_eq!((l.dirs, l.files), (vec!["sub".to_string()], vec!["index.js".to_string()]));
    assert!(fs::list_dir(r.path(), "../outside").is_err());
    assert!(fs::list_dir(r.path(), "nope").is_err());
}

#[test]
fn plain_folder_reports_skipped_folders() {
    let d = tempfile::tempdir().unwrap();
    let root = d.path().canonicalize().unwrap();
    for (rel, c) in [("a.txt", "a"), ("node_modules/x/i.js", "x"), ("web/dist/out.js", "x")] {
        let p = root.join(rel);
        std::fs::create_dir_all(p.parent().unwrap()).unwrap();
        std::fs::write(p, c).unwrap();
    }
    let mut ig = fs::list_ignored(&root).unwrap();
    ig.dirs.sort();
    assert_eq!(ig.dirs, vec!["node_modules".to_string(), "web/dist".to_string()]);
    assert!(ig.files.is_empty());
}
