import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import { useStore } from './store';
import { getCurrentWebview } from '@tauri-apps/api/webview';
import { api, errText } from './ipc';
import { useSettings } from './settings';

// First-run sheet: its own chunk, fetched only when `onboarded` is still false.
const Onboarding = lazy(() => import('./Onboarding'));

function tildify(p: string) {
  const m = p.match(/^\/Users\/[^/]+/);
  return m ? '~' + p.slice(m[0].length) : p;
}

function ago(ms: number) {
  const s = Math.max(0, (Date.now() - ms) / 1000);
  if (s < 60) return 'just now';
  const units: [number, string][] = [[60, 'min'], [3600, 'hr'], [86400, 'day'], [604800, 'wk'], [2629800, 'mo'], [31557600, 'yr']];
  let i = 0;
  while (i + 1 < units.length && s >= units[i + 1][0]) i++;
  const n = Math.floor(s / units[i][0]);
  return `${n} ${units[i][1]}${n === 1 || units[i][1] === 'min' || units[i][1] === 'hr' ? '' : 's'} ago`;
}

const SHORTCUTS: [string, string][] = [
  ['Go to file', '⌘P'],
  ['Search', '⇧⌘F'],
  ['Changes', '⌃⇧G'],
  ['Terminal', '⌃`'],
];

const inTauri = typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
const PARENT_KEY = 'glance.cloneParent';

