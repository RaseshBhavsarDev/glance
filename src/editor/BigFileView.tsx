// M19 large file viewer: read-only, for text files over 2 MB (logs first).
// Rust keeps a sparse line index (src: crates/glance-core/src/bigfile.rs); this view renders only
// the visible rows from a small page cache, so memory stays flat at any file size.
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useStore, type Tab } from '../store';
import {
  api, errText, onBigProgress, onBigSearch, onRepoChanged, type BigProgress,
} from '../ipc';
import { parseAnsi, type Seg } from './ansi';
import { formatSize } from './Message';
import { IconArrowDown, IconArrowUp } from '../icons';

const ROW = 20;          // px, matches --code-line
const PAGE = 256;        // lines per fetched page
const MAX_PAGES = 48;    // pages kept (≈12k lines)
const MARGIN = 64;       // lines prefetched above/below the screen

interface Page { lines: string[]; cut: Set<number> }

/** Log-like files open at the end with Follow on. */
export const isLogPath = (p: string) => /\.(log|out|err)(\.\d+)?$/i.test(p) || /(^|\/)logs?\//i.test(p);

const fmt = (n: number) => n.toLocaleString('en-US');

function searchRegex(q: string, caseSensitive: boolean, regex: boolean): RegExp | null {
  if (!q) return null;
  try {
    return new RegExp(regex ? q : q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), caseSensitive ? 'g' : 'gi');
  } catch {
    return null;
  }
}

/** Styled segments with search matches wrapped in <mark>. */
function renderLine(line: string, re: RegExp | null, current: boolean): ReactNode[] {
  const segs: Seg[] = parseAnsi(line);
  const ranges: [number, number][] = [];
  if (re) {
    const plain = segs.map((s) => s.text).join('');
    re.lastIndex = 0;
    for (let m = re.exec(plain); m && ranges.length < 200; m = re.exec(plain)) {
      if (m[0].length === 0) { re.lastIndex++; continue; }
      ranges.push([m.index, m.index + m[0].length]);
    }
  }
  const out: ReactNode[] = [];
  let pos = 0, ri = 0, k = 0;
  for (const s of segs) {
    let i = 0;
    while (i < s.text.length) {
      const abs = pos + i;
      while (ri < ranges.length && ranges[ri][1] <= abs) ri++;
      const r = ranges[ri];
      let end: number, marked = false;
      if (r && r[0] <= abs) { end = Math.min(s.text.length, r[1] - pos); marked = true; }
      else end = r ? Math.min(s.text.length, r[0] - pos) : s.text.length;
      const text = s.text.slice(i, end);
      const span = s.cls || s.style
        ? <span key={k++} className={s.cls || undefined} style={s.style ? styleOf(s.style) : undefined}>{text}</span>
        : text;
      out.push(marked ? <mark key={k++} className={current ? 'bf-cur' : undefined}>{span}</mark> : span);
      i = end;
    }
    pos += s.text.length;
  }
  return out;
}

function styleOf(css: string): React.CSSProperties {
  const o: Record<string, string> = {};
  for (const d of css.split(';')) { const [k, v] = d.split(':'); if (k && v) o[k] = v; }
  return o;
}

const lowerBound = (a: number[], x: number) => { let lo = 0, hi = a.length; while (lo < hi) { const m = (lo + hi) >> 1; if (a[m] < x) lo = m + 1; else hi = m; } return lo; };

