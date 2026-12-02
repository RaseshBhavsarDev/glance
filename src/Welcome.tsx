import { useEffect, useRef } from 'react';
import { useStore } from './store';
import { api } from './ipc';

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
  ['Quick Open', '⌘P'],
  ['Search', '⌘⇧F'],
  ['Changes', '⌃⇧G'],
  ['Markdown Preview', '⌘⇧V'],
  ['Next Change', 'F7'],
  ['Commit', '⌘↵'],
  ['Open in Terminal', '⌃`'],
];

export function Welcome() {
  const recents = useStore((s) => s.recents);
  const { loadRecents, openFolder, openRepo } = useStore.getState();
  const list = useRef<HTMLDivElement>(null);
  useEffect(() => { void loadRecents(); }, [loadRecents]);

  // ↑/↓ move between recent cards; Enter activates the focused one (native button behaviour).
  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    const cards = Array.from(list.current?.querySelectorAll<HTMLButtonElement>('.recent-card') ?? []);
    if (!cards.length) return;
    e.preventDefault();
    const i = cards.indexOf(document.activeElement as HTMLButtonElement);
    const next = i < 0 ? (e.key === 'ArrowDown' ? 0 : cards.length - 1)
      : Math.max(0, Math.min(cards.length - 1, i + (e.key === 'ArrowDown' ? 1 : -1)));
    cards[next].focus();
  };

  return (
    <div className="welcome" onKeyDown={onKeyDown}>
      <div className="titlebar-drag" data-tauri-drag-region />
      <div className="welcome-inner">
        <div className="welcome-left">
          <header className="welcome-head">
            <svg width="64" height="64" viewBox="0 0 100 100" aria-hidden="true">
              <rect x="4" y="4" width="92" height="92" rx="24" className="logo-bg" />
              <path d="M70 31 A24 24 0 1 0 75 53 L55 53" fill="none" className="logo-arc" strokeWidth="8.5" strokeLinecap="round" strokeLinejoin="round" />
              <circle cx="55" cy="53" r="7.5" className="logo-dot" strokeWidth="5.5" />
            </svg>
            <div>
              <h1>Glance</h1>
              <p className="welcome-sub">Browse, review, commit.</p>
            </div>
          </header>

          <div className="welcome-actions">
            <button className="welcome-action primary" onClick={() => void openFolder()} autoFocus>
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true"><path d="M3 7h6l2 2h10v10H3z" /></svg>
              <span>Open Folder…</span><span className="wa-key">⌘O</span>
            </button>
            <button className="welcome-action" onClick={() => void api.newWindow().catch(() => {})}>
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true"><rect x="3" y="4" width="18" height="16" rx="2" /><path d="M3 9h18" /></svg>
              <span>New Window</span><span className="wa-key">⌘⇧N</span>
            </button>
          </div>

          <section className="welcome-section welcome-shortcuts">
            <h2>Shortcuts</h2>
            <dl className="shortcut-grid">
              {SHORTCUTS.map(([label, keys]) => (
                <div key={label}><dt>{label}</dt><dd><kbd>{keys}</kbd></dd></div>
              ))}
            </dl>
          </section>
        </div>

        <section className="welcome-right">
          <div className="welcome-recent-head"><h2>Recent</h2>{recents.length > 0 && <span className="dim">↑↓ to move · ↵ to open</span>}</div>
          {recents.length === 0 && <div className="dim welcome-empty">No recent folders yet. Open a git repository to start.</div>}
          <div className="recent-list" ref={list}>
            {recents.map((r) => (
              <button key={r.path} className="recent-card" title={r.path} onClick={() => void openRepo(r.path)}>
                <span className="recent-initial" aria-hidden="true">{(r.name[0] ?? '?').toUpperCase()}</span>
                <span className="recent-text">
                  <span className="recent-name">{r.name}</span>
                  <span className="recent-path">{tildify(r.path)}</span>
                </span>
                <span className="recent-time">{r.openedAt ? ago(r.openedAt) : ''}</span>
              </button>
            ))}
          </div>
        </section>
      </div>
    </div>
  );
}
