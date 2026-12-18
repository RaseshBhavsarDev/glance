// 1.0 History view: commits newest first (no graph), 200 at a time. Click a commit to see its
// message and files; click a file for a read-only diff tab (first parent ↔ commit).
// With a path filter it is File History (follows renames). Lazy-loaded by the Sidebar.
import { useCallback, useEffect, useRef, useState } from 'react';
import { api, errText, type Change, type CommitInfo } from '../ipc';
import { useStore, basename, dirname } from '../store';
import { FileIcon, IconClose, IconRefresh } from '../icons';
import { gitColorVar, CODE_TITLE } from './git';
import { useHistoryUi } from './historyState';
import { ContextMenu, type MenuItem } from '../overlays/ContextMenu';

const PAGE = 200;

/** Commit details are immutable: keep a few around so re-expanding is instant. */
interface Detail { message: string; files: Change[] }
const details = new Map<string, Promise<Detail>>();
function detail(sha: string): Promise<Detail> {
  let p = details.get(sha);
  if (!p) {
    p = Promise.all([api.commitMessage(sha), api.commitFiles(sha)]).then(([message, files]) => ({ message, files }));
    p.catch(() => details.delete(sha));
    details.set(sha, p);
    if (details.size > 60) details.delete(details.keys().next().value!);
  }
  return p;
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
/** "just now", "5m ago", "2h ago", "yesterday", "3d ago", "2w ago", then "Mar 3" / "Mar 3, 2023". */
export function commitAge(time: number, now = Date.now()): string {
  const s = Math.max(0, Math.round(now / 1000 - time));
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.floor(s / 60)}m ago`;
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`;
  const d = Math.floor(s / 86400);
  if (d === 1) return 'yesterday';
  if (d < 7) return `${d}d ago`;
  if (d < 35) return `${Math.floor(d / 7)}w ago`;
  const t = new Date(time * 1000);
  const y = t.getFullYear() === new Date(now).getFullYear() ? '' : `, ${t.getFullYear()}`;
  return `${MONTHS[t.getMonth()]} ${t.getDate()}${y}`;
}

type Chip = { label: string; kind: 'head' | 'branch' | 'remote' | 'tag' };
function chips(refs: string[]): Chip[] {
  const out: Chip[] = [];
  for (const r of refs) {
    if (r.startsWith('HEAD -> ')) out.push({ label: r.slice(8), kind: 'head' }, { label: 'HEAD', kind: 'branch' });
    else if (r === 'HEAD') out.push({ label: 'HEAD', kind: 'branch' });
    else if (r.startsWith('tag: ')) out.push({ label: r.slice(5), kind: 'tag' });
    else if (r.endsWith('/HEAD')) continue; // origin/HEAD: noise
    else out.push({ label: r, kind: r.includes('/') ? 'remote' : 'branch' });
  }
  return out;
}

const copy = (text: string, what: string) => {
  navigator.clipboard.writeText(text).then(
    () => useStore.getState().toast(`${what} copied`, 'success'),
    () => useStore.getState().toast(`Couldn’t copy the ${what.toLowerCase()}`),
  );
};

