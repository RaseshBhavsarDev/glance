//! 1.0 Settings: one plain JSON file (`settings.json` in the app config folder). Unknown keys
//! are kept, so hand edits survive. The UI owns defaults; this only reads and writes.
use serde_json::{Map, Value};
use std::path::Path;

pub fn read(path: &Path) -> Value {
    match std::fs::read_to_string(path) {
        Ok(s) => serde_json::from_str::<Value>(&s).ok().filter(Value::is_object).unwrap_or_else(|| Value::Object(Map::new())),
        Err(_) => Value::Object(Map::new()),
    }
}

/// Merge `patch` (top-level keys; null removes a key) into the file and return the result.
pub fn update(path: &Path, patch: &Value) -> Result<Value, String> {
    let Some(p) = patch.as_object() else { return Err("Settings must be an object.".into()) };
    let mut cur = read(path);
    let obj = cur.as_object_mut().expect("object");
    for (k, v) in p {
        if v.is_null() {
            obj.remove(k);
        } else {
            obj.insert(k.clone(), v.clone());
        }
    }
    if let Some(dir) = path.parent() {
        std::fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    }
    let tmp = path.with_extension("json.tmp");
    let text = serde_json::to_string_pretty(&cur).map_err(|e| e.to_string())? + "\n";
    std::fs::write(&tmp, text).map_err(|e| e.to_string())?;
    std::fs::rename(&tmp, path).map_err(|e| e.to_string())?;
    Ok(cur)
}