export function BigFileView({ tab }: { tab: Tab }) {
  const [fileId, setFileId] = useState<number | null>(null);
  const [prog, setProg] = useState<BigProgress | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [top, setTop] = useState(0);
  const [rows, setRows] = useState(30);
  const [follow, setFollow] = useState(() => isLogPath(tab.path));
  const [pending, setPending] = useState(0);
  const [tick, setTick] = useState(0);
  const pages = useRef(new Map<number, Page>());
  const inflight = useRef(new Set<number>());
  const genRef = useRef(0);
  const viewport = useRef<HTMLDivElement>(null);
  const linesBox = useRef<HTMLDivElement>(null);
  const track = useRef<HTMLDivElement>(null);
  const findInput = useRef<HTMLInputElement>(null);
  const wheelAcc = useRef(0);
  const st = useRef({ top: 0, rows: 30, lines: 0, follow, done: false });

  // Search
  const [query, setQuery] = useState('');
  const [caseSensitive, setCase] = useState(false);
  const [regex, setRegex] = useState(false);
  const hits = useRef<number[]>([]);
  const [hitCount, setHitCount] = useState(0);
  const [scan, setScan] = useState<{ pct: number; done: boolean; truncated: boolean } | null>(null);
  const [searchErr, setSearchErr] = useState<string | null>(null);
  const [curHit, setCurHit] = useState<number | null>(null);
  const token = useRef(0);

  const lines = prog?.lines ?? 0;
  const maxTop = Math.max(0, lines - rows);
  st.current = { top, rows, lines, follow, done: !!prog?.done };

  // Open / close.
  useEffect(() => {
    let alive = true, id: number | null = null;
    useStore.getState().setCursor(null);
    const unProg = onBigProgress((p) => {
      if (p.id !== id) return;
      setProg((old) => {
        if (old && p.generation !== old.generation) {
          // Truncated (pm2 flush) or replaced (rotation): start over.
          pages.current.clear(); inflight.current.clear(); genRef.current++;
          setPending(0);
          setTop(0);
        } else if (old && p.lines !== old.lines) {
          // Lines appended: the last page may have grown.
          for (let pg = Math.floor(Math.max(0, old.lines - 1) / PAGE); pg <= Math.floor(p.lines / PAGE); pg++) pages.current.delete(pg);
          if (old.done && !st.current.follow && p.lines > old.lines) setPending((n) => n + (p.lines - old.lines));
        }
        return p;
      });
    });
    api.bigOpen(tab.path).then((p) => {
      id = p.id;
      if (!alive) { void api.bigClose(p.id); return; }
      setFileId(p.id);
      setProg((old) => old ?? p);
    }).catch((e) => { if (alive) setError(errText(e)); });
    return () => {
      alive = false;
      void unProg.then((f) => f());
      if (id != null) { void api.bigSearchCancel(id); void api.bigClose(id); }
      useStore.setState({ bigInfo: null });
    };
  }, [tab.path]);

  // The file changed on disk → let Rust index the new part (or start over).
  useEffect(() => {
    if (fileId == null) return;
    const un = onRepoChanged((e) => { if (e.paths.includes(tab.path)) void api.bigRefresh(fileId); });
    return () => { void un.then((f) => f()); };
  }, [fileId, tab.path]);

  // Follow keeps the newest lines on screen.
  useEffect(() => { if (follow) setTop(maxTop); }, [follow, maxTop]);
  useEffect(() => { if (top > maxTop) setTop(maxTop); }, [top, maxTop]);

  // Rows that fit.
  useLayoutEffect(() => {
    const el = viewport.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setRows(Math.max(1, Math.floor((el.clientHeight - 8) / ROW))));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // Fetch the pages around the screen.
  useEffect(() => {
    if (fileId == null || !lines) return;
    const first = Math.max(0, top - MARGIN), last = Math.min(lines - 1, top + rows + MARGIN);
    const gen = genRef.current;
    for (let pg = Math.floor(first / PAGE); pg <= Math.floor(last / PAGE); pg++) {
      if (pages.current.has(pg) || inflight.current.has(pg)) continue;
      inflight.current.add(pg);
      api.bigLines(fileId, pg * PAGE, PAGE).then((r) => {
        if (gen !== genRef.current) return;
        inflight.current.delete(pg);
        pages.current.set(pg, { lines: r.lines, cut: new Set(r.cut) });
        // Keep the cache small: drop the pages farthest from the screen.
        if (pages.current.size > MAX_PAGES) {
          const here = Math.floor(st.current.top / PAGE);
          const far = [...pages.current.keys()].sort((a, b) => Math.abs(b - here) - Math.abs(a - here));
          for (const k of far.slice(0, pages.current.size - MAX_PAGES)) pages.current.delete(k);
        }
        setTick((t) => t + 1);
      }).catch(() => { inflight.current.delete(pg); });
    }
  }, [fileId, top, rows, lines, tick]);

  // Footer text.
  useEffect(() => {
    if (!prog) return;
    const end = Math.min(lines, top + rows);
    const parts = [lines ? `Ln ${fmt(top + 1)}–${fmt(end)} of ${fmt(lines)}` : 'Empty', formatSize(prog.size)];
    if (!prog.done) parts.push(`indexing ${Math.floor((prog.indexed / Math.max(1, prog.size)) * 100)}%`);
    useStore.setState({ bigInfo: parts.join(' · ') });
  }, [prog, top, rows, lines]);

  /** Scroll to a line; scrolling away from the end pauses Follow, reaching it resumes. */
  const scrollTo = useCallback((t: number) => {
    const s = st.current;
    const max = Math.max(0, s.lines - s.rows);
    const next = Math.max(0, Math.min(max, Math.round(t)));
    setTop(next);
    if (next < max) setFollow(false);
    else if (s.done) { setFollow(true); setPending(0); }
  }, []);

  // Wheel: vertical scrolls lines; horizontal is left to the browser.
  useEffect(() => {
    const el = viewport.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      if (Math.abs(e.deltaY) < Math.abs(e.deltaX)) return;
      e.preventDefault();
      const px = e.deltaMode === 1 ? e.deltaY * ROW : e.deltaMode === 2 ? e.deltaY * st.current.rows * ROW : e.deltaY;
      wheelAcc.current += px;
      const n = Math.trunc(wheelAcc.current / ROW);
      if (n) { wheelAcc.current -= n * ROW; scrollTo(st.current.top + n); }
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [scrollTo]);

  const onKey = (e: React.KeyboardEvent) => {
    const s = st.current;
    const k = e.key;
    let t: number | null = null;
    if (k === 'ArrowDown' && e.metaKey) t = Infinity;
    else if (k === 'ArrowUp' && e.metaKey) t = 0;
    else if (k === 'ArrowDown') t = s.top + 1;
    else if (k === 'ArrowUp') t = s.top - 1;
    else if (k === 'PageDown' || (k === ' ' && !e.shiftKey)) t = s.top + s.rows - 1;
    else if (k === 'PageUp' || (k === ' ' && e.shiftKey)) t = s.top - s.rows + 1;
    else if (k === 'Home') t = 0;
    else if (k === 'End') t = Infinity;
    if (t == null) return;
    e.preventDefault();
    scrollTo(t === Infinity ? s.lines : t);
  };

  // ⌘F focuses the find box (the view is only mounted for the active tab).
  useEffect(() => {
    const onDown = (e: KeyboardEvent) => {
      if (e.metaKey && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'f') {
        e.preventDefault();
        findInput.current?.focus();
        findInput.current?.select();
      }
    };
    window.addEventListener('keydown', onDown);
    return () => window.removeEventListener('keydown', onDown);
  }, []);

  // Reveal a line (Search panel / quick open with a line).
  const lastReveal = useRef<number | null>(null);
  useEffect(() => {
    const r = tab.reveal;
    if (!r || r.nonce === lastReveal.current || !lines) return;
    lastReveal.current = r.nonce;
    setFollow(false);
    setTop(Math.max(0, Math.min(maxTop, r.line - 1 - Math.floor(rows / 2))));
  }, [tab.reveal, lines, maxTop, rows]);

  // ---- Search ----
  const runSearch = useCallback(() => {
    if (fileId == null) return;
    const my = ++token.current;
    hits.current = [];
    setHitCount(0);
    setCurHit(null);
    setSearchErr(null);
    if (!query) { setScan(null); void api.bigSearchCancel(fileId); return; }
    setScan({ pct: 0, done: false, truncated: false });
    api.bigSearch(fileId, query, { caseSensitive, regex }, my).catch((e) => {
      if (token.current === my) { setSearchErr(errText(e)); setScan(null); }
    });
  }, [fileId, query, caseSensitive, regex]);

  useEffect(() => {
    const t = setTimeout(runSearch, 250);
    return () => clearTimeout(t);
  }, [runSearch, prog?.generation]);

  useEffect(() => {
    if (fileId == null) return;
    const un = onBigSearch((b) => {
      if (b.id !== fileId || b.searchId !== token.current) return;
      if (b.hits.length) { hits.current.push(...b.hits); setHitCount(hits.current.length); }
      setScan({ pct: b.size ? Math.floor((b.scanned / b.size) * 100) : 100, done: b.done, truncated: b.truncated });
    });
    return () => { void un.then((f) => f()); };
  }, [fileId]);

  const step = (dir: 1 | -1) => {
    const h = hits.current;
    if (!h.length) return;
    const s = st.current;
    let i: number;
    if (dir > 0) {
      const from = curHit ?? s.top - 1;
      i = lowerBound(h, from + 1);
      if (i >= h.length) i = 0;
    } else {
      const from = curHit ?? s.top + s.rows;
      i = lowerBound(h, from) - 1;
      if (i < 0) i = h.length - 1;
    }
    const line = h[i];
    setCurHit(line);
    setFollow(false);
    setTop(Math.max(0, Math.min(Math.max(0, s.lines - s.rows), line - Math.floor(s.rows / 2))));
  };

  const re = useMemo(() => searchRegex(query, caseSensitive, regex), [query, caseSensitive, regex]);
  const hitSet = useMemo(() => {
    // Hits on screen, for row highlighting.
    const h = hits.current, set = new Set<number>();
    for (let i = lowerBound(h, top); i < h.length && h[i] < top + rows; i++) set.add(h[i]);
    return set;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [top, rows, hitCount]);

  // ---- Scrollbar ----
  const [trackH, setTrackH] = useState(0);
  useLayoutEffect(() => {
    const el = track.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setTrackH(el.clientHeight));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const thumbH = lines ? Math.max(28, Math.min(trackH, (rows / lines) * trackH)) : trackH;
  const thumbTop = maxTop ? (top / maxTop) * (trackH - thumbH) : 0;
  const onTrackDown = (e: React.MouseEvent) => {
    e.preventDefault();
    const rect = track.current!.getBoundingClientRect();
    const onThumb = e.clientY - rect.top >= thumbTop && e.clientY - rect.top <= thumbTop + thumbH;
    const grab = onThumb ? e.clientY - rect.top - thumbTop : thumbH / 2;
    const move = (y: number) => {
      const s = st.current, max = Math.max(0, s.lines - s.rows);
      const frac = (y - rect.top - grab) / Math.max(1, rect.height - thumbH);
      scrollTo(Math.max(0, Math.min(1, frac)) * max);
    };
    if (!onThumb) move(e.clientY);
    const mm = (ev: MouseEvent) => move(ev.clientY);
    const mu = () => { window.removeEventListener('mousemove', mm); window.removeEventListener('mouseup', mu); };
    window.addEventListener('mousemove', mm);
    window.addEventListener('mouseup', mu);
  };
  const ticks = useMemo(() => {
    // One tick per pixel row at most.
    const h = hits.current, n = Math.max(1, Math.floor(trackH / 3));
    if (!h.length || !lines) return [] as number[];
    const seen = new Set<number>();
    const step = Math.max(1, Math.floor(h.length / 4000));
    for (let i = 0; i < h.length; i += step) seen.add(Math.floor((h[i] / lines) * n));
    return [...seen].map((b) => (b / n) * trackH);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hitCount, lines, trackH]);

  // ---- Rows ----
  const gutter = Math.max(4, fmt(lines).length);
  const rowsOut: ReactNode[] = [];
  const end = Math.min(lines, top + rows);
  for (let i = top; i < end; i++) {
    const pg = pages.current.get(Math.floor(i / PAGE));
    const text = pg?.lines[i % PAGE];
    const cut = pg?.cut.has(i % PAGE);
    const cls = `bf-row${i === curHit ? ' cur' : hitSet.has(i) ? ' hit' : ''}`;
    rowsOut.push(
      <div key={i} className={cls}>
        <span className="bf-no">{fmt(i + 1)}</span>
        <span className="bf-tx">
          {text == null ? <span className="bf-loading" /> : renderLine(text, re, i === curHit)}
          {cut && <span className="bf-cut" title="This line is very long. Open in Editor to see all of it."> … line cut</span>}
        </span>
      </div>,
    );
  }

  if (error) {
    return (
      <div className="editor-message">
        <div>{error}</div>
        <button className="btn" onClick={() => api.openInEditor(tab.path, null).catch(() => {})}>Open in Editor</button>
      </div>
    );
  }

  const countText = searchErr
    ? searchErr.replace(/^Invalid regular expression: /, 'Invalid regex')
    : !query || !scan ? ''
      : `${fmt(hitCount)}${scan.truncated ? '+' : ''} match${hitCount === 1 ? '' : 'es'}${scan.done ? '' : ` · searching ${scan.pct}%`}`;
  const indexing = prog && !prog.done;

  return (
    <div className="bigfile" style={{ ['--bf-gutter' as string]: `${gutter}ch` }}>
      <div className="bf-bar">
        <div className="bf-find">
          <input
            ref={findInput}
            value={query}
            placeholder={`Search ${prog ? formatSize(prog.size) : ''}…`}
            spellCheck={false}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') { e.preventDefault(); step(e.shiftKey ? -1 : 1); }
              if (e.key === 'Escape') { e.preventDefault(); viewport.current?.focus(); }
            }}
          />
          <button className={`bf-opt${caseSensitive ? ' on' : ''}`} title="Match Case" onClick={() => setCase((v) => !v)}>Aa</button>
          <button className={`bf-opt${regex ? ' on' : ''}`} title="Use Regular Expression" onClick={() => setRegex((v) => !v)}>.*</button>
          <span className={`bf-count${searchErr ? ' err' : ''}`}>{countText}</span>
          <button className="icon-btn" title="Previous Match (⇧Enter)" aria-label="Previous Match" disabled={!hitCount} onClick={() => step(-1)}><IconArrowUp /></button>
          <button className="icon-btn" title="Next Match (Enter)" aria-label="Next Match" disabled={!hitCount} onClick={() => step(1)}><IconArrowDown /></button>
        </div>
        <button className="hb-btn" title="Go to the first line (⌘↑)" onClick={() => scrollTo(0)}>⤒ Top</button>
        <button className="hb-btn" title="Go to the last line (⌘↓)" onClick={() => scrollTo(lines)}>⤓ End</button>
        <button
          className={`hb-btn bf-follow${follow ? ' on' : ''}`}
          title={follow ? 'Following new lines as they are written. Click to stop.' : 'Show new lines as they are written'}
          onClick={() => { setFollow((f) => !f); setPending(0); }}
        >
          <span className="bf-dot" /> Follow
        </button>
      </div>
      <div className="bf-view">
        <div className="bf-viewport" ref={viewport} tabIndex={0} onKeyDown={onKey}>
          <div className="bf-lines" ref={linesBox}>{rowsOut}</div>
        </div>
        <div className="bf-track" ref={track} onMouseDown={onTrackDown}>
          {ticks.map((y) => <div key={y} className="bf-tick" style={{ top: y }} />)}
          <div className="bf-thumb" style={{ top: thumbTop, height: thumbH }} />
        </div>
        {!follow && pending > 0 && (
          <button className="bf-new" onClick={() => { scrollTo(st.current.lines); setFollow(true); setPending(0); }}>
            ↓ {fmt(pending)} new line{pending === 1 ? '' : 's'}
          </button>
        )}
        {indexing && prog && (
          <div className="bf-indexing" role="status">
            <div>Indexing lines… <b>{Math.floor((prog.indexed / Math.max(1, prog.size)) * 100)}%</b></div>
            <div className="bf-pb"><i style={{ width: `${(prog.indexed / Math.max(1, prog.size)) * 100}%` }} /></div>
          </div>
        )}
      </div>
    </div>
  );
}
