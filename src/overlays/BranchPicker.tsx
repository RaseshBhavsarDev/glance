import { useEffect, useMemo, useState } from 'react';
import { useStore } from '../store';
import { api, type Branch } from '../ipc';
import { IconBranch } from '../icons';
import { Palette } from './Palette';

export function BranchPicker() {
  const { setOverlay, switchBranch } = useStore.getState();
  const [branches, setBranches] = useState<Branch[] | null>(null);
  const [q, setQ] = useState('');

  useEffect(() => {
    api.branches().then(setBranches, () => setOverlay(null));
  }, [setOverlay]);

  const items = useMemo(() => {
    const query = q.trim().toLowerCase();
    const list = (branches ?? []).filter((b) => !query || b.name.toLowerCase().includes(query));
    const local = list.filter((b) => !b.remote);
    const remote = list.filter((b) => b.remote);
    return [...local, ...remote];
  }, [branches, q]);

  return (
    <Palette
      placeholder="Switch branch…"
      query={q}
      onQuery={setQ}
      empty={branches ? 'No matching branches' : 'Loading…'}
      onClose={() => setOverlay(null)}
      onPick={(i) => {
        const b = items[i];
        if (b.current) { setOverlay(null); return; }
        void switchBranch(b.name);
      }}
      items={items.map((b, i) => ({
        key: (b.remote ? 'r:' : 'l:') + b.name,
        render: (
          <>
            <span className="pi-icon"><IconBranch /></span>
            <span className="pi-label">{b.name}</span>
            <span className="pi-desc">{b.current ? 'current' : b.remote ? 'remote branch' : ''}</span>
            {b.remote && (i === 0 || !items[i - 1].remote) && <span className="pi-sep">remote branches</span>}
            {!b.remote && i === 0 && <span className="pi-sep">branches</span>}
          </>
        ),
      }))}
    />
  );
}
