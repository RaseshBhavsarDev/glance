//! Locate the git binary once and build every git invocation safely.
//!
//! - No shell is ever involved in running git (args are passed directly).
//! - Prompts are disabled so nothing can hang waiting on a TTY.
//! - Every call has a timeout (15 s local, 60 s network).
use std::ffi::{OsStr, OsString};
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::process::{Child, Command, ExitStatus, Stdio};
use std::sync::{mpsc, OnceLock};
use std::thread;
use std::time::{Duration, Instant};

pub const LOCAL_TIMEOUT: Duration = Duration::from_secs(15);
pub const NETWORK_TIMEOUT: Duration = Duration::from_secs(60);

static GIT: OnceLock<Option<PathBuf>> = OnceLock::new();

/// Path to git, resolved once: login shell → Homebrew → /usr/local → /usr/bin.
pub fn git_path() -> Option<&'static Path> {
    GIT.get_or_init(resolve_git).as_deref()
}

fn resolve_git() -> Option<PathBuf> {
    if let Some(p) = from_login_shell() {
        return Some(p);
    }
    ["/opt/homebrew/bin/git", "/usr/local/bin/git", "/usr/bin/git"]
        .iter()
        .map(PathBuf::from)
        .find(|p| p.is_file())
}

fn from_login_shell() -> Option<PathBuf> {
    let shell = std::env::var_os("SHELL").filter(|s| !s.is_empty())?;
    let mut cmd = Command::new(shell);
    own_group(&mut cmd);
    cmd.args(["-l", "-c", "command -v git"])
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::null());
    let out = run_with_timeout(cmd, None, Duration::from_secs(5)).ok()?;
    if !out.status.success() {
        return None;
    }
    // Login shells may print banners; take the last absolute path line.
    let s = String::from_utf8_lossy(&out.stdout);
    let p = s.lines().rev().map(str::trim).find(|l| l.starts_with('/'))?;
    let p = PathBuf::from(p);
    p.is_file().then_some(p)
}

/// Fails with a friendly message when git is unusable (e.g. macOS /usr/bin/git
/// stub without Command Line Tools, which would otherwise pop an installer).
pub fn check_git() -> Result<(), String> {
    let Some(p) = git_path() else {
        return Err("Git was not found. Install Git (or Xcode Command Line Tools: xcode-select --install).".into());
    };
    #[cfg(target_os = "macos")]
    if p == Path::new("/usr/bin/git") {
        let ok = Command::new("/usr/bin/xcode-select")
            .arg("-p")
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .status()
            .map(|s| s.success())
            .unwrap_or(false);
        if !ok {
            return Err("Xcode Command Line Tools are not installed. Run: xcode-select --install".into());
        }
    }
    let _ = p;
    Ok(())
}

pub struct Output {
    pub status: ExitStatus,
    pub stdout: Vec<u8>,
    pub stderr: Vec<u8>,
}

impl Output {
    pub fn code(&self) -> Option<i32> {
        self.status.code()
    }
    pub fn stdout_str(&self) -> String {
        String::from_utf8_lossy(&self.stdout).into_owned()
    }
    pub fn stderr_str(&self) -> String {
        String::from_utf8_lossy(&self.stderr).trim().to_string()
    }
    /// Error text for a failed command: stderr, else stdout, else exit code.
    pub fn error_message(&self) -> String {
        let e = self.stderr_str();
        if !e.is_empty() {
            return e;
        }
        let o = self.stdout_str().trim().to_string();
        if !o.is_empty() {
            return o;
        }
        format!("git exited with {}", self.status)
    }
}

/// Start building a git command that runs in `repo`.
pub fn git(repo: impl AsRef<Path>) -> GitCmd {
    GitCmd {
        cwd: repo.as_ref().to_path_buf(),
        args: Vec::new(),
        timeout: LOCAL_TIMEOUT,
        stdin: None,
        magic_pathspecs: false,
        envs: Vec::new(),
    }
}

pub struct GitCmd {
    cwd: PathBuf,
    args: Vec<OsString>,
    timeout: Duration,
    stdin: Option<Vec<u8>>,
    magic_pathspecs: bool,
    envs: Vec<(OsString, OsString)>,
}