export function HistoryView() {
  const path = useHistoryUi((s) => s.path);
  const setPath = useHistoryUi((s) => s.setPath);
  // Reload when HEAD moves (commit, checkout, pull, reset…).
  const head = useStore((s) => `${s.status?.branch ?? ''}@${s.status?.head ?? ''}`);
  const repoRoot = useStore((s) => s.repo?.root);
  const [list, setList] = useState<CommitInfo[]>([]);
  const [done, setDone] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const [menu, setMenu] = useState<{ x: number; y: number; c: CommitInfo } | null>(null);
  const seq = useRef(0);
  const busy = useRef(false);

  const load = useCallback(async (skip: number) => {
    const my = skip === 0 ? ++seq.current : seq.current;
    busy.current = true;
    setLoading(true);
    try {
      const page = await api.gitLog(path, skip, PAGE);
      if (my !== seq.current) return;
      setList((l) => (skip === 0 ? page : [...l, ...page]));
      setDone(page.length < PAGE);
      setError(null);
    } catch (e) {
      if (my === seq.current) { setError(errText(e)); if (skip === 0) setList([]); }
    } finally {
      if (my === seq.current) { busy.current = false; setLoading(false); }
    }
  }, [path]);

  useEffect(() => { void load(0); }, [load, head, repoRoot]);
  useEffect(() => { setOpen(null); }, [path, repoRoot]);

  const onScroll = (e: React.UIEvent<HTMLDivElement>) => {
    const el = e.currentTarget;
    if (!done && !busy.current && el.scrollTop + el.clientHeight > el.scrollHeight - 400) void load(list.length);
  };

  const menuItems = (c: CommitInfo): MenuItem[] => [
    { label: 'Copy Commit Hash', run: () => copy(c.sha, 'Commit hash') },
    { label: 'Copy Short Hash', run: () => copy(c.short, 'Short hash') },
    { label: 'Copy Commit Message', run: () => void detail(c.sha).then((d) => copy(d.message.trim(), 'Commit message'), () => {}) },
  ];

  return (
    <div className="view history-view">
      <div className="view-head">
        <div className="vh-row">
          <span className="vh-title">History</span>
          <div className="vh-actions">
            <button className="icon-btn" title="Refresh" aria-label="Refresh" onClick={() => { details.clear(); void load(0); }}><IconRefresh /></button>
          </div>
        </div>
        {path && (
          <div className="hist-filter" title={path}>
            <FileIcon name={path} />
            <span className="hf-text">History of <b>{path}</b></span>
            <button className="icon-btn" title="Show all commits" aria-label="Clear file filter" onClick={() => setPath(null)}><IconClose /></button>
          </div>
        )}
      </div>
      <div className="hist-list" role="list" aria-label="Commits" onScroll={onScroll}>
        {error && <div className="hist-msg">{error}</div>}
        {!error && !loading && list.length === 0 && (
          <div className="hist-msg">{path ? 'No commits touch this file.' : 'No commits yet.'}</div>
        )}
        {list.map((c) => (
          <CommitRow
            key={c.sha}
            c={c}
            path={path}
            open={open === c.sha}
            onToggle={() => setOpen(open === c.sha ? null : c.sha)}
            onMenu={(e) => { e.preventDefault(); setMenu({ x: e.clientX, y: e.clientY, c }); }}
          />
        ))}
        {loading && <div className="hist-msg dim">Loading…</div>}
      </div>
      {menu && <ContextMenu x={menu.x} y={menu.y} items={menuItems(menu.c)} onClose={() => setMenu(null)} />}
    </div>
  );
}

function CommitRow({ c, path, open, onToggle, onMenu }: {
  c: CommitInfo; path: string | null; open: boolean; onToggle: () => void; onMenu: (e: React.MouseEvent) => void;
}) {
  const [d, setD] = useState<Detail | null>(null);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    if (!open || d) return;
    let alive = true;
    detail(c.sha).then((x) => { if (alive) setD(x); }, (e) => { if (alive) setErr(errText(e)); });
    return () => { alive = false; };
  }, [open, d, c]);
  // File History: expanding a commit opens its diff of the file right away.
  useEffect(() => {
    if (!open || !d || !path) return;
    const f = d.files.find((x) => x.path === path) ?? (d.files.length === 1 ? d.files[0] : undefined);
    if (f) useStore.getState().openCommitFile(c, f);
  }, [open, d, c, path]);
  const ch = chips(c.refs);
  const body = d ? d.message.replace(/^[^\n]*\n?/, '').trim() : '';
  const merge = c.parents.length > 1;
  return (
    <div className={`hist-item${open ? ' open' : ''}`} role="listitem">
      <button className="hist-row" onClick={onToggle} onContextMenu={onMenu} aria-expanded={open} title={`${c.subject}\n${c.author} <${c.email}>\n${new Date(c.time * 1000).toLocaleString()}`}>
        <span className={`hr-sub${merge ? ' merge' : ''}`}>{c.subject || '(no message)'}</span>
        <span className="hr-meta num">{c.author} · {commitAge(c.time)} · <span className="mono">{c.short}</span></span>
        {ch.length > 0 && (
          <span className="hr-chips">
            {ch.map((x) => <span key={x.kind + x.label} className={`hist-chip ${x.kind}`}>{x.label}</span>)}
          </span>
        )}
      </button>
      {open && (
        <div className="hist-detail">
          {err && <div className="hist-msg">{err}</div>}
          {!d && !err && <div className="hist-msg dim">Loading…</div>}
          {body && <pre className="hd-body">{body}</pre>}
          {d && d.files.length === 0 && <div className="hist-msg dim">No file changes.</div>}
          {d?.files.map((f) => (
            <button
              key={`${f.code}:${f.path}`}
              className={`hd-file${path && f.path === path ? ' match' : ''}`}
              title={`${f.origPath ? `${f.origPath} → ` : ''}${f.path} · ${CODE_TITLE[f.code]}`}
              onClick={() => useStore.getState().openCommitFile(c, f)}
              onDoubleClick={() => useStore.getState().openCommitFile(c, f, false)}
            >
              <FileIcon name={f.path} />
              <span className={`hdf-name${f.code === 'D' ? ' strike' : ''}`}>{basename(f.path)}</span>
              <span className="hdf-dir">{f.origPath ? `from ${f.origPath}` : dirname(f.path)}</span>
              <span className="hdf-code" style={{ color: gitColorVar(f.code) }}>{f.code}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
