//! Recent repositories, stored as JSON in a caller-supplied directory.
use crate::types::RecentRepo;
use std::path::Path;
use std::time::{SystemTime, UNIX_EPOCH};

pub const MAX_RECENT: usize = 10;
const FILE: &str = "recent.json";

pub fn load(dir: &Path) -> Vec<RecentRepo> {
    let mut v: Vec<RecentRepo> = std::fs::read(dir.join(FILE))
        .ok()
        .and_then(|b| serde_json::from_slice(&b).ok())
        .unwrap_or_default();
    v.sort_by(|a, b| b.opened_at.cmp(&a.opened_at));
    v.truncate(MAX_RECENT);
    v
}

pub fn save(dir: &Path, list: &[RecentRepo]) -> Result<(), String> {
    std::fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    let json = serde_json::to_vec_pretty(list).map_err(|e| e.to_string())?;
    let tmp = dir.join(format!("{FILE}.tmp"));
    std::fs::write(&tmp, json).map_err(|e| e.to_string())?;
    std::fs::rename(&tmp, dir.join(FILE)).map_err(|e| e.to_string())
}

pub fn now_ms() -> u64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_millis() as u64).unwrap_or(0)
}

/// Record `path` as opened now; dedupe, newest first, max 10. Returns the new list.
pub fn add(dir: &Path, path: &str, name: &str) -> Result<Vec<RecentRepo>, String> {
    let mut v = load(dir);
    let ts = now_ms().max(v.first().map(|r| r.opened_at + 1).unwrap_or(0));
    v.retain(|r| r.path != path);
    v.insert(0, RecentRepo { path: path.into(), name: name.into(), opened_at: ts });
    v.truncate(MAX_RECENT);
    save(dir, &v)?;
    Ok(v)
}
