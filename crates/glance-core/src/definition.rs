//! Go to Definition (M20), search-based: no language server.
//!
//! `git grep` (the same plumbing as the Search panel) finds every whole-word occurrence of
//! the name; we keep only lines that look like they *define* it (function, class, method,
//! const, def, fn, func, type…) and rank them: same file, then files the caller says were
//! imported, then the same folder, then by path distance.
use crate::search;
use crate::types::{DefHit, SearchOpts};
use regex::Regex;
use std::path::Path;

/// At most this many candidates are returned (best first).
pub const MAX_HITS: usize = 20;

/// Files that mention names without defining code we can jump to.
const SKIP_EXT: &[&str] = &[
    "md", "mdx", "markdown", "txt", "rst", "json", "lock", "log", "csv", "tsv", "svg", "map", "snap", "html", "htm", "xml",
];

/// Statements that start with a call or an expression, never a definition.
const NOT_A_DEF_START: &[&str] = &[
    "return", "await", "new", "throw", "else", "if", "for", "while", "switch", "case", "yield", "delete", "typeof", "void",
    "this", "super", "print", "echo", "assert", "do", "elif", "with", "raise", "not", "and", "or", "in", "is", "go", "defer",
];

/// Kinds, roughly from most to least certain. The number is the base score.
struct Pattern {
    re: Regex,
    score: i32,
}

