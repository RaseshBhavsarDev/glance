// 1.0 History: tiny shared state (eagerly loaded). The view itself (views/History.tsx) is lazy.
import { create } from 'zustand';
import { useStore } from '../store';

interface HistoryUi {
  /** File history filter (repo-relative path), or null for the whole repo. */
  path: string | null;
  setPath(p: string | null): void;
}

export const useHistoryUi = create<HistoryUi>((set) => ({ path: null, setPath: (path) => set({ path }) }));

/** Show the History view, filtered to `path` (null = all commits). */
export function showHistory(path: string | null = null) {
  useHistoryUi.getState().setPath(path);
  useStore.getState().showView('history');
}

/** Commands for the command palette (if/when one lists them; same shape as gitActions' gitCommands). */
export const historyCommands: { id: string; label: string; run: () => void }[] = [
  { id: 'git.showHistory', label: 'Git: Show History', run: () => showHistory(null) },
  {
    id: 'git.showFileHistory', label: 'Git: Show File History', run: () => {
      const s = useStore.getState();
      const t = s.tabs.find((x) => x.id === s.activeId);
      if (t && t.kind !== 'stash') showHistory(t.path);
      else s.toast('Open a file to see its history.', 'info');
    },
  },
];
