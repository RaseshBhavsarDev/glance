import { useStore, type SidebarView } from '../store';
import { IconFiles, IconScm, IconSearch } from '../icons';
import { api } from '../ipc';
import { toggleTerminal, useTerm } from '../terminal/termState';
import type { ReactNode } from 'react';

// 1.0 History (clock).
const IconHistory = () => (
  <svg width="18" height="18" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <circle cx="8" cy="8" r="5.5" /><path d="M8 5v3l2 1.5" />
  </svg>
);

const ITEMS: { id: SidebarView; title: string; icon: ReactNode }[] = [
  { id: 'explorer', title: 'Files (⌘⇧E)', icon: <IconFiles /> },
  { id: 'search', title: 'Search (⌘⇧F)', icon: <IconSearch /> },
  { id: 'scm', title: 'Changes (⌃⇧G)', icon: <IconScm /> },
  { id: 'history', title: 'History (⌘⇧H)', icon: <IconHistory /> },
];

const IconTerminal = () => (
  <svg width="18" height="18" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <rect x="1.75" y="2.75" width="12.5" height="10.5" rx="2" /><path d="M4.5 6.25 6.75 8 4.5 9.75M8.5 10h3" />
  </svg>
);
const IconExternal = () => (
  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <rect x="3" y="4.5" width="18" height="15" rx="3" /><path d="M7 10l3 2.5L7 15M12.5 15.5h4" />
  </svg>
);

const IconSettings = () => (
  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <circle cx="12" cy="12" r="3" />
    <path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z" />
  </svg>
);

export function ActivityBar() {
  const view = useStore((s) => s.sidebarView);
  const visible = useStore((s) => s.sidebarVisible);
  const count = useStore((s) => (s.status ? s.status.staged.length + s.status.unstaged.length : 0));
  const click = useStore((s) => s.activityClick);
  const termOpen = useTerm((s) => s.open);
  return (
    <nav className="activity-bar" aria-label="Views">
      {ITEMS.map((it) => (
        <button
          key={it.id}
          className={`activity-item${visible && view === it.id ? ' active' : ''}`}
          title={it.title}
          aria-label={it.title}
          onClick={() => click(it.id)}
        >
          {it.icon}
          {it.id === 'scm' && count > 0 && <span className="badge">{count > 999 ? '999+' : count}</span>}
        </button>
      ))}
      <div className="activity-spacer" />
      <button className={`activity-item${termOpen ? ' active' : ''}`} title="Toggle Terminal (⌃`)" aria-label="Toggle Terminal" onClick={toggleTerminal}>
        <IconTerminal />
      </button>
      <button className="activity-item" title="Open in External Terminal (⌘⇧C)" aria-label="Open in External Terminal" onClick={() => void api.openInTerminal().catch(() => {})}>
        <IconExternal />
      </button>
      <button className="activity-item" title="Settings (⌘,)" aria-label="Settings" onClick={() => void api.openSettings().catch(() => {})}>
        <IconSettings />
      </button>
    </nav>
  );
}