fn patterns(name: &str) -> Vec<Pattern> {
    let n = regex::escape(name);
    // Modifiers that may precede a method or field name.
    let mods = r"(?:(?:export|default|public|private|protected|internal|static|async|override|readonly|abstract|declare|get|set|final|virtual|open|suspend|inline|pub(?:\([^)]*\))?|unsafe|const|extern)\s+)*";
    let p = |s: String, score: i32| Pattern { re: Regex::new(&s).expect("definition regex"), score };
    vec![
        // function / class / interface / type / enum / struct / trait / def / fn / func …
        p(
            format!(r"\b(?:function\*?|class|interface|type|enum|struct|trait|union|def|fn|func|fun|module|namespace|record|object|protocol|extension|impl|sub|proc|macro_rules!)\s+(?:self\.)?(?P<n>{n})\b"),
            100,
        ),
        // Go method: func (r *T) Name(
        p(format!(r"\bfunc\s*\([^)]*\)\s*(?P<n>{n})\s*[\[(]"), 100),
        // SQL: create [or replace] function/procedure/table/view … name
        p(
            format!(r#"(?i)\bcreate\s+(?:or\s+replace\s+)?(?:function|procedure|table|view|type|trigger|materialized\s+view)\s+(?:if\s+not\s+exists\s+)?(?:[\w"]+\.)?"?(?P<n>{n})\b"#),
            90,
        ),
        // const / let / var / val name =   (also destructuring-free TS annotations)
        p(format!(r"\b(?:const|let|var|val|static)\s+(?:mut\s+)?(?P<n>{n})\b\s*(?::[^=]*)?(?:=|$|;)"), 80),
        // C/C++ macro
        p(format!(r"^\s*#\s*define\s+(?P<n>{n})\b"), 80),
        // Arrow function or function value as a field/property:  name = (…) =>   name: async function
        p(
            format!(r"^\s*{mods}(?P<n>{n})\s*[:=]\s*(?:async\s+)?(?:function\b|\([^)]*\)\s*(?::[^=]*)?=>|[A-Za-z_$][\w$]*\s*=>)"),
            75,
        ),
        // Method (class body / object literal): [mods] name(<…>)(…) … {   or a multi-line signature ending in "("
        p(format!(r"^\s*{mods}\*?(?P<n>{n})\s*(?:<[^>]*>)?\s*\((?:[^;]*\{{\s*$|[^;)]*$)"), 70),
        // Class field with a type:   name: Type;   (TS / Kotlin / Swift)
        p(format!(r"^\s*{mods}(?P<n>{n})\s*[?!]?:\s*[^=;]+;?\s*$"), 40),
    ]
}

fn ext(path: &str) -> &str {
    let file = path.rsplit('/').next().unwrap_or(path);
    file.rsplit_once('.').map(|(_, e)| e).unwrap_or("")
}

fn dir(path: &str) -> &str {
    path.rsplit_once('/').map(|(d, _)| d).unwrap_or("")
}

/// Number of folder steps between two files (0 = same folder).
fn distance(a: &str, b: &str) -> i32 {
    let da: Vec<&str> = dir(a).split('/').filter(|s| !s.is_empty()).collect();
    let db: Vec<&str> = dir(b).split('/').filter(|s| !s.is_empty()).collect();
    let common = da.iter().zip(&db).take_while(|(x, y)| x == y).count();
    (da.len() - common + db.len() - common) as i32
}

fn is_comment(t: &str) -> bool {
    let t = t.trim_start();
    t.starts_with("//") || t.starts_with("/*") || t.starts_with('*') || t.starts_with("--") || (t.starts_with('#') && !t.starts_with("#define") && !t.starts_with("# define"))
}

fn first_word(t: &str) -> &str {
    let t = t.trim_start();
    let end = t.find(|c: char| !(c.is_alphanumeric() || c == '_' || c == '$')).unwrap_or(t.len());
    &t[..end]
}

/// Character (UTF-16 would differ only for astral chars; names are ASCII in practice) column, 1-based.
fn char_col(text: &str, byte: usize) -> u32 {
    text[..byte].chars().count() as u32 + 1
}

/// Classify one line. `None` if it doesn't define `name`.
fn classify(pats: &[Pattern], text: &str) -> Option<(i32, u32)> {
    if is_comment(text) {
        return None;
    }
    let lead_is_stmt = NOT_A_DEF_START.contains(&first_word(text));
    for (i, p) in pats.iter().enumerate() {
        // The last three are "shape" patterns anchored at the line start; a statement keyword there means a call.
        if lead_is_stmt && i >= pats.len() - 3 {
            continue;
        }
        if let Some(c) = p.re.captures(text) {
            let m = c.name("n")?;
            return Some((p.score, char_col(text, m.start())));
        }
    }
    None
}

/// Rank candidates. `from` is the file the jump started in; `prefer` are files it imports the name
/// from; `nearby` are all files it imports (a method is often on an imported class).
pub fn rank(hits: &mut Vec<DefHit>, from: Option<&str>, prefer: &[String], nearby: &[String]) {
    for h in hits.iter_mut() {
        let mut s = h.score;
        if from == Some(h.path.as_str()) {
            s += 1000;
        }
        // An imported file that defines the name is a strong signal: enough to jump straight there
        // (the UI jumps when the best beats the next by 250 or more).
        if prefer.iter().any(|p| p == &h.path) {
            s += 600;
        } else if nearby.iter().any(|p| p == &h.path) {
            s += 300;
        }
        if let Some(f) = from {
            let d = distance(f, &h.path);
            if d == 0 {
                s += 200;
            }
            s -= 8 * d.min(20);
        }
        let lower = h.path.to_ascii_lowercase();
        if lower.contains(".test.") || lower.contains(".spec.") || lower.contains("__tests__/") || lower.contains("/test/") || lower.contains("/tests/") {
            s -= 60;
        }
        if lower.ends_with(".d.ts") {
            s -= 30;
        }
        h.score = s;
    }
    hits.sort_by(|a, b| b.score.cmp(&a.score).then_with(|| a.path.cmp(&b.path)).then(a.line.cmp(&b.line)));
    hits.truncate(MAX_HITS);
}

/// Find where `name` is defined in the repo or folder at `root`. `from` and `prefer` are repo-relative.
pub fn find_definitions(root: &Path, name: &str, from: Option<&str>, prefer: &[String], nearby: &[String]) -> Result<Vec<DefHit>, String> {
    let name = name.trim();
    if name.is_empty() || name.len() > 200 || !name.chars().all(|c| c.is_alphanumeric() || c == '_' || c == '$') {
        return Ok(Vec::new());
    }
    let res = search::search(root, name, SearchOpts { case_sensitive: true, regex: false, whole_word: true })?;
    let pats = patterns(name);
    let mut hits = Vec::new();
    for f in res.files {
        if SKIP_EXT.contains(&ext(&f.path).to_ascii_lowercase().as_str()) {
            continue;
        }
        for m in f.matches {
            if let Some((score, col)) = classify(&pats, &m.text) {
                hits.push(DefHit { path: f.path.clone(), line: m.line, col, text: m.text.trim().to_string(), score });
            }
        }
    }
    rank(&mut hits, from, prefer, nearby);
    Ok(hits)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn def(name: &str, line: &str) -> bool {
        classify(&patterns(name), line).is_some()
    }

    #[test]
    fn recognises_definitions() {
        for (n, l) in [
            ("getAll", "  async getAll() {"),
            ("getAll", "  public async getAll(id: bigint): Promise<void> {"),
            ("getAll", "  private static getAll<T>(a: T,"),
            ("getAll", "export function getAll(x) {"),
            ("getAll", "export default async function getAll() {"),
            ("Svc", "export class Svc {"),
            ("Svc", "export abstract class Svc<T> extends Base {"),
            ("Opts", "export interface Opts {"),
            ("Opts", "type Opts = { a: number }"),
            ("helper", "export const helper = (a: number): string => {"),
            ("helper", "const helper = async () => {"),
            ("helper", "  helper = async (x) => x;"),
            ("helper", "  helper: function () {"),
            ("TOKEN_FEATURES", "export const TOKEN_FEATURES = ["),
            ("run", "def run(self, x):"),
            ("run", "    async def run(self):"),
            ("run", "pub fn run(&self) -> u32 {"),
            ("run", "pub(crate) async fn run() {"),
            ("Run", "func Run(ctx context.Context) error {"),
            ("Run", "func (s *Server) Run(ctx context.Context) error {"),
            ("reset_cycle", "CREATE OR REPLACE FUNCTION public.reset_cycle(company bigint)"),
            ("users", "create table if not exists users ("),
            ("MAX", "#define MAX 10"),
            ("count", "  private count: number;"),
        ] {
            assert!(def(n, l), "should define {n}: {l}");
        }
    }

    #[test]
    fn ignores_uses() {
        for (n, l) in [
            ("getAll", "    this.getAll();"),
            ("getAll", "    await this.getAll(id);"),
            ("getAll", "    return getAll(x);"),
            ("getAll", "    getAll(x);"),
            ("run", "run(1)"),
            ("run", "    run(a, b)"),
            ("getAll", "  // async getAll() {"),
            ("getAll", "   * getAll() is slow {"),
            ("getAll", "    const x = getAll();"),
            ("getAll", "    if (getAll(a)) {"),
            ("getAll", "    for (const a of getAll()) {"),
            ("getAll", "import { getAll } from './x';"),
            ("getAll", "  name: 'getAll',"),
            ("Svc", "    private svc: Svc,"),
        ] {
            assert!(!def(n, l), "should NOT define {n}: {l}");
        }
    }

    #[test]
    fn ranking_prefers_same_file_then_imports_then_folder() {
        let h = |p: &str| DefHit { path: p.into(), line: 1, col: 1, text: String::new(), score: 70 };
        let mut v = vec![h("z/far/a.ts"), h("src/a/b.ts"), h("src/a/svc.ts"), h("src/x/imported.ts"), h("src/a/b.spec.ts")];
        rank(&mut v, Some("src/a/svc.ts"), &["src/x/imported.ts".to_string()], &["z/far/a.ts".to_string()]);
        let order: Vec<&str> = v.iter().map(|h| h.path.as_str()).collect();
        assert_eq!(order, ["src/a/svc.ts", "src/x/imported.ts", "z/far/a.ts", "src/a/b.ts", "src/a/b.spec.ts"]);
    }

    #[test]
    fn distance_counts_folder_steps() {
        assert_eq!(distance("a/b/c.ts", "a/b/d.ts"), 0);
        assert_eq!(distance("a/b/c.ts", "a/e/d.ts"), 2);
        assert_eq!(distance("c.ts", "a/d.ts"), 1);
    }
}
