// M15 Git stash, the VS Code way: ⋯ › Stash menu, an optional message box, a stash picker,
// View Stash tab. Plus right-click "Stash File…" on a change (Glance addition).
import { create } from 'zustand';
import { api, errText, type Change, type StashEntry, type StashMode } from '../ipc';
import { useStore, basename } from '../store';
import type { MenuItem } from '../overlays/ContextMenu';

export type StashAction = 'apply' | 'pop' | 'view' | 'drop';

export type StashPrompt =
  | { kind: 'message'; mode: StashMode; paths: string[]; title: string }
  | { kind: 'pick'; action: StashAction };

interface StashUi {
  prompt: StashPrompt | null;
  menu: { x: number; y: number; items: MenuItem[] } | null;
  set(p: Partial<Pick<StashUi, 'prompt' | 'menu'>>): void;
}

/** Overlay state for stash (kept out of the main store; rendered by overlays/StashUi). */
export const useStashUi = create<StashUi>((set) => ({ prompt: null, menu: null, set: (p) => set(p) }));

/** Relative age like VS Code's picker ("5 minutes ago"). `time` is unix seconds. */
export function stashAge(time: number, now = Date.now()): string {
  const s = Math.max(0, Math.round(now / 1000 - time));
  const units: [number, string][] = [[31536000, 'year'], [2592000, 'month'], [604800, 'week'], [86400, 'day'], [3600, 'hour'], [60, 'minute']];
  for (const [n, u] of units) if (s >= n) { const v = Math.floor(s / n); return `${v} ${u}${v === 1 ? '' : 's'} ago`; }
  return 'just now';
}

const PREFIX = /^(?:WIP on|On) ([^:]*): /;
/** Message without git's "On main: " / "WIP on main: " prefix. */
export const stashLabel = (e: StashEntry) => e.message.replace(PREFIX, '') || e.message;
/** Branch the stash was made on (from git's "On main: …" prefix); null if detached/unknown. */
export const stashBranch = (e: StashEntry): string | null => {
  const b = PREFIX.exec(e.message)?.[1];
  return b && b !== '(no branch)' ? b : null;
};

async function list(): Promise<StashEntry[]> {
  try { return await api.stashList(); } catch (e) { useStore.getState().toast(errText(e)); return []; }
}

async function after() {
  const s = useStore.getState();
  await s.refreshStatus();
  void s.refreshFiles();
}

/** Close View Stash tabs whose stash no longer exists. */
async function closeGone() {
  const s = useStore.getState();
  const tabs = s.tabs.filter((t) => t.kind === 'stash');
  if (!tabs.length) return;
  const live = new Set((await list()).map((e) => e.sha));
  for (const t of tabs) if (t.stash && !live.has(t.stash.sha)) useStore.getState().closeTab(t.id);
}

// ---- Stash ----

/** Open the message box; Enter stashes. `paths` empty = everything in the mode's scope. */
export function promptStash(mode: StashMode, paths: string[] = [], title?: string) {
  const t = title ?? (mode === 'includeUntracked' ? 'Stash (Include Untracked)' : mode === 'staged' ? 'Stash Staged' : 'Stash');
  useStashUi.getState().set({ prompt: { kind: 'message', mode, paths, title: t } });
}

export async function doStash(mode: StashMode, paths: string[], message: string) {
  const s = useStore.getState();
  const before = new Set([...(s.status?.staged ?? []), ...(s.status?.unstaged ?? [])].map((c) => c.path));
  try {
    await api.stashPush(mode, paths, message);
  } catch { await after(); return; } // toasted (git's message, or "no changes to stash")
  await after();
  const st = useStore.getState().status;
  const left = new Set([...(st?.staged ?? []), ...(st?.unstaged ?? [])].map((c) => c.path));
  const n = [...before].filter((p) => !left.has(p)).length;
  useStore.getState().toast(n ? `Stashed ${n} file${n === 1 ? '' : 's'}.` : 'Changes stashed.', 'success');
}

/** Right-click › Stash File… (also folders and renames: the original path goes too). */
export function stashChanges(changes: Change[]) {
  const paths = [...new Set(changes.flatMap((c) => (c.origPath ? [c.path, c.origPath] : [c.path])))];
  const title = changes.length === 1 ? `Stash ${basename(changes[0].path)}` : `Stash ${changes.length} files`;
  promptStash('includeUntracked', paths, title);
}

// ---- Apply / Pop / Drop / View ----

/** Re-read the list so a stash made elsewhere meanwhile can't shift us onto the wrong entry. */
async function fresh(sha: string): Promise<StashEntry | null> {
  const e = (await list()).find((x) => x.sha === sha) ?? null;
  if (!e) useStore.getState().toast('That stash no longer exists.', 'info');
  return e;
}