/** 1.0 "Clone Repository…" sheet: URL + parent folder; opens the clone on success. */
function CloneSheet({ onClose, onCloned }: { onClose: () => void; onCloned: (path: string) => void }) {
  const [url, setUrl] = useState('');
  const [parent, setParent] = useState<string | null>(() => localStorage.getItem(PARENT_KEY));
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const pick = async () => {
    const p = await api.pickFolder().catch(() => null);
    if (p) { setParent(p); localStorage.setItem(PARENT_KEY, p); }
    return p;
  };
  const clone = async () => {
    const u = url.trim();
    if (!u || busy) return;
    const dir = parent ?? await pick();
    if (!dir) return;
    setBusy(true); setErr(null);
    try { const path = await api.cloneRepo(u, dir); onCloned(path); }
    catch (e) { setErr(errText(e)); setBusy(false); }
  };
  useEffect(() => {
    const k = (e: KeyboardEvent) => { if (e.key === 'Escape' && !busy) { e.preventDefault(); onClose(); } };
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, [busy, onClose]);
  return (
    <div className="ob-backdrop" onMouseDown={(e) => { if (e.target === e.currentTarget && !busy) onClose(); }}>
      <form className="ob-sheet clone-sheet" role="dialog" aria-modal="true" aria-labelledby="clone-title"
        onSubmit={(e) => { e.preventDefault(); void clone(); }}>
        <h1 id="clone-title">Clone Repository</h1>
        <label className="clone-field">
          <span className="ob-lab">Repository URL</span>
          <input className="clone-input" value={url} onChange={(e) => setUrl(e.target.value)} disabled={busy} autoFocus
            placeholder="https://github.com/owner/repo.git" spellCheck={false} autoCorrect="off" autoCapitalize="off" />
        </label>
        <div className="clone-field">
          <span className="ob-lab">Clone into</span>
          <div className="clone-dir">
            <span className={`clone-path${parent ? '' : ' none'}`} title={parent ?? undefined}>{parent ? tildify(parent) : 'No folder chosen'}</span>
            <button type="button" className="ob-btn sm" disabled={busy} onClick={() => void pick()}>{parent ? 'Change…' : 'Choose…'}</button>
          </div>
        </div>
        {err && <div className="clone-err" role="alert">{err}</div>}
        <div className="clone-foot">
          {busy && <span className="clone-status"><span className="clone-spin spin" aria-hidden="true" />Cloning…</span>}
          <button type="button" className="ob-btn" disabled={busy} onClick={onClose}>Cancel</button>
          <button type="submit" className="ob-btn pri" disabled={busy || !url.trim()}>{busy ? 'Cloning…' : 'Clone'}</button>
        </div>
      </form>
    </div>
  );
}

export function Welcome() {
  const recents = useStore((s) => s.recents);
  const { loadRecents, openFolder, openRepo } = useStore.getState();
  const list = useRef<HTMLDivElement>(null);
  useEffect(() => { void loadRecents(); }, [loadRecents]);
  const needsOnboarding = useSettings((s) => s.loaded && !s.s.onboarded);
  const [onboardingDone, setOnboardingDone] = useState(false);
  const showOnboarding = needsOnboarding && !onboardingDone;
  const [cloning, setCloning] = useState(false);
  const [dragging, setDragging] = useState(false);

  // Drop a folder (or a file: its folder opens) anywhere on the Welcome window.
  useEffect(() => {
    if (!inTauri) return;
    let off: (() => void) | undefined;
    let dead = false;
    getCurrentWebview().onDragDropEvent((e) => {
      const p = e.payload;
      if (p.type === 'enter') setDragging(p.paths.length > 0);
      else if (p.type === 'leave') setDragging(false);
      else if (p.type === 'drop') {
        setDragging(false);
        if (p.paths[0]) void openRepo(p.paths[0]);
      }
    }).then((u) => { if (dead) u(); else off = u; }).catch(() => {});
    return () => { dead = true; off?.(); };
  }, [openRepo]);

  // ↑/↓ move between recent cards; Enter activates the focused one (native button behaviour).
  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    if ((e.target as Element).closest('.ob-backdrop')) return;
    const cards = Array.from(list.current?.querySelectorAll<HTMLButtonElement>('.recent-card') ?? []);
    if (!cards.length) return;
    e.preventDefault();
    const i = cards.indexOf(document.activeElement as HTMLButtonElement);
    const next = i < 0 ? (e.key === 'ArrowDown' ? 0 : cards.length - 1)
      : Math.max(0, Math.min(cards.length - 1, i + (e.key === 'ArrowDown' ? 1 : -1)));
    cards[next].focus();
  };

  return (
    <div className={`welcome${dragging ? ' dropping' : ''}`} onKeyDown={onKeyDown}>
      <div className="titlebar-drag" data-tauri-drag-region />
      <div className="welcome-inner">
        <header className="welcome-head">
          <svg width="56" height="56" viewBox="0 0 64 64" aria-hidden="true" className="welcome-logo">
            <rect x="2" y="2" width="60" height="60" rx="14" fill="#17181C" />
            <rect x="2.5" y="2.5" width="59" height="59" rx="13.5" fill="none" stroke="#FFFFFF" strokeOpacity=".08" />
            <rect x="11" y="13" width="42" height="34" rx="4" fill="#202227" stroke="#33363D" />
            <circle cx="16" cy="18" r="1.3" fill="#FF5F57" /><circle cx="20" cy="18" r="1.3" fill="#FEBC2E" /><circle cx="24" cy="18" r="1.3" fill="#28C840" />
            <g strokeLinecap="round" strokeWidth="2.5" fill="none">
              <path d="M15 25.5h3M22 25.5h12" stroke="#F0545C" />
              <path d="M15 32h3M16.5 30.5v3M22 32h18" stroke="#3CC46B" />
              <path d="M15 38.5h3M16.5 37v3M22 38.5h11" stroke="#3CC46B" />
            </g>
            <circle cx="48" cy="47" r="10" fill="#2F7BF5" stroke="#17181C" strokeWidth="2.5" />
            <path d="m43.5 47 3 3 6-6" fill="none" stroke="#FFFFFF" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
          <h1>Glance</h1>
          <p className="welcome-sub">The 6 MB code editor for Mac, with Git built in.</p>
        </header>

        <div className="welcome-actions">
          <button className="welcome-action primary" onClick={() => void openFolder()} autoFocus>
            Open Folder…<span className="wa-key">⌘O</span>
          </button>
          <button className="welcome-action" onClick={() => void api.newWindow().catch(() => {})}>
            New Window<span className="wa-key">⇧⌘N</span>
          </button>
          <button className="welcome-action" onClick={() => setCloning(true)}>
            Clone Repository…
          </button>
        </div>

        <section className="welcome-recent" aria-labelledby="welcome-recent-h">
          <div className="welcome-recent-head">
            <h2 id="welcome-recent-h">Recent</h2>
            {recents.length > 0 && <span>↑↓ to move · ↵ to open</span>}
          </div>
          {recents.length === 0 && <div className="welcome-empty">No recent folders yet. Open a folder to start; Git turns on by itself in a repository.</div>}
          <div className="recent-list" ref={list}>
            {recents.map((r) => (
              <button key={r.path} className="recent-card" title={r.path} onClick={() => void openRepo(r.path)}>
                <svg className="recent-ico" width="16" height="16" viewBox="0 0 16 16" aria-hidden="true"><path d="M2 4.5a1 1 0 0 1 1-1h3l1.5 1.5H13a1 1 0 0 1 1 1V12a1 1 0 0 1-1 1H3a1 1 0 0 1-1-1V4.5Z" /></svg>
                <span className="recent-name">{r.name}</span>
                <span className="recent-path">{tildify(r.path)}</span>
                <span className="recent-time">{r.openedAt ? ago(r.openedAt) : ''}</span>
              </button>
            ))}
          </div>
        </section>

        <dl className="welcome-keys">
          {SHORTCUTS.map(([label, keys]) => (
            <div key={label}><dt>{label}</dt><dd><kbd>{keys}</kbd></dd></div>
          ))}
        </dl>
      </div>
      {dragging && (
        <div className="welcome-drop" aria-hidden="true">
          <div className="welcome-drop-box">
            <svg width="24" height="24" viewBox="0 0 16 16"><path d="M2 4.5a1 1 0 0 1 1-1h3l1.5 1.5H13a1 1 0 0 1 1 1V12a1 1 0 0 1-1 1H3a1 1 0 0 1-1-1V4.5Z" /></svg>
            <span>Drop a folder to open it</span>
          </div>
        </div>
      )}
      {cloning && !showOnboarding && (
        <CloneSheet onClose={() => setCloning(false)} onCloned={(p) => { setCloning(false); void openRepo(p); }} />
      )}
      {showOnboarding && (
        <Suspense fallback={null}><Onboarding onDone={() => setOnboardingDone(true)} /></Suspense>
      )}
    </div>
  );
}
