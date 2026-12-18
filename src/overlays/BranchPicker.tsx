import { useEffect, useMemo, useState } from 'react';
import { useStore } from '../store';
import { api, type Branch } from '../ipc';
import { IconBranch, IconPlus } from '../icons';
import { createBranch, deleteBranch, renameBranch, useGit } from '../gitActions';
import { Palette } from './Palette';

type Mode = { kind: 'switch' } | { kind: 'create' } | { kind: 'rename'; from: string };
type Row = { kind: 'branch'; b: Branch } | { kind: 'new' } | { kind: 'create'; name: string };

export function BranchPicker() {
  const { setOverlay, switchBranch } = useStore.getState();
  const head = useStore((s) => s.status?.branch ?? s.status?.head ?? 'HEAD');
  const [branches, setBranches] = useState<Branch[] | null>(null);
  const [q, setQ] = useState('');
  // 'new-branch' (menu / palette) opens straight into the name prompt.
  const [mode, setMode] = useState<Mode>(() => ({ kind: useGit.getState().branchMode }));
  useEffect(() => () => useGit.setState({ branchMode: 'switch' }), []);

  useEffect(() => {
    api.branches().then(setBranches, () => setOverlay(null));
  }, [setOverlay]);

  const rows = useMemo<Row[]>(() => {
    const query = q.trim().toLowerCase();
    const list = (branches ?? []).filter((b) => !query || b.name.toLowerCase().includes(query));
    const local = list.filter((b) => !b.remote);
    const remote = list.filter((b) => b.remote);
    const out: Row[] = [...local, ...remote].map((b) => ({ kind: 'branch', b }));
    if (!query) return branches ? [{ kind: 'new' }, ...out] : out;
    if (!(branches ?? []).some((b) => !b.remote && b.name === q.trim())) out.push({ kind: 'create', name: q.trim() });
    return out;
  }, [branches, q]);

  const startRename = (from: string) => { setMode({ kind: 'rename', from }); setQ(from); };

  if (mode.kind !== 'switch') {
    const rename = mode.kind === 'rename';
    const submit = () => {
      if (!q.trim()) { useStore.getState().toast('Please provide a branch name.', 'info'); return; }
      void (rename ? renameBranch(mode.from, q) : createBranch(q));
    };
    return (
      <Palette
        placeholder={rename ? `New name for ${mode.from}` : 'New branch name'}
        query={q}
        onQuery={setQ}
        items={[]}
        onPick={() => {}}
        onEnter={submit}
        onClose={() => setOverlay(null)}
        empty={rename
          ? `Press Enter to rename “${mode.from}”, or Escape to cancel.`
          : `Press Enter to create the branch from ${head} and switch to it.`}
      />
    );
  }

  let firstRemote = -1;
  rows.forEach((r, i) => { if (firstRemote < 0 && r.kind === 'branch' && r.b.remote) firstRemote = i; });
  const firstLocal = rows.findIndex((r) => r.kind === 'branch' && !r.b.remote);

  return (
    <Palette
      placeholder="Switch branch, or type a name to create one…"
      query={q}
      onQuery={setQ}
      empty={branches ? 'No matching branches' : 'Loading…'}
      onClose={() => setOverlay(null)}
      onPick={(i) => {
        const r = rows[i];
        if (r.kind === 'new') { setMode({ kind: 'create' }); setQ(''); return; }
        if (r.kind === 'create') { void createBranch(r.name); return; }
        if (r.b.current) { setOverlay(null); return; }
        void switchBranch(r.b.name);
      }}
      items={rows.map((r, i) => {
        if (r.kind !== 'branch') {
          return {
            key: r.kind === 'new' ? '+new' : '+create',
            render: (
              <>
                <span className="pi-icon"><IconPlus /></span>
                <span className="pi-label">{r.kind === 'new' ? 'Create branch…' : `Create branch ‘${r.name}’`}</span>
                <span className="pi-desc">from {head}</span>
              </>
            ),
          };
        }
        const b = r.b;
        const stop = (e: React.MouseEvent, fn: () => void) => { e.preventDefault(); e.stopPropagation(); fn(); };
        return {
          key: (b.remote ? 'r:' : 'l:') + b.name,
          render: (
            <>
              <span className={`pi-icon${b.current ? ' pi-current' : ''}`}><IconBranch /></span>
              <span className={`pi-label${b.current ? ' pi-current' : ''}`}>{b.name}</span>
              <span className="pi-desc">{b.current ? 'current' : b.remote ? 'remote branch' : ''}</span>
              {!b.remote && (
                <span className="pi-row-actions">
                  <button className="pi-act" title={`Rename ${b.name}…`} onClick={(e) => stop(e, () => startRename(b.name))}>Rename…</button>
                  {!b.current && (
                    <button className="pi-act danger" title={`Delete ${b.name}`} onClick={(e) => stop(e, () => void deleteBranch(b.name))}>Delete</button>
                  )}
                </span>
              )}
              {i === firstRemote && <span className="pi-sep">remote branches</span>}
              {i === firstLocal && <span className="pi-sep">branches</span>}
            </>
          ),
        };
      })}
    />
  );
}
