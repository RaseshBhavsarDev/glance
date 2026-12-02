// M10 Phase B: Explorer file operations (all through Rust; see CONTRACT.md M10).
import { api } from '../ipc';
import { basename, dirname, useStore, type ExplorerEdit } from '../store';

/** First index i in sorted `files` with files[i] >= key. */
export function lowerBound(files: string[], key: string): number {
  let lo = 0, hi = files.length;
  while (lo < hi) { const mid = (lo + hi) >>> 1; if (files[mid] < key) lo = mid + 1; else hi = mid; }
  return lo;
}

const join = (dir: string, name: string) => (dir ? `${dir}/${name}` : name);

export function isFile(files: string[], p: string): boolean {
  return files[lowerBound(files, p)] === p;
}

/** Whether something (file or folder) exists at `p`, as far as the Explorer knows. */
export function exists(files: string[], extraDirs: string[], p: string): boolean {
  if (isFile(files, p) || extraDirs.includes(p)) return true;
  const pre = `${p}/`;
  return files[lowerBound(files, pre)]?.startsWith(pre) ?? false;
}

/** Validation message for an inline name input (Cursor wording), or null when OK. */
export function validateName(name: string, edit: ExplorerEdit): string | null {
  const { files, extraDirs } = useStore.getState();
  if (!name.trim()) return 'A file or folder name must be provided.';
  if (name.includes('/') || name.includes('\\')) return `The name ${name} is not valid as a file or folder name. Please choose a different name.`;
  if (name === '.' || name === '..' || name.split('/').includes('..')) return `The name ${name} is not valid as a file or folder name. Please choose a different name.`;
  const dir = edit.kind === 'rename' ? dirname(edit.path) : edit.dir;
  const p = join(dir, name);
  if (edit.kind === 'rename' && p === edit.path) return null;
  if (exists(files, extraDirs, p)) return `A file or folder ${name} already exists at this location. Please choose a different name.`;
  return null;
}

function expandTo(dir: string) {
  if (!dir) return;
  const e = { ...useStore.getState().expanded };
  const parts = dir.split('/');
  for (let i = 1; i <= parts.length; i++) e[parts.slice(0, i).join('/')] = true;
  useStore.setState({ expanded: e });
}

/** Folder that new entries go into: the selected folder, the selected file's folder, or the root. */
export function targetDir(): string {
  const { explorerSel, files } = useStore.getState();
  if (!explorerSel) return '';
  return isFile(files, explorerSel) ? dirname(explorerSel) : explorerSel;
}

export function newEntry(kind: 'newFile' | 'newFolder', dir = targetDir()) {
  const s = useStore.getState();
  s.showView('explorer');
  expandTo(dir);
  s.setExplorerEdit({ kind, dir });
}

export function startRename(path: string) {
  const { files } = useStore.getState();
  useStore.getState().setExplorerEdit({ kind: 'rename', path, dir: !isFile(files, path) });
}

async function refresh() {
  const s = useStore.getState();
  await Promise.all([s.refreshFiles(), s.refreshStatus()]);
}

/** Apply an inline edit. Returns false if it failed (error already toasted). */
export async function commitEdit(edit: ExplorerEdit, name: string): Promise<boolean> {
  const s = useStore.getState();
  try {
    if (edit.kind === 'newFile') {
      const p = join(edit.dir, name);
      await api.createFile(p);
      await refresh();
      s.setExplorerSel(p);
      s.openFile(p, { preview: false });
    } else if (edit.kind === 'newFolder') {
      const p = join(edit.dir, name);
      await api.createDir(p);
      s.addExtraDir(p);
      await refresh();
      s.setExplorerSel(p);
    } else if (edit.kind === 'rename') {
      const to = join(dirname(edit.path), name);
      if (to === edit.path) return true;
      await api.renamePath(edit.path, to);
      const from = edit.path;
      const moved = (p: string) => (p === from || p.startsWith(`${from}/`) ? to + p.slice(from.length) : p);
      const st = useStore.getState();
      const expanded: Record<string, boolean> = {};
      for (const k of Object.keys(st.expanded)) expanded[moved(k)] = true;
      useStore.setState({ expanded, extraDirs: st.extraDirs.map(moved) });
      st.renameInTabs(from, to);
      await refresh();
      useStore.getState().setExplorerSel(to);
    }
    return true;
  } catch {
    return false;
  }
}

export async function duplicate(path: string) {
  try {
    const np = await api.duplicatePath(path);
    await refresh();
    const s = useStore.getState();
    s.setExplorerSel(np);
    if (isFile(s.files, np)) s.openFile(np, { preview: false });
  } catch { /* toasted */ }
}

export async function deleteEntry(path: string) {
  const s = useStore.getState();
  const dir = !isFile(s.files, path);
  const r = await s.ask({
    title: dir
      ? `Are you sure you want to delete '${basename(path)}' and its contents?`
      : `Are you sure you want to delete '${basename(path)}'?`,
    detail: `${dir ? 'The folder' : 'The file'} will be moved to the Trash.`,
    buttons: [
      { id: 'delete', label: 'Move to Trash', primary: true },
      { id: 'cancel', label: 'Cancel' },
    ],
  });
  if (r !== 'delete') return;
  try {
    await api.deletePaths([path]);
    const st = useStore.getState();
    st.closeTabsUnder(path);
    useStore.setState({ extraDirs: st.extraDirs.filter((d) => d !== path && !d.startsWith(`${path}/`)) });
    if (st.explorerSel === path) st.setExplorerSel(null);
    await refresh();
  } catch { /* toasted */ }
}

export function reveal(path: string) { void api.revealInFinder(path || '.').catch(() => {}); }

export function copyPath(path: string, relative: boolean) {
  const s = useStore.getState();
  const root = s.repo?.root ?? '';
  const text = relative ? (path || '.') : path ? `${root}/${path}` : root;
  navigator.clipboard.writeText(text).catch(() => s.toast('Could not copy to the clipboard', 'error'));
}
