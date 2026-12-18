import { useEffect, useState } from 'react';
import { useStore } from './store';
import { api, onMenu, onOpenPath, onRepoChanged, onWatchPaused } from './ipc';
import { startSettingsBridge } from './settings/bridge';
import { installKeybindings } from './keybindings';
import { installEditing } from './editing';
import { installFetchOnFocus } from './gitActions';
import { ActivityBar } from './layout/ActivityBar';
import { Sidebar } from './layout/Sidebar';
import { EditorArea } from './layout/EditorArea';
import { TitleBar } from './layout/TitleBar';
import { TerminalPanel } from './terminal/TerminalPanel';
import { useTerm } from './terminal/termState';
import { QuickOpen } from './overlays/QuickOpen';
import { BranchPicker } from './overlays/BranchPicker';
import { ConfirmDialog } from './overlays/ConfirmDialog';
import { Toasts } from './overlays/Toast';
import { Welcome } from './Welcome';
import { UpdateBanner, UpdateSheet, useUpdater } from './updates';
import { About } from './overlays/About';
import { StashUi } from './overlays/StashUi';
import { DefinitionPicker } from './overlays/DefinitionPicker';
import { resetNav } from './nav';

export function App() {
  const repo = useStore((s) => s.repo);
  const sidebarVisible = useStore((s) => s.sidebarVisible);
  const overlay = useStore((s) => s.overlay);
  const termMax = useTerm((s) => s.open && s.maximized);

  const anyDirty = useStore((s) => s.tabs.some((t) => t.dirty));
  const updater = useUpdater();
  const { checkNow } = updater;
  const [showAbout, setShowAbout] = useState(() => new URLSearchParams(location.search).has('about'));

  useEffect(() => installKeybindings(), []);
  useEffect(() => resetNav(), [repo?.root]);
  useEffect(() => installEditing(), []);
  useEffect(() => installFetchOnFocus(), []);
  useEffect(() => startSettingsBridge(), []);

  // 1.0: a folder handed to this window by Finder / the `glance` command opens like a picked one.
  useEffect(() => {
    if (!('__TAURI_INTERNALS__' in window)) return;
    let un: (() => void) | null = null;
    let disposed = false;
    const open = (p: string | null) => { if (p) void useStore.getState().openRepo(p); };
    api.takeOpenPath().then(open).catch(() => {});
    onOpenPath(open).then((u) => { if (disposed) u(); else un = u; }).catch(() => {});
    return () => { disposed = true; un?.(); };
  }, []);

  useEffect(() => {
    if (!('__TAURI_INTERNALS__' in window)) return;
    let un: (() => void) | null = null;
    let disposed = false;
    onRepoChanged((e) => {
      const s = useStore.getState();
      if (!s.repo) return;
      s.markChanged(e.paths);
      void s.refreshStatus();
      if (e.treeChanged) void s.refreshFiles();
      s.reloadTabs(e.paths, e.gitChanged);
    }).then((u) => { if (disposed) u(); else un = u; }).catch(() => {});
    return () => { disposed = true; un?.(); };
  }, []);

  useEffect(() => {
    if (!('__TAURI_INTERNALS__' in window)) return;
    let un: (() => void) | null = null;
    let disposed = false;
    onWatchPaused((reason) => useStore.setState({ watchPaused: reason || 'The file watcher stopped.' }))
      .then((u) => { if (disposed) u(); else un = u; }).catch(() => {});
    return () => { disposed = true; un?.(); };
  }, []);

  // Glance › About Glance and Check for Updates… (sent to the focused window only).
  useEffect(() => {
    if (!('__TAURI_INTERNALS__' in window)) return;
    let un: (() => void) | null = null;
    let disposed = false;
    onMenu((id) => {
      if (id === 'check-updates') void checkNow();
      if (id === 'about') setShowAbout(true);
    })
      .then((u) => { if (disposed) u(); else un = u; }).catch(() => {});
    return () => { disposed = true; un?.(); };
  }, [checkNow]);

  useEffect(() => {
    document.title = repo ? `${anyDirty ? '● ' : ''}${repo.name} — Glance` : 'Glance';
  }, [repo, anyDirty]);

  return (
    <div className={`workbench${repo && !sidebarVisible ? ' no-sidebar' : ''}${repo ? '' : ' no-repo'}`}>
      {repo && <TitleBar />}
      <UpdateBanner u={updater} />
      <div className="workbench-main">
        {repo ? (
          <>
            <ActivityBar />
            {sidebarVisible && <Sidebar />}
            <div className={`editor-column${termMax ? ' term-max' : ''}`}>
              <EditorArea />
              <TerminalPanel />
            </div>
          </>
        ) : (
          <Welcome />
        )}
      </div>
      {repo && overlay === 'quickOpen' && <QuickOpen />}
      {repo?.git && overlay === 'branch' && <BranchPicker />}
      {repo?.git && <StashUi />}
      {repo && <DefinitionPicker />}
      <UpdateSheet u={updater} />
      {showAbout && <About onClose={() => setShowAbout(false)} />}
      <ConfirmDialog />
      <Toasts />
    </div>
  );
}
