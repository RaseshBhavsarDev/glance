// M12: full-width title bar — repo / branch / ahead-behind on the left, Go to file in the middle,
// Pull and Push on the right. Replaces the bottom status bar's branch + sync items.
import { useState } from 'react';
import { useStore } from '../store';
import { ContextMenu } from '../overlays/ContextMenu';
import { IconArrowDown, IconArrowLeft, IconArrowRight, IconArrowUp, IconBranch, IconSearch, IconSync } from '../icons';
import { goBack, goForward, useNav } from '../nav';
import { fetchNow, openNewBranch, useGit } from '../gitActions';

/** M20: Back / Forward through Go to Definition jumps. */
function NavArrows() {
  const canBack = useNav((s) => s.back.length > 0);
  const canFwd = useNav((s) => s.forward.length > 0);
  return (
    <span className="tb-nav">
      <button className="tb-navbtn" disabled={!canBack} onClick={goBack} title="Go Back (⌃-)" aria-label="Go Back"><IconArrowLeft /></button>
      <button className="tb-navbtn" disabled={!canFwd} onClick={goForward} title="Go Forward (⌃⇧-)" aria-label="Go Forward"><IconArrowRight /></button>
    </span>
  );
}

export function TitleBar() {
  const repo = useStore((s) => s.repo);
  const status = useStore((s) => s.status);
  const syncing = useStore((s) => s.syncing);
  const fetching = useGit((g) => g.fetching);
  const { setOverlay, pull, push } = useStore.getState();
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);

  if (!repo) return <header className="titlebar" data-tauri-drag-region />;

  if (!repo.git) {
    return (
      <header className="titlebar" data-tauri-drag-region>
        <div className="tb-left" data-tauri-drag-region>
          <NavArrows />
          <span className="tb-repo" title={repo.root}>{repo.name}</span>
          <span className="tb-chip" title="Files, search and editing work. Git features are off until you initialize a repository.">folder · no git</span>
        </div>
        <button className="tb-goto" onClick={() => setOverlay('quickOpen')} title="Go to File (⌘P)">
          <IconSearch /><span>Go to file or command</span><kbd>⌘P</kbd>
        </button>
        <div className="tb-right" data-tauri-drag-region>
          <button className="tb-btn" onClick={() => void useStore.getState().initGit()} title="Run git init in this folder">
            <IconBranch /> Initialize Git
          </button>
        </div>
      </header>
    );
  }

  const branch = status ? (status.branch ?? status.head ?? 'HEAD') : '…';
  const detached = !!status && !status.branch;
  const canSync = !!status && !!status.branch && status.hasCommits;
  const ahead = status?.ahead ?? 0;
  const behind = status?.behind ?? 0;
  const published = !!status?.upstream;

  return (
    <header className="titlebar" data-tauri-drag-region>
      <div className="tb-left" data-tauri-drag-region>
        <NavArrows />
        <span className="tb-repo" title={repo.root}>{repo.name}</span>
        <span className="tb-sep" data-tauri-drag-region>/</span>
        <button
          className="tb-branch"
          title="Switch branch… (right-click to copy)"
          onClick={() => setOverlay('branch')}
          onContextMenu={(e) => { e.preventDefault(); setMenu({ x: e.clientX, y: e.clientY + 4 }); }}
        >
          <IconBranch />
          <span>{branch}{detached ? ' (detached)' : ''}</span>
        </button>
        {published && (ahead > 0 || behind > 0) && (
          <span className="tb-chip num" title={`${ahead} ahead, ${behind} behind ${status?.upstream}`}>
            {behind > 0 && `↓${behind}`}{behind > 0 && ahead > 0 && ' '}{ahead > 0 && `↑${ahead}`}
          </span>
        )}
        {status && status.branch && !published && status.hasCommits && <span className="tb-chip">not published</span>}
        {status?.op && (
          <span className="tb-chip tb-op" title="An operation is in progress (see Changes)">
            {{ merge: 'MERGING', rebase: 'REBASING', cherryPick: 'CHERRY-PICKING', revert: 'REVERTING' }[status.op.kind]}
          </span>
        )}
      </div>
      <button className="tb-goto" onClick={() => setOverlay('quickOpen')} title="Go to File (⌘P)">
        <IconSearch /><span>Go to file or command</span><kbd>⌘P</kbd>
      </button>
      <div className="tb-right" data-tauri-drag-region>
        {syncing && <span className="tb-busy" aria-label="Syncing"><IconSync spin /></span>}
        <button className="tb-btn tb-fetch" disabled={fetching || !status?.hasCommits} onClick={() => void fetchNow()}
          title="Fetch from remotes and update ahead/behind" aria-label={fetching ? 'Fetching' : 'Fetch'}>
          <IconSync spin={fetching} /> Fetch
        </button>
        <button className="tb-btn" disabled={!canSync || !published || syncing} onClick={() => void pull()}
          title={published ? `Pull from ${status?.upstream} (fast-forward only)` : 'No upstream to pull from'}>
          <IconArrowDown /> Pull{behind > 0 && <span className="num"> {behind}</span>}
        </button>
        <button className={`tb-btn${ahead > 0 || (canSync && !published) ? ' tb-btn-accent' : ''}`} disabled={!canSync || syncing} onClick={() => void push()}
          title={published ? `Push to ${status?.upstream}` : 'Publish this branch to origin'}>
          <IconArrowUp /> {published ? 'Push' : 'Publish'}{published && ahead > 0 && <span className="num"> {ahead}</span>}
        </button>
      </div>
      {menu && (
        <ContextMenu
          x={menu.x}
          y={menu.y}
          onClose={() => setMenu(null)}
          items={[
            { label: 'Copy Branch Name', run: () => void copyBranch(branch) },
            { label: 'Switch Branch…', run: () => setOverlay('branch') },
            { label: 'Create Branch…', run: openNewBranch },
          ]}
        />
      )}
    </header>
  );
}

async function copyBranch(name: string) {
  try {
    await navigator.clipboard.writeText(name);
    useStore.getState().toast(`Copied "${name}"`, 'info');
  } catch {
    useStore.getState().toast('Could not copy branch name', 'error');
  }
}
