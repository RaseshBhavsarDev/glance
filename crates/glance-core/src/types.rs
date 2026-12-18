//! IPC types. Mirrors glance/CONTRACT.md exactly.
use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RepoInfo {
    pub root: String,
    pub name: String,
    /// false = plain folder (no `.git`): files, search and editing work; git features are off.
    pub git: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RecentRepo {
    pub path: String,
    pub name: String,
    /// unix ms
    pub opened_at: u64,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum ReadResult {
    Text { content: String, hash: String },
    Binary { size: u64 },
    TooLarge { size: u64 },
    Missing,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub enum ChangeCode {
    M,
    A,
    D,
    R,
    C,
    T,
    /// Untracked
    U,
    /// Conflict
    #[serde(rename = "!")]
    Conflict,
}

impl ChangeCode {
    pub fn from_char(c: char) -> Option<Self> {
        Some(match c {
            'M' => Self::M,
            'A' => Self::A,
            'D' => Self::D,
            'R' => Self::R,
            'C' => Self::C,
            'T' => Self::T,
            'U' => Self::Conflict, // 'U' inside an XY pair means unmerged
            '?' => Self::U,
            _ => return None,
        })
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Change {
    pub path: String,
    pub orig_path: Option<String>,
    pub code: ChangeCode,
}

/// Added/removed line counts for one changed file (M12). `None` = binary or not counted.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LineStat {
    pub path: String,
    pub staged: bool,
    pub added: Option<u32>,
    pub removed: Option<u32>,
}

/// One commit referenced by a blame (M14). `uncommitted` = lines not in HEAD yet (all-zero sha).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BlameCommit {
    pub sha: String,
    pub author: String,
    pub email: String,
    /// Author time, unix seconds.
    pub time: i64,
    pub summary: String,
    /// Full commit message (empty for uncommitted lines or if it couldn't be read).
    pub body: String,
    pub uncommitted: bool,
}

/// Blame of a file's current contents (M14). `lines[i]` (line i+1) indexes `commits`.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BlameResult {
    pub commits: Vec<BlameCommit>,
    pub lines: Vec<u32>,
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Status {
    pub branch: Option<String>,
    pub head: Option<String>,
    pub has_commits: bool,
    pub upstream: Option<String>,
    pub ahead: u32,
    pub behind: u32,
    pub staged: Vec<Change>,
    pub unstaged: Vec<Change>,
    /// M18: merge / rebase / cherry-pick / revert in progress (None = none).
    #[serde(default)]
    pub op: Option<RepoOp>,
}

/// M18: which multi-step git operation is in progress.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum OpKind {
    Merge,
    Rebase,
    CherryPick,
    Revert,
}

/// M18: an operation in progress, for the "Merging X into Y" box.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RepoOp {
    pub kind: OpKind,
    /// What is coming in: merged branch, picked/reverted commit ("abc1234 subject"), or the
    /// rebase's target (`onto`).
    pub incoming: Option<String>,
    /// Where it lands: current branch (merge/pick/revert) or the branch being rebased.
    pub current: Option<String>,
    /// Prepared commit message (`.git/MERGE_MSG`, comment lines removed). None for rebase.
    pub message: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DiffSides {
    pub original: ReadResult,
    pub modified: ReadResult,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Branch {
    pub name: String,
    pub current: bool,
    pub remote: bool,
}

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SearchOpts {
    pub case_sensitive: bool,
    pub regex: bool,
    pub whole_word: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SearchMatch {
    /// 1-based
    pub line: u32,
    pub text: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SearchFile {
    pub path: String,
    pub matches: Vec<SearchMatch>,
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SearchResult {
    pub files: Vec<SearchFile>,
    pub truncated: bool,
}

/// Go to Definition (M20): one place that looks like it defines the name. Best first.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DefHit {
    /// repo-relative, `/`-separated
    pub path: String,
    /// 1-based
    pub line: u32,
    /// 1-based character column of the name
    pub col: u32,
    /// the line, trimmed (≤ 500 chars)
    pub text: String,
    /// higher is better; only the order is meaningful
    pub score: i32,
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RepoChanged {
    pub paths: Vec<String>,
    pub git_changed: bool,
    pub tree_changed: bool,
}

/// One `git stash` entry (M15). `index` is n in `stash@{n}`; `time` is unix seconds.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StashEntry {
    pub sha: String,
    pub index: u32,
    pub time: i64,
    pub message: String,
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn serde_shapes_match_contract() {
        assert_eq!(
            serde_json::to_value(ReadResult::TooLarge { size: 3 }).unwrap(),
            json!({"kind":"tooLarge","size":3})
        );
        assert_eq!(serde_json::to_value(ReadResult::Missing).unwrap(), json!({"kind":"missing"}));
        assert_eq!(
            serde_json::to_value(Change { path: "b".into(), orig_path: Some("a".into()), code: ChangeCode::Conflict }).unwrap(),
            json!({"path":"b","origPath":"a","code":"!"})
        );
        assert_eq!(serde_json::to_value(ChangeCode::U).unwrap(), json!("U"));
        let s = serde_json::to_value(Status::default()).unwrap();
        assert!(s.get("hasCommits").is_some());
        let o: SearchOpts = serde_json::from_value(json!({"caseSensitive":true,"regex":false,"wholeWord":true})).unwrap();
        assert!(o.case_sensitive && o.whole_word);
        assert!(serde_json::to_value(RepoChanged::default()).unwrap().get("treeChanged").is_some());
        assert!(serde_json::to_value(RecentRepo{path:"p".into(),name:"n".into(),opened_at:1}).unwrap().get("openedAt").is_some());
    }
}

/// Git-ignored entries for the Files tree, shown dimmed. A wholly ignored folder is one entry in
/// `dirs` (e.g. `node_modules`) and is listed lazily with `list_dir` when expanded.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Ignored {
    pub files: Vec<String>,
    pub dirs: Vec<String>,
}

/// One folder's direct children (names only), for lazily listed ignored folders.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DirListing {
    pub dirs: Vec<String>,
    pub files: Vec<String>,
}

/// 1.0 history: one commit in `git log`. `time` is unix seconds (author date).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CommitInfo {
    pub sha: String,
    pub short: String,
    pub parents: Vec<String>,
    pub author: String,
    pub email: String,
    pub time: i64,
    /// Decorations like "HEAD -> main", "origin/main", "tag: v1".
    pub refs: Vec<String>,
    pub subject: String,
}

/// 1.0 "Committing as": what git will use in this repo. `scope` = local / global / system.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Identity {
    pub name: Option<String>,
    pub email: Option<String>,
    pub scope: Option<String>,
}
