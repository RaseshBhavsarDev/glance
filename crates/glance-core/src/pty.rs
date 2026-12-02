//! PTY sessions for the built-in terminal (M11). No Tauri dependency: output and exit
//! are delivered through callbacks so the Tauri layer can forward them over a Channel.
//!
//! One background thread per session owns the child: it polls the master fd, batches
//! output (~8 ms / 64 KB), reaps the shell (no zombies) and then reports the exit code.
//! A second thread owns the writer so `write` never blocks the caller and keeps order.
use portable_pty::{native_pty_system, Child, CommandBuilder, MasterPty, PtySize};
use std::io::Write;
use std::os::unix::fs::PermissionsExt;
use std::os::unix::io::RawFd;
use std::path::{Path, PathBuf};
use std::sync::mpsc;
use std::sync::{Arc, Condvar, Mutex};
use std::thread::JoinHandle;
use std::time::{Duration, Instant};

const BATCH_BYTES: usize = 64 * 1024;
const BATCH_TIME: Duration = Duration::from_millis(8);
const IDLE_POLL_MS: i32 = 50;
const KILL_GRACE: Duration = Duration::from_secs(1);

/// `$SHELL` if it's an absolute path to an existing executable file, else `/bin/zsh`.
pub fn resolve_shell(env_shell: Option<&str>) -> PathBuf {
    if let Some(s) = env_shell {
        let p = Path::new(s);
        if p.is_absolute() {
            if let Ok(m) = std::fs::metadata(p) {
                if m.is_file() && m.permissions().mode() & 0o111 != 0 {
                    return p.to_path_buf();
                }
            }
        }
    }
    PathBuf::from("/bin/zsh")
}

pub struct SpawnOpts<'a> {
    pub shell: &'a Path,
    pub args: &'a [&'a str],
    pub cwd: &'a Path,
    pub cols: u16,
    pub rows: u16,
}

pub struct Pty {
    master: Mutex<Box<dyn MasterPty + Send>>,
    input: Mutex<Option<mpsc::Sender<Vec<u8>>>>,
    pid: i32,
    /// Set (under the lock) once the shell has been reaped; signals are never sent after.
    exited: Arc<(Mutex<bool>, Condvar)>,
    thread: Mutex<Option<JoinHandle<()>>>,
}

fn size(cols: u16, rows: u16) -> PtySize {
    PtySize { rows: rows.max(1), cols: cols.max(1), pixel_width: 0, pixel_height: 0 }
}

fn exit_code(s: &portable_pty::ExitStatus) -> Option<i32> {
    if s.signal().is_some() {
        None
    } else {
        Some(s.exit_code() as i32)
    }
}

