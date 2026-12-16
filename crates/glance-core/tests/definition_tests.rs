mod common;
use common::Repo;
use glance_core::definition::find_definitions;

fn fixture() -> Repo {
    let r = Repo::new();
    r.write(
        "src/project/project.service.ts",
        "import { TokenCycleService } from '../token/token-cycle.service';\n\
         export class ProjectService {\n\
         \x20 constructor(private token_cycle_service: TokenCycleService) {}\n\
         \x20 handleCycleResetCron() {\n\
         \x20   this.getAllCompaniesForCycleReset();\n\
         \x20 }\n\
         \x20 async getAllCompaniesForCycleReset() {\n\
         \x20   await this.token_cycle_service.resetCycle(1);\n\
         \x20 }\n\
         }\n",
    );
    r.write(
        "src/token/token-cycle.service.ts",
        "export class TokenCycleService {\r\n  // resetCycle() { old\r\n  async resetCycle(company: number) {\r\n    return company;\r\n  }\r\n}\r\n",
    );
    r.write("src/coach/coach.service.ts", "export class CoachService {\n  resetCycle(id: number) {\n    return id;\n  }\n}\n");
    r.write("README.md", "## resetCycle\nfunction resetCycle() {}\n");
    r.write("helpers.py", "def reset_cycle(x):\n    return x\n\nreset_cycle(1)\n");
    r.write(".gitignore", "node_modules/\n");
    r.write("node_modules/lib/index.ts", "export function resetCycle() {}\n");
    r.commit_all("init");
    r
}

#[test]
fn finds_same_file_definition_first() {
    let r = fixture();
    let hits = find_definitions(r.path(), "getAllCompaniesForCycleReset", Some("src/project/project.service.ts"), &[], &[]).unwrap();
    assert_eq!(hits.len(), 1, "{hits:?}");
    assert_eq!((hits[0].path.as_str(), hits[0].line, hits[0].col), ("src/project/project.service.ts", 7, 9));
}

#[test]
fn imported_file_wins_and_noise_is_skipped() {
    let r = fixture();
    let prefer = vec!["src/token/token-cycle.service.ts".to_string()];
    let hits = find_definitions(r.path(), "resetCycle", Some("src/project/project.service.ts"), &[], &prefer).unwrap();
    let paths: Vec<&str> = hits.iter().map(|h| h.path.as_str()).collect();
    // Markdown and ignored node_modules are skipped; the commented-out line isn't a definition.
    assert_eq!(paths, ["src/token/token-cycle.service.ts", "src/coach/coach.service.ts"], "{hits:?}");
    assert_eq!(hits[0].line, 3);
    assert_eq!(hits[0].text, "async resetCycle(company: number) {");
}

#[test]
fn python_and_unknown_names() {
    let r = fixture();
    let hits = find_definitions(r.path(), "reset_cycle", None, &[], &[]).unwrap();
    assert_eq!(hits.len(), 1);
    assert_eq!((hits[0].path.as_str(), hits[0].line), ("helpers.py", 1));
    assert!(find_definitions(r.path(), "nothingLikeThis", None, &[], &[]).unwrap().is_empty());
    assert!(find_definitions(r.path(), "a b", None, &[], &[]).unwrap().is_empty());
}