export async function applyStash(entry: StashEntry, pop: boolean) {
  const e = await fresh(entry.sha);
  if (!e) { await closeGone(); return; }
  let ok = true;
  try { await api.stashApply(e.index, e.sha, pop); } catch { ok = false; } // git's message is toasted
  await after();
  await closeGone();
  if (ok) useStore.getState().toast(pop ? 'Stash popped.' : 'Stash applied.', 'success');
}

export async function dropStash(entry: StashEntry) {
  const r = await useStore.getState().ask({
    title: `Drop stash “${stashLabel(entry)}”?`,
    detail: 'The stashed changes will be deleted. This can’t be undone from Glance.',
    buttons: [{ id: 'cancel', label: 'Cancel' }, { id: 'ok', label: 'Drop Stash', primary: true, danger: true }],
  });
  if (r !== 'ok') return;
  const e = await fresh(entry.sha);
  if (!e) { await closeGone(); return; }
  try { await api.stashDrop(e.index, e.sha); } catch { return; }
  await closeGone();
  useStore.getState().toast('Stash dropped.', 'success');
}

/** Apply / Pop Latest Stash. */
export async function latest(pop: boolean) {
  const l = await list();
  if (!l.length) { useStore.getState().toast('There are no stashes in the repository.', 'info'); return; }
  await applyStash(l[0], pop);
}

export function pickStash(action: StashAction) {
  useStashUi.getState().set({ prompt: { kind: 'pick', action } });
}

export function runPicked(action: StashAction, e: StashEntry) {
  if (action === 'view') useStore.getState().openStash(e);
  else if (action === 'drop') void dropStash(e);
  else void applyStash(e, action === 'pop');
}

// ---- Menus ----

/** Items of the ⋯ › Stash submenu. `count` = number of stashes (from a quick list). */
export function stashSubmenu(count: number): MenuItem[] {
  const st = useStore.getState().status;
  const ok = !!st?.hasCommits;
  const any = ok && !!st && st.staged.length + st.unstaged.length > 0;
  const tracked = ok && !!st && [...st.staged, ...st.unstaged].some((c) => c.code !== 'U');
  const staged = ok && !!st && st.staged.length > 0;
  const has = ok && count > 0;
  return [
    { label: 'Stash', run: () => promptStash('tracked'), disabled: !tracked },
    { label: 'Stash (Include Untracked)', run: () => promptStash('includeUntracked'), disabled: !any },
    { label: 'Stash Staged', run: () => promptStash('staged'), disabled: !staged },
    'sep',
    { label: 'Apply Latest Stash', run: () => void latest(false), disabled: !has },
    { label: 'Apply Stash…', run: () => pickStash('apply'), disabled: !has },
    { label: 'Pop Latest Stash', run: () => void latest(true), disabled: !has },
    { label: 'Pop Stash…', run: () => pickStash('pop'), disabled: !has },
    'sep',
    { label: 'View Stash…', run: () => pickStash('view'), disabled: !has },
    { label: 'Drop Stash…', run: () => pickStash('drop'), disabled: !has },
  ];
}

/** The Changes view's ⋯ (More Actions) menu, like VS Code's. */
export async function openMoreActions(x: number, y: number) {
  let count = 0;
  try { count = (await api.stashList()).length; } catch { /* menu still opens */ }
  const s = useStore.getState();
  const items: MenuItem[] = [
    { label: 'Pull', run: () => void s.pull() },
    { label: 'Push', run: () => void s.push() },
    'sep',
    { label: 'Stash', submenu: stashSubmenu(count) },
  ];
  useStashUi.getState().set({ menu: { x, y, items } });
}

/** Right-click menu of a change (card, row) or a folder of changes. */
export function openChangeMenu(x: number, y: number, changes: Change[], staged: boolean, actions: {
  open?: () => void; openFile?: () => void; stage: () => void; discard?: () => void; folder?: boolean;
}) {
  const hasCommits = !!useStore.getState().status?.hasCommits;
  const items: MenuItem[] = [
    ...(actions.open ? [{ label: 'Open Changes', run: actions.open }] : []),
    ...(actions.openFile ? [{ label: 'Open File', run: actions.openFile }] : []),
    ...(actions.open || actions.openFile ? ['sep' as const] : []),
    { label: staged ? 'Unstage Changes' : 'Stage Changes', run: actions.stage },
    ...(actions.discard ? [{ label: 'Discard Changes', run: actions.discard }] : []),
    'sep',
    { label: actions.folder ? 'Stash Folder…' : 'Stash File…', run: () => stashChanges(changes), disabled: !hasCommits },
  ];
  useStashUi.getState().set({ menu: { x, y, items } });
}
