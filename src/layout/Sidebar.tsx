import { Suspense, lazy, useCallback } from 'react';
import { useStore } from '../store';
import { Explorer } from '../views/Explorer';
import { SearchView } from '../views/Search';
import { SourceControl } from '../views/SourceControl';

// 1.0 History: lazy, so nothing loads until the view is opened.
const HistoryView = lazy(() => import('../views/History').then((m) => ({ default: m.HistoryView })));

export function Sidebar() {
  const view = useStore((s) => s.sidebarView);
  const width = useStore((s) => s.sidebarWidth);

  const onDown = useCallback((e: React.MouseEvent) => {
    e.preventDefault();
    const startX = e.clientX;
    const startW = useStore.getState().sidebarWidth;
    const move = (ev: MouseEvent) => useStore.getState().setSidebarWidth(startW + ev.clientX - startX);
    const up = () => {
      window.removeEventListener('mousemove', move);
      window.removeEventListener('mouseup', up);
      document.body.classList.remove('resizing');
    };
    document.body.classList.add('resizing');
    window.addEventListener('mousemove', move);
    window.addEventListener('mouseup', up);
  }, []);

  return (
    <aside className="sidebar" style={{ width }}>
      {view === 'explorer' && <Explorer />}
      {view === 'search' && <SearchView />}
      {view === 'scm' && <SourceControl />}
      {view === 'history' && <Suspense fallback={null}><HistoryView /></Suspense>}
      <div className="sash" onMouseDown={onDown} onDoubleClick={() => useStore.getState().setSidebarWidth(264)} />
    </aside>
  );
}