impl GitCmd {
    /// Allow pathspec magic (`:(exclude,glob)…`). ONLY for pathspecs Glance writes itself as
    /// constants; never with user- or repo-supplied paths (those stay literal).
    pub fn internal_pathspec_magic(mut self) -> Self {
        self.magic_pathspecs = true;
        self
    }
    pub fn arg(mut self, a: impl AsRef<OsStr>) -> Self {
        self.args.push(a.as_ref().to_os_string());
        self
    }
    pub fn args<I, S>(mut self, it: I) -> Self
    where
        I: IntoIterator<Item = S>,
        S: AsRef<OsStr>,
    {
        self.args.extend(it.into_iter().map(|s| s.as_ref().to_os_string()));
        self
    }
    /// Appends `--` followed by the paths. Always use this for paths.
    pub fn paths<I, S>(self, paths: I) -> Self
    where
        I: IntoIterator<Item = S>,
        S: AsRef<OsStr>,
    {
        self.arg("--").args(paths)
    }
    /// Extra environment variable (e.g. `GIT_EDITOR=true` so `--continue` never opens an editor).
    pub fn env(mut self, k: impl AsRef<OsStr>, v: impl AsRef<OsStr>) -> Self {
        self.envs.push((k.as_ref().to_os_string(), v.as_ref().to_os_string()));
        self
    }
    pub fn network(mut self) -> Self {
        self.timeout = NETWORK_TIMEOUT;
        self
    }
    pub fn timeout(mut self, t: Duration) -> Self {
        self.timeout = t;
        self
    }
    pub fn stdin(mut self, data: impl Into<Vec<u8>>) -> Self {
        self.stdin = Some(data.into());
        self
    }

    /// The configured `std::process::Command` (env, cwd, `-c core.quotepath=off`).
    pub fn command(&self) -> Result<Command, String> {
        let bin = git_path().ok_or_else(|| "Git was not found on this system.".to_string())?;
        let mut c = Command::new(bin);
        c.current_dir(&self.cwd)
            .env("GIT_TERMINAL_PROMPT", "0")
            .env("GIT_ASKPASS", "")
            .env("SSH_ASKPASS", "")
            .env("GCM_INTERACTIVE", "never")
            .env("GIT_SSH_COMMAND", "ssh -o BatchMode=yes")
            .env("LC_ALL", "C")
            .env("GIT_OPTIONAL_LOCKS", "0")
            // Paths are file names, never globs/pathspec magic (`*`, `:(top)`, `[x]`).
            .env("GIT_LITERAL_PATHSPECS", if self.magic_pathspecs { "0" } else { "1" })
            .env_remove("GIT_DIR")
            .env_remove("GIT_WORK_TREE")
            .env_remove("GIT_INDEX_FILE")
            .envs(self.envs.iter().map(|(k, v)| (k, v)))
            .args(["-c", "core.quotepath=off", "-c", "color.ui=false"])
            .args(&self.args)
            .stdin(if self.stdin.is_some() { Stdio::piped() } else { Stdio::null() })
            .stdout(Stdio::piped())
            .stderr(Stdio::piped());
        own_group(&mut c);
        Ok(c)
    }

    /// Run and return the raw output regardless of exit status.
    pub fn output(self) -> Result<Output, String> {
        let cmd = self.command()?;
        run_with_timeout(cmd, self.stdin, self.timeout)
    }

    /// Run; non-zero exit becomes `Err(stderr)`. Returns stdout bytes.
    pub fn run(self) -> Result<Vec<u8>, String> {
        let out = self.output()?;
        if out.status.success() {
            Ok(out.stdout)
        } else {
            Err(out.error_message())
        }
    }

    pub fn run_string(self) -> Result<String, String> {
        self.run().map(|b| String::from_utf8_lossy(&b).into_owned())
    }

