// Bottom panel (Cursor-like). Renders nothing until the terminal is first opened; once opened,
// hiding it only sets display:none so shells and xterm instances stay alive.
import { Suspense, lazy, useRef } from 'react';
import {
  closeTerminal, hidePanel, newTerminal, saveHeight, sessionTitle, setActiveTerminal, toggleMaximize, useTerm,
} from './termState';
import { IconClose, IconPlus } from '../icons';

const TerminalView = lazy(() => import('./TerminalView'));

const IconTrash = () => (
  <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M2.5 4h11M6 4V2.5h4V4M4 4l.7 9.5h6.6L12 4M6.8 6.5v4.5M9.2 6.5v4.5" />
  </svg>
);
const IconMax = ({ max }: { max: boolean }) => (
  <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    {max ? <path d="M4 6.5 8 10.5 12 6.5" /> : <path d="M4 9.5 8 5.5 12 9.5" />}
  </svg>
);

export function TerminalPanel() {
  const everOpened = useTerm((s) => s.everOpened);
  const open = useTerm((s) => s.open);
  const maximized = useTerm((s) => s.maximized);
  const height = useTerm((s) => s.height);
  const sessions = useTerm((s) => s.sessions);
  const activeKey = useTerm((s) => s.activeKey);
  const ref = useRef<HTMLDivElement>(null);

  if (!everOpened) return null;

  const startDrag = (e: React.MouseEvent) => {
    if (e.button !== 0) return;
    e.preventDefault();
    const col = ref.current?.parentElement;
    if (!col) return;
    const rect = col.getBoundingClientRect();
    if (maximized) useTerm.setState({ maximized: false });
    let h = height;
    const move = (ev: MouseEvent) => {
      h = Math.max(80, Math.min(rect.bottom - ev.clientY, rect.height - 120));
      useTerm.setState({ height: h });
    };
    const up = () => {
      window.removeEventListener('mousemove', move);
      window.removeEventListener('mouseup', up);
      document.body.classList.remove('resizing-v');
      saveHeight(h);
    };
    document.body.classList.add('resizing-v');
    window.addEventListener('mousemove', move);
    window.addEventListener('mouseup', up);
  };

  return (
    <section
      ref={ref}
      className={`terminal-panel${maximized ? ' max' : ''}`}
      style={{ display: open ? undefined : 'none', height: maximized ? undefined : height }}
    >
      <div className="terminal-sash" onMouseDown={startDrag} />
      <div className="terminal-header" onDoubleClick={(e) => { if (e.target === e.currentTarget) toggleMaximize(); }}>
        <div className="terminal-tabs" onDoubleClick={(e) => { if (e.target === e.currentTarget) toggleMaximize(); }}>
          {sessions.map((s) => (
            <div
              key={s.key}
              className={`terminal-tab${s.key === activeKey ? ' active' : ''}${s.exited ? ' exited' : ''}`}
              onMouseDown={(e) => { if (e.button === 0) setActiveTerminal(s.key); }}
              onAuxClick={(e) => { if (e.button === 1) void closeTerminal(s.key); }}
            >
              <span>{sessionTitle(s)}</span>
              <button
                className="terminal-tab-close"
                title="Kill Terminal"
                onMouseDown={(e) => e.stopPropagation()}
                onClick={() => void closeTerminal(s.key)}
              ><IconClose /></button>
            </div>
          ))}
        </div>
        <div className="terminal-actions">
          <button className="icon-btn" title="New Terminal (⌃⇧`)" onClick={newTerminal}><IconPlus /></button>
          <button className="icon-btn" title="Kill Terminal" onClick={() => void closeTerminal()}><IconTrash /></button>
          <button className="icon-btn" title={maximized ? 'Restore Panel Size' : 'Maximize Panel Size'} onClick={toggleMaximize}><IconMax max={maximized} /></button>
          <button className="icon-btn" title="Hide Panel (⌃`)" onClick={hidePanel}><IconClose /></button>
        </div>
      </div>
      <div className="terminal-body">
        <Suspense fallback={null}>
          {sessions.map((s) => (
            <TerminalView key={s.key} sessionKey={s.key} active={s.key === activeKey} />
          ))}
        </Suspense>
      </div>
    </section>
  );
}
