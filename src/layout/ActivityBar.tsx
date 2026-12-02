import { useStore, type SidebarView } from '../store';
import { IconFiles, IconScm, IconSearch } from '../icons';
import { api } from '../ipc';
import { toggleTerminal, useTerm } from '../terminal/termState';
import type { ReactNode } from 'react';

const ITEMS: { id: SidebarView; title: string; icon: ReactNode }[] = [
  { id: 'explorer', title: 'Files (⌘⇧E)', icon: <IconFiles /> },
  { id: 'search', title: 'Search (⌘⇧F)', icon: <IconSearch /> },
  { id: 'scm', title: 'Changes (⌃⇧G)', icon: <IconScm /> },
];

const IconTerminal = () => (
  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
    <path d="M5 8l4 4-4 4M12 17h7" />
  </svg>
);
const IconExternal = () => (
  <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
    <rect x="3" y="4.5" width="18" height="15" rx="3" /><path d="M7 10l3 2.5L7 15M12.5 15.5h4" />
  </svg>
);

export function ActivityBar() {
  const view = useStore((s) => s.sidebarView);
  const visible = useStore((s) => s.sidebarVisible);
  const count = useStore((s) => (s.status ? s.status.staged.length + s.status.unstaged.length : 0));
  const click = useStore((s) => s.activityClick);
  const termOpen = useTerm((s) => s.open);
  return (
    <nav className="activity-bar">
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
    </nav>
  );
}
