import { api, ignore, type ReadResult } from '../ipc';

export function formatSize(n: number) {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}

export function describe(r: ReadResult): string {
  switch (r.kind) {
    case 'binary': return `The file is not displayed because it is binary (${formatSize(r.size)}).`;
    case 'tooLarge': return `The file is not displayed because it is too large (${formatSize(r.size)}).`;
    case 'missing': return 'The file does not exist.';
    default: return '';
  }
}

export function EditorMessage({ text, path }: { text: string; path: string }) {
  return (
    <div className="editor-message">
      <div>{text}</div>
      <button className="btn" onClick={() => api.openInEditor(path, null).catch(ignore)}>Open in Editor</button>
    </div>
  );
}