impl Pty {
    /// Start `opts.shell opts.args` on a new PTY. `on_data` gets batched output bytes;
    /// `on_exit` is called once, from the session thread, after the shell is reaped.
    pub fn spawn<D, E>(opts: SpawnOpts, mut on_data: D, on_exit: E) -> Result<Pty, String>
    where
        D: FnMut(Vec<u8>) + Send + 'static,
        E: FnOnce(Option<i32>) + Send + 'static,
    {
        let pair = native_pty_system()
            .openpty(size(opts.cols, opts.rows))
            .map_err(|e| format!("Couldn't open a terminal: {e}"))?;
        let mut cmd = CommandBuilder::new(opts.shell);
        for a in opts.args {
            cmd.arg(a);
        }
        cmd.cwd(opts.cwd);
        cmd.env("TERM", "xterm-256color");
        cmd.env("COLORTERM", "truecolor");
        cmd.env("TERM_PROGRAM", "Glance");
        if std::env::var_os("LANG").is_none() {
            cmd.env("LANG", "en_US.UTF-8");
        }
        let mut child: Box<dyn Child + Send + Sync> = pair
            .slave
            .spawn_command(cmd)
            .map_err(|e| format!("Couldn't start {}: {e}", opts.shell.display()))?;
        drop(pair.slave); // only the child holds the slave now, so EOF means it's gone
        let pid = child.process_id().map(|p| p as i32).unwrap_or(0);
        let master = pair.master;

        let fail = |child: &mut Box<dyn Child + Send + Sync>, msg: String| {
            let _ = child.kill();
            let _ = child.wait();
            msg
        };
        let writer = match master.take_writer() {
            Ok(w) => w,
            Err(e) => return Err(fail(&mut child, format!("Couldn't open a terminal: {e}"))),
        };
        let fd: RawFd = match master.as_raw_fd().map(|fd| unsafe { libc::dup(fd) }) {
            Some(fd) if fd >= 0 => fd,
            _ => return Err(fail(&mut child, "Couldn't open a terminal.".into())),
        };

        // Writer thread: ends when the Sender is dropped (kill), dropping the writer.
        let (tx, rx) = mpsc::channel::<Vec<u8>>();
        std::thread::Builder::new()
            .name("pty-writer".into())
            .spawn(move || {
                let mut w = writer;
                for chunk in rx {
                    if w.write_all(&chunk).and_then(|_| w.flush()).is_err() {
                        break;
                    }
                }
            })
            .map_err(|e| e.to_string())?;

        let exited = Arc::new((Mutex::new(false), Condvar::new()));
        let exited2 = exited.clone();
        let thread = std::thread::Builder::new()
            .name("pty-reader".into())
            .spawn(move || {
                let status = read_loop(fd, &mut child, &mut on_data);
                unsafe { libc::close(fd) };
                let (m, cv) = &*exited2;
                if let Ok(mut g) = m.lock() {
                    *g = true;
                }
                cv.notify_all();
                on_exit(status);
            })
            .map_err(|e| e.to_string())?;

        Ok(Pty {
            master: Mutex::new(master),
            input: Mutex::new(Some(tx)),
            pid,
            exited,
            thread: Mutex::new(Some(thread)),
        })
    }

    pub fn pid(&self) -> i32 {
        self.pid
    }

    pub fn write(&self, data: &[u8]) -> Result<(), String> {
        let g = self.input.lock().map_err(|_| "Internal state error".to_string())?;
        match g.as_ref() {
            Some(tx) => tx.send(data.to_vec()).map_err(|_| "The terminal has exited.".to_string()),
            None => Err("The terminal has exited.".into()),
        }
    }

    pub fn resize(&self, cols: u16, rows: u16) -> Result<(), String> {
        self.master
            .lock()
            .map_err(|_| "Internal state error".to_string())?
            .resize(size(cols, rows))
            .map_err(|e| e.to_string())
    }

    pub fn has_exited(&self) -> bool {
        self.exited.0.lock().map(|g| *g).unwrap_or(true)
    }

    /// The terminal's foreground process group, if it isn't the shell itself.
    pub fn foreground_job(&self) -> Option<i32> {
        if self.has_exited() {
            return None;
        }
        let pg = self.master.lock().ok()?.process_group_leader()?;
        (pg > 0 && pg != self.pid).then_some(pg)
    }

    /// Something other than the shell is running in the foreground.
    pub fn busy(&self) -> bool {
        self.foreground_job().is_some()
    }

    /// Send `sig` to the shell's process group and the foreground job, unless already reaped.
    fn signal(&self, sig: libc::c_int) {
        let fg = self.foreground_job();
        let (m, _) = &*self.exited;
        let Ok(g) = m.lock() else { return };
        if *g || self.pid <= 0 {
            return;
        }
        unsafe {
            // The shell is a session (and process group) leader, so its pid is the pgid.
            libc::killpg(self.pid, sig);
            if let Some(pg) = fg {
                libc::killpg(pg, sig);
            }
        }
    }