    /// Run; on success return stdout+stderr combined and trimmed (for pull/push).
    pub fn run_combined(self) -> Result<String, String> {
        let out = self.output()?;
        if !out.status.success() {
            return Err(out.error_message());
        }
        let mut s = out.stdout_str().trim().to_string();
        let e = out.stderr_str();
        if !e.is_empty() {
            if !s.is_empty() {
                s.push('\n');
            }
            s.push_str(&e);
        }
        Ok(s)
    }
}

fn run_with_timeout(mut cmd: Command, stdin: Option<Vec<u8>>, timeout: Duration) -> Result<Output, String> {
    let mut child = cmd.spawn().map_err(|e| format!("Failed to run git: {e}"))?;
    let stdin_thread = match (stdin, child.stdin.take()) {
        (Some(data), Some(mut pipe)) => Some(thread::spawn(move || {
            let _ = pipe.write_all(&data);
            // pipe dropped → EOF
        })),
        _ => None,
    };
    let out_rx = reader(child.stdout.take());
    let err_rx = reader(child.stderr.take());
    let status = wait_deadline(&mut child, timeout)?;
    // A detached grandchild (hook, ssh, credential helper, shell-profile daemon)
    // can keep our pipes open after git exits; never block forever on them.
    let stdout = out_rx.recv_timeout(PIPE_GRACE).unwrap_or_default();
    let stderr = err_rx.recv_timeout(PIPE_GRACE).unwrap_or_default();
    drop(stdin_thread); // finishes on its own once the pipe closes
    Ok(Output { status, stdout, stderr })
}

const PIPE_GRACE: Duration = Duration::from_secs(2);

fn reader<R: Read + Send + 'static>(r: Option<R>) -> mpsc::Receiver<Vec<u8>> {
    let (tx, rx) = mpsc::channel();
    thread::spawn(move || {
        let mut buf = Vec::new();
        if let Some(mut r) = r {
            let _ = r.read_to_end(&mut buf);
        }
        let _ = tx.send(buf);
    });
    rx
}

/// Run the child in its own process group so a timeout can kill everything it
/// spawned (hooks, ssh, credential helpers), not just git itself.
fn own_group(c: &mut Command) {
    #[cfg(unix)]
    {
        use std::os::unix::process::CommandExt;
        c.process_group(0);
    }
    #[cfg(not(unix))]
    let _ = c;
}

/// Kill the child's whole process group (falls back to the child alone), then reap it.
pub(crate) fn kill_tree(child: &mut Child) {
    #[cfg(unix)]
    {
        // SAFETY: plain syscall; pgid == child pid because of `process_group(0)`.
        if let Ok(pid) = i32::try_from(child.id()) {
            if pid > 0 {
                unsafe { libc::kill(-pid, libc::SIGKILL) };
            }
        }
    }
    let _ = child.kill();
    let _ = child.wait();
}

/// Poll the child until it exits or the deadline passes (then kill it).
pub(crate) fn wait_deadline(child: &mut Child, timeout: Duration) -> Result<ExitStatus, String> {
    let deadline = Instant::now() + timeout;
    let mut sleep = Duration::from_millis(1);
    loop {
        match child.try_wait() {
            Ok(Some(s)) => return Ok(s),
            Ok(None) => {}
            Err(e) => return Err(format!("Failed waiting for git: {e}")),
        }
        if Instant::now() >= deadline {
            kill_tree(child);
            return Err(format!("git timed out after {} s", timeout.as_secs()));
        }
        thread::sleep(sleep);
        sleep = (sleep * 2).min(Duration::from_millis(25));
    }
}

/// True when the repo has at least one commit.
pub fn has_commits(repo: &Path) -> bool {
    git(repo)
        .args(["rev-parse", "--verify", "--quiet", "HEAD"])
        .output()
        .map(|o| o.status.success())
        .unwrap_or(false)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn finds_git() {
        assert!(git_path().is_some());
        let v = git(".").arg("--version").run_string().unwrap();
        assert!(v.starts_with("git version"));
    }

    #[test]
    fn errors_are_stderr() {
        let e = git(std::env::temp_dir()).args(["rev-parse", "--show-toplevel"]).run().unwrap_err();
        assert!(e.to_lowercase().contains("not a git repository"), "{e}");
    }
}
