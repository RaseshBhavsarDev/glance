// M8 glue (main bundle, tiny): preview mode switching, toolbar buttons, and the layout wrapper.
// The renderer itself lives in the lazy MarkdownView chunk.
import { Suspense, lazy, type ReactNode } from 'react';
import { useStore, isMarkdownPath, type MdMode, type Tab } from '../store';
import { IconPreview, IconPreviewSide, IconSource } from '../icons';

const MarkdownView = lazy(() => import('./MarkdownView'));

export function mdModeOf(tab: Tab): MdMode {
  return isMarkdownPath(tab.path) ? tab.mdMode ?? 'source' : 'source';
}

/** ⌘⇧V → toggle 'preview'; ⌘K V → toggle 'split'. No-op unless the active tab is Markdown. */
export function toggleMdMode(kind: 'preview' | 'split') {
  const s = useStore.getState();
  const t = s.tabs.find((x) => x.id === s.activeId);
  if (!t || !isMarkdownPath(t.path)) return;
  s.setMdMode(t.id, mdModeOf(t) === kind ? 'source' : kind);
}

export function MdActions({ tab }: { tab: Tab }) {
  if (!isMarkdownPath(tab.path)) return null;
  const mode = mdModeOf(tab);
  return (
    <>
      <button
        className={`icon-btn${mode === 'preview' ? ' on' : ''}`}
        title={mode === 'preview' ? 'Show Source (⇧⌘V)' : tab.kind === 'diff' ? 'Preview Modified Version (⇧⌘V)' : 'Open Preview (⇧⌘V)'}
        onClick={() => toggleMdMode('preview')}
      >
        {mode === 'preview' ? <IconSource /> : <IconPreview />}
      </button>
      <button
        className={`icon-btn${mode === 'split' ? ' on' : ''}`}
        title={mode === 'split' ? 'Close Preview (⌘K V)' : 'Open Preview to the Side (⌘K V)'}
        onClick={() => toggleMdMode('split')}
      >
        <IconPreviewSide />
      </button>
    </>
  );
}

/** Wrap the tab's normal view (CodeView / DiffView) according to its Markdown mode. */
export function withMarkdown(tab: Tab, base: ReactNode): ReactNode {
  const mode = mdModeOf(tab);
  if (mode === 'source') return base;
  const preview = (
    <Suspense fallback={<div className="editor-loading" />}>
      <MarkdownView key={`md:${tab.id}`} tab={tab} syncScroll={mode === 'split' && tab.kind === 'file'} />
    </Suspense>
  );
  if (mode === 'preview') return preview;
  return (
    <div className="md-split">
      <div className="md-split-pane">{base}</div>
      <div className="md-split-pane">{preview}</div>
    </div>
  );
}
