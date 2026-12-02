import { Compartment, EditorState, type Extension } from '@codemirror/state';
import {
  EditorView, keymap, lineNumbers, highlightActiveLine, highlightActiveLineGutter, drawSelection,
} from '@codemirror/view';
import { foldGutter, foldKeymap, codeFolding } from '@codemirror/language';
import { bracketMatching, indentOnInput } from '@codemirror/language';
import {
  search, searchKeymap, gotoLine, highlightSelectionMatches, openSearchPanel, selectNextOccurrence,
} from '@codemirror/search';
import {
  defaultKeymap, history, historyKeymap, indentWithTab, moveLineUp, moveLineDown, copyLineUp, copyLineDown,
  toggleComment, indentMore, indentLess, deleteLine,
} from '@codemirror/commands';
import { closeBrackets, closeBracketsKeymap } from '@codemirror/autocomplete';
import { rectangularSelection, crosshairCursor } from '@codemirror/view';
import { useEffect, useState } from 'react';
import { darkTheme } from './theme-dark';
import { lightTheme } from './theme-light';

const mq = typeof window !== 'undefined' ? window.matchMedia('(prefers-color-scheme: dark)') : null;
export function isDark() { return mq ? mq.matches : true; }
export function themeFor(dark: boolean): Extension { return dark ? darkTheme : lightTheme; }

export function useDarkMode(): boolean {
  const [dark, setDark] = useState(isDark());
  useEffect(() => {
    if (!mq) return;
    const fn = () => setDark(mq.matches);
    mq.addEventListener('change', fn);
    return () => mq.removeEventListener('change', fn);
  }, []);
  return dark;
}

/** Makes a view read-only (yet focusable and selectable, so ⌘F, ⌃G and ⌘C work). */
export function readOnlyFacets(): Extension {
  return [EditorState.readOnly.of(true), EditorView.editable.of(false)];
}

/** Read-only viewer. */
export function readOnlyViewer(opts: { fold?: boolean; activeLine?: boolean } = {}): Extension {
  return [readOnlyFacets(), viewer(opts)];
}

/**
 * Editing support (M10). Harmless when combined with `readOnlyFacets()` (commands check
 * `state.readOnly`), so read-only mode can be toggled through a compartment holding only the
 * facets, keeping the undo history.
 */
export function editingSupport(): Extension {
  return [
    history(),
    closeBrackets(),
    bracketMatching(),
    indentOnInput(),
    EditorState.allowMultipleSelections.of(true),
    // ⌥-click adds a cursor (like Cursor); ⇧⌥-drag makes a column (box) selection.
    EditorView.clickAddsSelectionRange.of((e) => e.altKey && !e.shiftKey),
    rectangularSelection({ eventFilter: (e) => e.altKey && e.shiftKey }),
    crosshairCursor({ key: 'Alt' }),
    keymap.of([
      { key: 'Mod-d', run: selectNextOccurrence, preventDefault: true },
      { key: 'Alt-ArrowUp', run: moveLineUp },
      { key: 'Alt-ArrowDown', run: moveLineDown },
      { key: 'Shift-Alt-ArrowUp', run: copyLineUp },
      { key: 'Shift-Alt-ArrowDown', run: copyLineDown },
      { key: 'Mod-/', run: toggleComment },
      { key: 'Mod-]', run: indentMore },
      { key: 'Mod-[', run: indentLess },
      { key: 'Shift-Mod-k', run: deleteLine },
      { key: 'Mod-Alt-f', run: openSearchPanel, preventDefault: true },
      ...closeBracketsKeymap,
      ...historyKeymap,
      indentWithTab,
    ]),
  ];
}

/** Shared view setup (gutters, search, selection drawing, keys); no editability facets. */
export function viewer(opts: { fold?: boolean; activeLine?: boolean } = {}): Extension {
  return [
    EditorView.contentAttributes.of({ tabindex: '0' }),
    lineNumbers(),
    opts.fold === false ? codeFolding() : foldGutter({
      markerDOM: (open) => {
        const s = document.createElement('span');
        s.className = open ? 'cm-fold-marker' : 'cm-fold-marker closed';
        s.textContent = open ? '⌄' : '›';
        return s;
      },
    }),
    opts.activeLine === false ? [] : [highlightActiveLine(), highlightActiveLineGutter()],
    drawSelection(),
    highlightSelectionMatches(),
    search({ top: true }),
    keymap.of([
      { key: 'Ctrl-g', run: gotoLine, preventDefault: true },
      ...searchKeymap,
      ...foldKeymap,
      ...defaultKeymap,
    ]),
  ];
}

export function makeCompartments() {
  return { lang: new Compartment(), theme: new Compartment(), edit: new Compartment() };
}
