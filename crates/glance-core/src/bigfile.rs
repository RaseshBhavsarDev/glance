//! M19 large file viewer: read-only access to text files of any size with flat memory.
//!
//! A background thread builds a sparse line index (a checkpoint every `STRIDE_LINES` lines or
//! `STRIDE_BYTES` bytes, whichever comes first), so a 500 MB log needs a few thousand entries.
//! `lines()` seeks to the nearest checkpoint and reads forward. The file is read with plain
//! reads (no mmap): logs get truncated under us by `pm2 flush`, and a mapped file that shrinks
//! can crash the process. Growth is indexed incrementally on `refresh()`; a shrink or a
//! replaced file (log rotation) re-indexes from scratch.
use regex::bytes::{Regex, RegexBuilder};
use serde::{Deserialize, Serialize};
use std::fs::File;
use std::io::{Read, Seek, SeekFrom};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Condvar, Mutex};
use std::time::{Duration, Instant};

const STRIDE_LINES: u64 = 1024;
const STRIDE_BYTES: u64 = 1024 * 1024;
const CHUNK: usize = 4 * 1024 * 1024;
/// Longest line returned to the UI; the rest is cut (`BigLines::cut`).
pub const MAX_LINE: usize = 10_000;
/// Most lines one `lines()` call returns.
pub const MAX_LINES_PER_CALL: u64 = 5_000;
/// Most search hits kept; the search reports `truncated` past this.
pub const MAX_HITS: usize = 1_000_000;

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BigProgress {
    pub id: u64,
    /// Lines known so far (a last line without `\n` counts once indexing reaches the end).
    pub lines: u64,
    /// Bytes indexed so far.
    pub indexed: u64,
    /// File size when this progress was taken.
    pub size: u64,
    /// Indexing has caught up with the end of the file.
    pub done: bool,
    /// Bumps when the file was truncated or replaced and line numbers start over.
    pub generation: u64,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BigLines {
    /// 0-based index of the first line returned.
    pub start: u64,
    pub lines: Vec<String>,
    /// Indexes (into `lines`) of lines cut at `MAX_LINE` bytes.
    pub cut: Vec<u32>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BigSearchBatch {
    pub id: u64,
    pub search_id: u64,
    /// 0-based line numbers, ascending, new since the previous batch.
    pub hits: Vec<u64>,
    pub scanned: u64,
    pub size: u64,
    pub done: bool,
    pub truncated: bool,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BigSearchOpts {
    pub case_sensitive: bool,
    pub regex: bool,
}

#[derive(Default)]
struct Index {
    /// (line number, byte offset of that line's start). Always starts with (0, 0).
    checks: Vec<(u64, u64)>,
    /// Complete lines (ending in `\n`) seen so far.
    complete: u64,
    /// Bytes scanned.
    scanned: u64,
    /// Offset where the current (last, unfinished) line starts.
    line_start: u64,
    size: u64,
    generation: u64,
}

impl Index {
    fn fresh(generation: u64) -> Self {
        Index { checks: vec![(0, 0)], generation, ..Default::default() }
    }
    fn total_lines(&self) -> u64 {
        // A trailing line without `\n` counts once we've scanned to the end of the file.
        let partial = self.scanned == self.size && self.line_start < self.size;
        self.complete + partial as u64
    }
    fn done(&self) -> bool {
        self.scanned >= self.size
    }
}

struct Shared {
    path: PathBuf,
    index: Mutex<Index>,
    poke: Condvar,
    poked: Mutex<bool>,
    closed: AtomicBool,
    search_gen: AtomicU64,
}

/// One open large file. Dropping it (or `close()`) stops its indexer thread.
pub struct BigFile {
    pub id: u64,
    shared: Arc<Shared>,
}

static NEXT_ID: AtomicU64 = AtomicU64::new(1);

#[cfg(unix)]
fn identity(m: &std::fs::Metadata) -> (u64, u64) {
    use std::os::unix::fs::MetadataExt;
    (m.dev(), m.ino())
}
#[cfg(not(unix))]
fn identity(_m: &std::fs::Metadata) -> (u64, u64) {
    (0, 0)
}

impl BigFile {
    /// Open `abs` and start indexing it in the background. `on_progress` is called from the
    /// indexer thread, at most ~10 times a second plus once each time it catches up.
    pub fn open<F>(abs: &Path, on_progress: F) -> Result<BigFile, String>
    where
        F: Fn(BigProgress) + Send + 'static,
    {
        let meta = std::fs::metadata(abs).map_err(|e| format!("{}: {e}", abs.display()))?;
        if meta.is_dir() {
            return Err(format!("{} is a directory", abs.display()));
        }
        let id = NEXT_ID.fetch_add(1, Ordering::Relaxed);
        let shared = Arc::new(Shared {
            path: abs.to_path_buf(),
            index: Mutex::new(Index::fresh(0)),
            poke: Condvar::new(),
            poked: Mutex::new(true),
            closed: AtomicBool::new(false),
            search_gen: AtomicU64::new(0),
        });
        let s2 = shared.clone();
        std::thread::Builder::new()
            .name(format!("bigfile-index-{id}"))
            .spawn(move || indexer(id, s2, on_progress))
            .map_err(|e| e.to_string())?;
        Ok(BigFile { id, shared })
    }

    /// Ask the indexer to look at the file again (it grew, shrank or was replaced).
    pub fn refresh(&self) {
        *self.shared.poked.lock().unwrap() = true;
        self.shared.poke.notify_all();
    }

    pub fn progress(&self) -> BigProgress {
        let ix = self.shared.index.lock().unwrap();
        BigProgress {
            id: self.id,
            lines: ix.total_lines(),
            indexed: ix.scanned,
            size: ix.size,
            done: ix.done(),
            generation: ix.generation,
        }
    }

    /// Up to `count` lines from line `start` (0-based), within what has been indexed.
    pub fn lines(&self, start: u64, count: u64) -> Result<BigLines, String> {
        let count = count.min(MAX_LINES_PER_CALL);
        let (check, total, end_limit) = {
            let ix = self.shared.index.lock().unwrap();
            let total = ix.total_lines();
            if start >= total || count == 0 {
                return Ok(BigLines { start, lines: vec![], cut: vec![] });
            }
            let i = ix.checks.partition_point(|c| c.0 <= start) - 1;
            (ix.checks[i], total, ix.scanned)
        };
        let want = count.min(total - start);
        let mut f = File::open(&self.shared.path).map_err(|e| e.to_string())?;
        f.seek(SeekFrom::Start(check.1)).map_err(|e| e.to_string())?;
        let mut r = LineReader::new(f.take(end_limit.saturating_sub(check.1)));
        let mut line_no = check.0;
        let mut out = BigLines { start, lines: Vec::with_capacity(want as usize), cut: vec![] };
        let mut buf = Vec::new();
        while (out.lines.len() as u64) < want {
            let keep = line_no >= start;
            buf.clear();
            let Some(cut) = r.next_line(if keep { Some(&mut buf) } else { None }).map_err(|e| e.to_string())? else {
                break;
            };
            if keep {
                if buf.last() == Some(&b'\r') {
                    buf.pop();
                }
                if cut {
                    out.cut.push(out.lines.len() as u32);
                }
                out.lines.push(String::from_utf8_lossy(&buf).into_owned());
            }
            line_no += 1;
        }
        Ok(out)
    }

    /// Search the whole file (as indexed when the search starts), reporting hits in batches
    /// through `on_batch`. Blocks until done; a newer `search()` or `cancel_search()` on the
    /// same file stops it early (no final batch is sent then).
    pub fn search<F>(&self, query: &str, opts: BigSearchOpts, on_batch: F) -> Result<u64, String>
    where
        F: Fn(BigSearchBatch),
    {
        let my = self.shared.search_gen.fetch_add(1, Ordering::SeqCst) + 1;
        let re = build_regex(query, opts)?;
        let size = self.shared.index.lock().unwrap().scanned;
        let f = File::open(&self.shared.path).map_err(|e| e.to_string())?;
        let mut f = f.take(size);
        let mut buf = vec![0u8; CHUNK];
        let mut have = 0usize; // bytes in buf
        let mut consumed = 0u64; // file bytes fully processed
        let mut line_no = 0u64;
        // A line longer than the buffer is searched in pieces; count it once.
        let mut in_long = false;
        let mut long_hit = false;
        let mut total_hits = 0usize;
        let mut batch: Vec<u64> = Vec::new();
        let mut last_emit = Instant::now();
        let cancelled = || self.shared.search_gen.load(Ordering::SeqCst) != my || self.shared.closed.load(Ordering::SeqCst);
        let mut truncated = false;
        loop {
            if cancelled() {
                return Ok(my);
            }
            let n = f.read(&mut buf[have..]).map_err(|e| e.to_string())?;
            have += n;
            let eof = n == 0;
            if have == 0 {
                break;
            }
            // Process complete lines; at EOF, or when one line fills the buffer, process it all.
            let upto = match memchr::memrchr(b'\n', &buf[..have]) {
                Some(p) => p + 1,
                None if eof || have == buf.len() => have,
                None => continue,
            };
            let chunk = &buf[..upto];
            let mut pos = 0usize;
            while pos < chunk.len() {
                let Some(m) = re.find_at(chunk, pos) else { break };
                let ls = memchr::memrchr(b'\n', &chunk[..m.start()]).map_or(0, |p| p + 1);
                let le = memchr::memchr(b'\n', &chunk[m.start()..]).map_or(chunk.len(), |p| m.start() + p);
                line_no += memchr::memchr_iter(b'\n', &chunk[pos..ls]).count() as u64;
                let mut line = &chunk[ls..le];
                if line.last() == Some(&b'\r') {
                    line = &line[..line.len() - 1];
                }
                // A match may span lines (e.g. `\s+`); only count lines that match on their own.
                let dup = ls == 0 && in_long && long_hit;
                if !dup && (m.end() <= le || re.is_match(line)) {
                    if total_hits < MAX_HITS {
                        batch.push(line_no);
                        total_hits += 1;
                    } else {
                        truncated = true;
                    }
                    if le == chunk.len() {
                        long_hit = true;
                    }
                }
                pos = (le + 1).min(chunk.len());
                if le < chunk.len() {
                    line_no += 1;
                }
                if truncated {
                    break;
                }
            }
            if pos < chunk.len() {
                line_no += memchr::memchr_iter(b'\n', &chunk[pos..]).count() as u64;
            }
            // A chunk only ends mid-line when one line filled the whole buffer (or at EOF).
            if chunk.last() == Some(&b'\n') {
                in_long = false;
                long_hit = false;
            } else {
                in_long = true;
            }
            consumed += upto as u64;
            buf.copy_within(upto..have, 0);
            have -= upto;
            if truncated {
                break;
            }
            if !batch.is_empty() && last_emit.elapsed() > Duration::from_millis(100) || last_emit.elapsed() > Duration::from_millis(250) {
                on_batch(BigSearchBatch {
                    id: self.id, search_id: my, hits: std::mem::take(&mut batch), scanned: consumed, size, done: false, truncated: false,
                });
                last_emit = Instant::now();
            }
            if eof && have == 0 {
                break;
            }
        }
        if !cancelled() {
            on_batch(BigSearchBatch { id: self.id, search_id: my, hits: batch, scanned: size, size, done: true, truncated });
        }
        Ok(my)
    }

    pub fn cancel_search(&self) {
        self.shared.search_gen.fetch_add(1, Ordering::SeqCst);
    }

    pub fn close(&self) {
        self.shared.closed.store(true, Ordering::SeqCst);
        self.refresh();
    }
}

impl Drop for BigFile {
    fn drop(&mut self) {
        self.close();
    }
}

fn build_regex(query: &str, opts: BigSearchOpts) -> Result<Regex, String> {
    if query.is_empty() {
        return Err("Empty search".into());
    }
    let pat = if opts.regex { query.to_string() } else { regex::escape(query) };
    RegexBuilder::new(&pat)
        .case_insensitive(!opts.case_sensitive)
        .multi_line(true)
        .size_limit(20 * 1024 * 1024)
        .build()
        .map_err(|e| format!("Invalid regular expression: {e}"))
}

/// Reads `\n`-separated lines without ever holding more than `MAX_LINE` bytes of one line.
struct LineReader<R: Read> {
    r: R,
    buf: Vec<u8>,
    pos: usize,
    len: usize,
}

impl<R: Read> LineReader<R> {
    fn new(r: R) -> Self {
        LineReader { r, buf: vec![0; 64 * 1024], pos: 0, len: 0 }
    }
    /// Next line (without `\n`) into `out` if given. `Ok(Some(cut))`, or `Ok(None)` at EOF.
    fn next_line(&mut self, mut out: Option<&mut Vec<u8>>) -> std::io::Result<Option<bool>> {
        let mut any = false;
        let mut cut = false;
        loop {
            if self.pos == self.len {
                self.len = self.r.read(&mut self.buf)?;
                self.pos = 0;
                if self.len == 0 {
                    return Ok(if any { Some(cut) } else { None });
                }
            }
            any = true;
            let avail = &self.buf[self.pos..self.len];
            let (part, found) = match memchr::memchr(b'\n', avail) {
                Some(p) => (&avail[..p], true),
                None => (avail, false),
            };
            if let Some(o) = out.as_deref_mut() {
                let room = MAX_LINE.saturating_sub(o.len());
                if part.len() > room {
                    cut = true;
                }
                o.extend_from_slice(&part[..part.len().min(room)]);
            }
            self.pos += part.len() + found as usize;
            if found {
                return Ok(Some(cut));
            }
        }
    }
}

fn indexer<F: Fn(BigProgress)>(id: u64, s: Arc<Shared>, on_progress: F) {
    let mut file: Option<(File, (u64, u64))> = None;
    let mut buf = vec![0u8; CHUNK];
    let emit = |s: &Shared| {
        let ix = s.index.lock().unwrap();
        on_progress(BigProgress {
            id,
            lines: ix.total_lines(),
            indexed: ix.scanned,
            size: ix.size,
            done: ix.done(),
            generation: ix.generation,
        });
    };
    loop {
        // Wait for a poke (open, refresh, close).
        {
            let mut p = s.poked.lock().unwrap();
            while !*p && !s.closed.load(Ordering::SeqCst) {
                p = s.poke.wait(p).unwrap();
            }
            *p = false;
        }
        if s.closed.load(Ordering::SeqCst) {
            return;
        }
        let Ok(meta) = std::fs::metadata(&s.path) else { continue };
        let ident = identity(&meta);
        let size = meta.len();
        // (Re)open on first run or when the file was replaced (rotation); restart on shrink.
        let replaced = file.as_ref().is_none_or(|(_, i)| *i != ident);
        {
            let mut ix = s.index.lock().unwrap();
            if replaced || size < ix.scanned {
                let g = if file.is_some() { ix.generation + 1 } else { ix.generation };
                *ix = Index::fresh(g);
                s.search_gen.fetch_add(1, Ordering::SeqCst);
            }
            ix.size = size;
        }
        if replaced {
            match File::open(&s.path) {
                Ok(f) => file = Some((f, ident)),
                Err(_) => continue,
            }
        }
        let (f, _) = file.as_mut().unwrap();
        let start = s.index.lock().unwrap().scanned;
        if f.seek(SeekFrom::Start(start)).is_err() {
            continue;
        }
        let mut last_emit = Instant::now() - Duration::from_secs(1);
        let mut at = start;
        while at < size {
            if s.closed.load(Ordering::SeqCst) {
                return;
            }
            let want = ((size - at) as usize).min(buf.len());
            let n = match f.read(&mut buf[..want]) {
                Ok(0) | Err(_) => break,
                Ok(n) => n,
            };
            let mut ix = s.index.lock().unwrap();
            for p in memchr::memchr_iter(b'\n', &buf[..n]) {
                ix.complete += 1;
                let next = at + p as u64 + 1;
                ix.line_start = next;
                let (cl, co) = *ix.checks.last().unwrap();
                if ix.complete - cl >= STRIDE_LINES || next - co >= STRIDE_BYTES {
                    let line = ix.complete;
                    ix.checks.push((line, next));
                }
            }
            at += n as u64;
            ix.scanned = at;
            drop(ix);
            if last_emit.elapsed() > Duration::from_millis(100) {
                emit(&s);
                last_emit = Instant::now();
            }
        }
        if at < size {
            // Short read: the file was truncated mid-scan. Index what we have; the watcher's
            // next refresh starts over.
            s.index.lock().unwrap().size = at;
        }
        emit(&s);
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write;
    use std::sync::mpsc;

    fn wait_done(rx: &mpsc::Receiver<BigProgress>) -> BigProgress {
        loop {
            let p = rx.recv_timeout(Duration::from_secs(20)).expect("progress");
            if p.done {
                return p;
            }
        }
    }

    /// Wait until indexing is done with `lines` lines (skips stale progress from earlier runs).
    fn wait_lines(rx: &mpsc::Receiver<BigProgress>, lines: u64) -> BigProgress {
        loop {
            let p = wait_done(rx);
            if p.lines == lines {
                return p;
            }
        }
    }

    fn open(path: &Path) -> (BigFile, mpsc::Receiver<BigProgress>) {
        let (tx, rx) = mpsc::channel();
        let bf = BigFile::open(path, move |p| {
            let _ = tx.send(p);
        })
        .unwrap();
        (bf, rx)
    }

    #[test]
    fn indexes_and_reads_lines() {
        let dir = tempfile::tempdir().unwrap();
        let p = dir.path().join("a.log");
        let mut f = File::create(&p).unwrap();
        for i in 0..5000 {
            writeln!(f, "line {i}").unwrap();
        }
        write!(f, "last no newline").unwrap();
        drop(f);
        let (bf, rx) = open(&p);
        let pr = wait_done(&rx);
        assert_eq!(pr.lines, 5001);
        let l = bf.lines(0, 3).unwrap();
        assert_eq!(l.lines, vec!["line 0", "line 1", "line 2"]);
        let l = bf.lines(3071, 2).unwrap();
        assert_eq!(l.lines, vec!["line 3071", "line 3072"]);
        let l = bf.lines(4999, 10).unwrap();
        assert_eq!(l.lines, vec!["line 4999", "last no newline"]);
        assert!(bf.lines(6000, 10).unwrap().lines.is_empty());
    }

    #[test]
    fn crlf_long_lines_and_invalid_utf8() {
        let dir = tempfile::tempdir().unwrap();
        let p = dir.path().join("b.log");
        let mut data = b"a\r\nb\r\n".to_vec();
        data.extend(std::iter::repeat(b'x').take(3 * 1024 * 1024));
        data.extend(b"\n\xff\xfeok\n");
        std::fs::write(&p, &data).unwrap();
        let (bf, rx) = open(&p);
        assert_eq!(wait_done(&rx).lines, 4);
        let l = bf.lines(0, 10).unwrap();
        assert_eq!(&l.lines[..2], &["a", "b"]);
        assert_eq!(l.lines[2].len(), MAX_LINE);
        assert_eq!(l.cut, vec![2]);
        assert!(l.lines[3].ends_with("ok"));
    }

    #[test]
    fn follows_growth_and_truncation() {
        let dir = tempfile::tempdir().unwrap();
        let p = dir.path().join("c.log");
        std::fs::write(&p, "one\ntwo\n").unwrap();
        let (bf, rx) = open(&p);
        assert_eq!(wait_done(&rx).lines, 2);
        let mut f = std::fs::OpenOptions::new().append(true).open(&p).unwrap();
        writeln!(f, "three").unwrap();
        drop(f);
        bf.refresh();
        let pr = wait_lines(&rx, 3);
        assert_eq!(pr.generation, 0);
        assert_eq!(bf.lines(2, 1).unwrap().lines, vec!["three"]);
        // pm2 flush: truncate to empty, then new output.
        std::fs::write(&p, "fresh\n").unwrap();
        bf.refresh();
        let pr = wait_lines(&rx, 1);
        assert_eq!(pr.generation, 1);
        assert_eq!(bf.lines(0, 5).unwrap().lines, vec!["fresh"]);
    }

    #[test]
    fn search_finds_lines() {
        let dir = tempfile::tempdir().unwrap();
        let p = dir.path().join("d.log");
        let mut f = File::create(&p).unwrap();
        for i in 0..200_000u32 {
            if i % 1000 == 7 {
                writeln!(f, "{i} ERROR boom ERROR").unwrap();
            } else {
                writeln!(f, "{i} info fine").unwrap();
            }
        }
        write!(f, "tail error").unwrap();
        drop(f);
        let (bf, rx) = open(&p);
        wait_done(&rx);
        let hits = std::cell::RefCell::new(Vec::new());
        let done = std::cell::Cell::new(false);
        let cb = |b: BigSearchBatch| {
            hits.borrow_mut().extend(b.hits);
            if b.done {
                done.set(true);
            }
        };
        bf.search("ERROR", BigSearchOpts { case_sensitive: true, regex: false }, cb).unwrap();
        assert!(done.get());
        let h = hits.borrow().clone();
        assert_eq!(h.len(), 200);
        assert_eq!(h[0], 7);
        assert_eq!(h[199], 199_007);
        hits.borrow_mut().clear();
        bf.search("error", BigSearchOpts { case_sensitive: false, regex: false }, cb).unwrap();
        assert_eq!(hits.borrow().len(), 201);
        assert_eq!(*hits.borrow().last().unwrap(), 200_000);
        hits.borrow_mut().clear();
        // A regex that could span lines only counts lines that match on their own.
        bf.search(r"fine\s+1", BigSearchOpts { case_sensitive: true, regex: true }, cb).unwrap();
        assert!(hits.borrow().is_empty());
        hits.borrow_mut().clear();
        bf.search(r"^1999\d\d ", BigSearchOpts { case_sensitive: true, regex: true }, cb).unwrap();
        assert_eq!(hits.borrow().len(), 100);
        assert!(bf.search("(", BigSearchOpts { case_sensitive: true, regex: true }, cb).is_err());
    }

    #[test]
    fn search_counts_a_huge_line_once() {
        let dir = tempfile::tempdir().unwrap();
        let p = dir.path().join("e.log");
        let mut data = b"first\n".to_vec();
        for _ in 0..(3 * CHUNK / 10) {
            data.extend(b"abc ERROR ");
        }
        data.extend(b"\nERROR after\n");
        std::fs::write(&p, &data).unwrap();
        let (bf, rx) = open(&p);
        wait_done(&rx);
        let hits = std::cell::RefCell::new(Vec::new());
        bf.search("ERROR", BigSearchOpts { case_sensitive: true, regex: false }, |b| hits.borrow_mut().extend(b.hits)).unwrap();
        assert_eq!(*hits.borrow(), vec![1, 2]);
    }

    /// `cargo test --release -p glance-core bigfile_bench -- --ignored --nocapture`
    #[test]
    #[ignore]
    fn bigfile_bench() {
        let dir = tempfile::tempdir().unwrap();
        let p = dir.path().join("big.log");
        let mut f = std::io::BufWriter::new(File::create(&p).unwrap());
        let mut i = 0u64;
        let mut written = 0u64;
        while written < 600 * 1024 * 1024 {
            let l = if i % 37 == 0 {
                format!("2026-12-07 10:00:{:02} \x1b[31mERROR\x1b[0m [payments] ECONNRESET upstream req={i}\n", i % 60)
            } else {
                format!("2026-12-07 10:00:{:02} \x1b[32mINFO \x1b[0m GET /api/v1/payments 200 - 12ms req_id={i:x}\n", i % 60)
            };
            written += l.len() as u64;
            f.write_all(l.as_bytes()).unwrap();
            i += 1;
        }
        drop(f);
        let t = Instant::now();
        let (bf, rx) = open(&p);
        let pr = wait_done(&rx);
        println!("indexed {} lines / {} MB in {:?}", pr.lines, pr.size >> 20, t.elapsed());
        let t = Instant::now();
        let l = bf.lines(pr.lines / 2, 60).unwrap();
        println!("60 lines from the middle in {:?}: {}", t.elapsed(), l.lines[0]);
        let t = Instant::now();
        let n = std::cell::Cell::new(0usize);
        bf.search("ECONNRESET", BigSearchOpts { case_sensitive: false, regex: false }, |b| n.set(n.get() + b.hits.len())).unwrap();
        println!("search: {} hits in {:?}", n.get(), t.elapsed());
        let t = Instant::now();
        bf.search(r"req_id=f+\b", BigSearchOpts { case_sensitive: true, regex: true }, |b| n.set(n.get() + b.hits.len())).unwrap();
        println!("regex search in {:?}", t.elapsed());
    }
}