    /// SIGHUP the process group, SIGKILL after 1 s if the shell is still alive, then wait
    /// for the session thread (which reaps the shell). Blocks up to ~1 s. Idempotent.
    pub fn kill(&self) {
        if let Ok(mut i) = self.input.lock() {
            i.take(); // stop the writer thread
        }
        self.signal(libc::SIGHUP);
        let (m, cv) = &*self.exited;
        let alive = match m.lock() {
            Ok(g) => cv.wait_timeout_while(g, KILL_GRACE, |done| !*done).map(|(g, _)| !*g).unwrap_or(false),
            Err(_) => false,
        };
        if alive {
            self.signal(libc::SIGKILL);
        }
        let handle = self.thread.lock().ok().and_then(|mut t| t.take());
        if let Some(h) = handle {
            // on_exit may drop the last Arc<Pty> from the session thread itself.
            if h.thread().id() != std::thread::current().id() {
                let _ = h.join();
            }
        }
    }
}

impl Drop for Pty {
    fn drop(&mut self) {
        self.kill();
    }
}

/// Poll the master, batching output, until the shell exits. Returns its exit code.
fn read_loop(fd: RawFd, child: &mut Box<dyn Child + Send + Sync>, on_data: &mut dyn FnMut(Vec<u8>)) -> Option<i32> {
    let mut buf: Vec<u8> = Vec::with_capacity(BATCH_BYTES);
    let mut first: Option<Instant> = None;
    let mut tmp = vec![0u8; BATCH_BYTES];
    let mut eof = false;
    let mut status: Option<Option<i32>> = None;
    let mut flush = |buf: &mut Vec<u8>, first: &mut Option<Instant>| {
        if !buf.is_empty() {
            on_data(std::mem::replace(buf, Vec::with_capacity(BATCH_BYTES)));
        }
        *first = None;
    };
    while !eof {
        let timeout = match first {
            Some(t) => BATCH_TIME.saturating_sub(t.elapsed()).as_millis() as i32,
            // After the shell exits, only drain what's already buffered.
            None if status.is_some() => 0,
            None => IDLE_POLL_MS,
        };
        let mut pfd = libc::pollfd { fd, events: libc::POLLIN, revents: 0 };
        let r = unsafe { libc::poll(&mut pfd, 1, timeout) };
        if r < 0 {
            if std::io::Error::last_os_error().kind() == std::io::ErrorKind::Interrupted {
                continue;
            }
            break;
        }
        let mut got = false;
        if r > 0 {
            if pfd.revents & libc::POLLIN != 0 {
                let room = BATCH_BYTES.saturating_sub(buf.len()).max(1).min(tmp.len());
                let n = unsafe { libc::read(fd, tmp.as_mut_ptr() as *mut libc::c_void, room) };
                if n > 0 {
                    buf.extend_from_slice(&tmp[..n as usize]);
                    first.get_or_insert_with(Instant::now);
                    got = true;
                } else if n == 0 {
                    eof = true;
                } else {
                    let e = std::io::Error::last_os_error();
                    // EIO on Linux once the slave side is closed.
                    if !matches!(e.kind(), std::io::ErrorKind::Interrupted | std::io::ErrorKind::WouldBlock) {
                        eof = true;
                    }
                }
            } else if pfd.revents & (libc::POLLHUP | libc::POLLERR | libc::POLLNVAL) != 0 {
                eof = true;
            }
        }
        if buf.len() >= BATCH_BYTES || first.is_some_and(|t| t.elapsed() >= BATCH_TIME) {
            flush(&mut buf, &mut first);
        }
        if status.is_some() && !got {
            break; // shell gone and nothing more to read (a background job may hold the pty)
        }
        if status.is_none() && !got {
            if let Ok(Some(s)) = child.try_wait() {
                status = Some(exit_code(&s));
            }
        }
    }
    flush(&mut buf, &mut first);
    match status {
        Some(s) => s,
        None => child.wait().ok().and_then(|s| exit_code(&s)),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::mpsc::{channel, Receiver};

    fn sh(root: &Path) -> (Pty, Receiver<Vec<u8>>, Receiver<Option<i32>>) {
        let (dtx, drx) = channel();
        let (etx, erx) = channel();
        let pty = Pty::spawn(
            SpawnOpts { shell: Path::new("/bin/sh"), args: &[], cwd: root, cols: 80, rows: 24 },
            move |b| {
                let _ = dtx.send(b);
            },
            move |c| {
                let _ = etx.send(c);
            },
        )
        .unwrap();
        (pty, drx, erx)
    }

    fn read_until(rx: &Receiver<Vec<u8>>, needle: &str) -> String {
        let mut out = String::new();
        let deadline = Instant::now() + Duration::from_secs(5);
        while !out.contains(needle) {
            let left = deadline.saturating_duration_since(Instant::now());
            match rx.recv_timeout(left) {
                Ok(b) => out.push_str(&String::from_utf8_lossy(&b)),
                Err(_) => panic!("timed out waiting for {needle:?}; got {out:?}"),
            }
        }
        out
    }

    fn alive(pid: i32) -> bool {
        // kill(0) succeeds on zombies too, so this also catches unreaped children.
        unsafe { libc::kill(pid, 0) == 0 }
    }

    #[test]
    fn echo_round_trip_and_env() {
        let dir = tempfile::tempdir().unwrap();
        let (pty, rx, _) = sh(dir.path());
        pty.write(b"echo h\"\"i $TERM_PROGRAM; pwd\n").unwrap();
        let real = std::fs::canonicalize(dir.path()).unwrap();
        let name = real.file_name().unwrap().to_str().unwrap().to_string();
        let out = read_until(&rx, &name);
        assert!(out.contains("hi Glance"), "{out:?}");
        pty.resize(100, 30).unwrap();
        pty.kill();
    }

    #[test]
    fn busy_detection() {
        let dir = tempfile::tempdir().unwrap();
        let (pty, rx, _) = sh(dir.path());
        pty.write(b"echo ready\n").unwrap();
        read_until(&rx, "ready\r\n");
        assert!(!pty.busy());
        pty.write(b"sleep 5\n").unwrap();
        let deadline = Instant::now() + Duration::from_secs(3);
        while !pty.busy() && Instant::now() < deadline {
            std::thread::sleep(Duration::from_millis(20));
        }
        assert!(pty.busy());
        let job = pty.foreground_job().unwrap();
        let pid = pty.pid();
        let t = Instant::now();
        pty.kill();
        assert!(t.elapsed() < Duration::from_secs(3));
        assert!(!alive(pid), "shell still exists (zombie or running)");
        std::thread::sleep(Duration::from_millis(100));
        assert!(unsafe { libc::killpg(job, 0) } != 0, "foreground job survived");
    }

    #[test]
    fn exit_reports_code_and_reaps() {
        let dir = tempfile::tempdir().unwrap();
        let (pty, _rx, erx) = sh(dir.path());
        let pid = pty.pid();
        pty.write(b"exit 3\n").unwrap();
        assert_eq!(erx.recv_timeout(Duration::from_secs(5)).unwrap(), Some(3));
        assert!(!alive(pid));
        assert!(pty.has_exited() && !pty.busy());
        pty.kill(); // no-op after exit
    }

    #[test]
    fn kill_sighup_ignored_escalates() {
        let dir = tempfile::tempdir().unwrap();
        let (pty, rx, erx) = sh(dir.path());
        pty.write(b"trap '' HUP; echo armed; exec sleep 30\n").unwrap();
        read_until(&rx, "armed\r\n");
        std::thread::sleep(Duration::from_millis(200));
        let pid = pty.pid();
        pty.kill();
        assert!(!alive(pid));
        assert_eq!(erx.recv_timeout(Duration::from_secs(1)).unwrap(), None); // killed by signal
    }

    #[test]
    fn shell_resolution() {
        assert_eq!(resolve_shell(Some("/bin/sh")), PathBuf::from("/bin/sh"));
        assert_eq!(resolve_shell(Some("sh")), PathBuf::from("/bin/zsh"));
        assert_eq!(resolve_shell(Some("/nonexistent/sh")), PathBuf::from("/bin/zsh"));
        assert_eq!(resolve_shell(Some("/etc/passwd")), PathBuf::from("/bin/zsh"));
        assert_eq!(resolve_shell(None), PathBuf::from("/bin/zsh"));
    }
}
