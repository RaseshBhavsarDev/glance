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
            <svg width="64" height="64" viewBox="100 100 824 824" aria-hidden="true" className="welcome-logo">
              <defs><linearGradient id="glance-logo-bg" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#1D2028" /><stop offset="1" stopColor="#0E0F13" /></linearGradient></defs>
              <rect x="100" y="100" width="824" height="824" rx="185" fill="url(#glance-logo-bg)" />
              <rect x="210" y="230" width="604" height="520" rx="56" fill="#191D26" stroke="#2E3546" strokeWidth="8" />
              <path d="M210 330 H814" stroke="#2E3546" strokeWidth="8" />
              <circle cx="268" cy="282" r="16" fill="#E5534B" /><circle cx="318" cy="282" r="16" fill="#E0A43A" /><circle cx="368" cy="282" r="16" fill="#3FB950" />
              <rect x="250" y="368" width="524" height="74" fill="#E5534B" fillOpacity=".16" />
              <path d="M272 405 H308" stroke="#E5534B" strokeWidth="12" strokeLinecap="round" />
              <rect x="330" y="389" width="250" height="32" rx="16" fill="#E5534B" />
              <rect x="250" y="456" width="524" height="74" fill="#3FB950" fillOpacity=".16" />
              <path d="M272 493 H308 M290 475 V511" stroke="#3FB950" strokeWidth="12" strokeLinecap="round" />
              <rect x="330" y="477" width="330" height="32" rx="16" fill="#3FB950" />
              <rect x="250" y="544" width="524" height="74" fill="#3FB950" fillOpacity=".16" />
              <path d="M272 581 H308 M290 563 V599" stroke="#3FB950" strokeWidth="12" strokeLinecap="round" />
              <rect x="330" y="565" width="220" height="32" rx="16" fill="#3FB950" />
              <rect x="330" y="653" width="180" height="32" rx="16" fill="#3A3F4B" />
              <circle cx="720" cy="720" r="128" fill="#4C8DFF" stroke="#15171D" strokeWidth="26" />
              <path d="M662.4 722.56 L707.2 766.08 L781.44 681.6" fill="none" stroke="#fff" strokeWidth="38.4" strokeLinecap="round" strokeLinejoin="round" />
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
