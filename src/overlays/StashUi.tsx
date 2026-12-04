import { useEffect, useMemo, useState } from 'react';
import { api, type StashEntry } from '../ipc';
import { Palette } from './Palette';
import { ContextMenu } from './ContextMenu';
import { doStash, runPicked, stashAge, stashBranch, stashLabel, useStashUi, type StashAction } from '../views/stash';

const PICK_TITLE: Record<StashAction, string> = {
  apply: 'Pick a stash to apply', pop: 'Pick a stash to pop', view: 'Pick a stash to view', drop: 'Pick a stash to drop',
};

/** Stash menus, message box and picker (M15). */
export function StashUi() {
  const prompt = useStashUi((s) => s.prompt);
  const menu = useStashUi((s) => s.menu);
  const set = useStashUi((s) => s.set);
  return (
    <>
      {menu && <ContextMenu x={menu.x} y={menu.y} items={menu.items} onClose={() => set({ menu: null })} />}
      {prompt?.kind === 'message' && <MessageBox key={prompt.title} />}
      {prompt?.kind === 'pick' && <StashPicker action={prompt.action} />}
    </>
  );
}

function MessageBox() {
  const p = useStashUi((s) => s.prompt);
  const set = useStashUi((s) => s.set);
  const [msg, setMsg] = useState('');
  if (p?.kind !== 'message') return null;
  const close = () => set({ prompt: null });
  return (
    <Palette
      placeholder="Message (optional)"
      query={msg}
      onQuery={setMsg}
      items={[]}
      onPick={() => {}}
      onClose={close}
      onEnter={() => { close(); void doStash(p.mode, p.paths, msg); }}
      footer={<span className="stash-hint"><b>{p.title}</b> · Press Enter to confirm or Escape to cancel</span>}
    />
  );
}

function StashPicker({ action }: { action: StashAction }) {
  const set = useStashUi((s) => s.set);
  const [list, setList] = useState<StashEntry[] | null>(null);
  const [q, setQ] = useState('');
  const close = () => set({ prompt: null });
  useEffect(() => { api.stashList().then(setList, () => setList([])); }, []);
  const items = useMemo(() => {
    const query = q.trim().toLowerCase();
    return (list ?? []).filter((e) => !query || e.message.toLowerCase().includes(query) || `stash@{${e.index}}`.includes(query));
  }, [list, q]);
  const now = Date.now();
  return (
    <Palette
      placeholder={PICK_TITLE[action]}
      query={q}
      onQuery={setQ}
      empty={list ? (list.length ? 'No matching stashes' : 'There are no stashes in the repository.') : 'Loading…'}
      onClose={close}
      onPick={(i) => { close(); runPicked(action, items[i]); }}
      items={items.map((e) => ({
        key: e.sha,
        render: (
          <>
            <span className="pi-stash-ref">stash@{`{${e.index}}`}</span>
            <span className="pi-label">{stashLabel(e)}</span>
            <span className="pi-desc">{[stashBranch(e) && `on ${stashBranch(e)}`, stashAge(e.time, now)].filter(Boolean).join(' · ')}</span>
          </>
        ),
      }))}
    />
  );
}
