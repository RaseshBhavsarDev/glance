import { EditorView } from '@codemirror/view';
import { HighlightStyle, syntaxHighlighting } from '@codemirror/language';
import { tags as t } from '@lezer/highlight';
import type { Extension } from '@codemirror/state';

export interface Palette {
  dark: boolean;
  bg: string; fg: string; gutterFg: string; gutterActiveFg: string;
  selection: string; selectionInactive: string; lineHighlight: string; cursor: string;
  matchBg: string; matchSelectedBg: string; foldBg: string; panelBg: string; panelBorder: string;
  inputBg: string; inputBorder: string; accent: string;
  insLine: string; insText: string; delLine: string; delText: string; gutterIns: string; gutterDel: string;
  tok: {
    keyword: string; control: string; string: string; number: string; comment: string; func: string;
    type: string; variable: string; constant: string; property: string; regexp: string; tag: string;
    attr: string; operator: string; punctuation: string; heading: string; link: string; invalid: string;
    escape: string; meta: string;
  };
}

/** The syntax HighlightStyle per theme, reused by the Markdown preview's code blocks. */
export const highlightStyles: { dark?: HighlightStyle; light?: HighlightStyle } = {};

export function makeTheme(p: Palette): Extension {
  const theme = EditorView.theme({
    '&': { color: p.fg, backgroundColor: p.bg, height: '100%' },
    '.cm-scroller': {
      fontFamily: 'var(--code-font)', fontSize: 'var(--code-size)', lineHeight: 'var(--code-line)',
    },
    '.cm-content': { caretColor: p.cursor, padding: '0' },
    '.cm-cursor, .cm-dropCursor': { borderLeftColor: p.cursor, borderLeftWidth: '2px' },
    '&.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground, .cm-selectionBackground, ::selection':
      { backgroundColor: p.selectionInactive },
    '&.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground': { backgroundColor: p.selection },
    '.cm-activeLine': { backgroundColor: 'transparent', boxShadow: `inset 0 0 0 2px ${p.lineHighlight}` },
    '.cm-gutters': { backgroundColor: p.bg, color: p.gutterFg, border: 'none' },
    '.cm-lineNumbers .cm-gutterElement': { padding: '0 12px 0 16px', minWidth: '40px' },
    '.cm-activeLineGutter': { backgroundColor: 'transparent', color: p.gutterActiveFg },
    '.cm-foldGutter .cm-gutterElement': { padding: '0 4px', cursor: 'pointer', color: p.gutterFg },
    '.cm-foldPlaceholder': { backgroundColor: p.foldBg, border: 'none', color: p.fg, padding: '0 4px' },
    '.cm-searchMatch': { backgroundColor: p.matchBg },
    '.cm-searchMatch.cm-searchMatch-selected': { backgroundColor: p.matchSelectedBg },
    '.cm-selectionMatch': { backgroundColor: p.selectionInactive },
    '.cm-panels': { backgroundColor: p.panelBg, color: p.fg },
    '.cm-panels.cm-panels-top': { borderBottom: `1px solid ${p.panelBorder}` },
    '.cm-panels.cm-panels-bottom': { borderTop: `1px solid ${p.panelBorder}` },
    '.cm-panel.cm-search': { padding: '6px 28px 6px 8px', fontFamily: 'var(--ui-font)', fontSize: '12px' },
    '.cm-panel input, .cm-textfield': {
      backgroundColor: p.inputBg, color: p.fg, border: `1px solid ${p.inputBorder}`, borderRadius: '6px',
      padding: '3px 6px', fontSize: '12px', outline: 'none',
    },
    '.cm-textfield:focus': { borderColor: p.accent },
    '.cm-button': {
      backgroundImage: 'none', backgroundColor: 'transparent', color: p.fg, border: `1px solid ${p.inputBorder}`,
      borderRadius: '6px', fontSize: '12px', padding: '2px 8px',
    },
    '.cm-panel label': { fontSize: '12px' },
    '.cm-tooltip': { backgroundColor: p.panelBg, border: `1px solid ${p.panelBorder}`, color: p.fg, borderRadius: '8px' },
    // Diff (VS Code diffEditor colours)
    '&.cm-merge-b .cm-changedLine, .cm-inlineChangedLine': { backgroundColor: p.insLine },
    '&.cm-merge-a .cm-changedLine, .cm-deletedChunk': { backgroundColor: p.delLine },
    '&.cm-merge-b .cm-changedText': { background: p.insText },
    '&.cm-merge-a .cm-changedText, .cm-deletedChunk .cm-deletedText': { background: p.delText },
    '&.cm-merge-b .cm-changedLineGutter': { background: p.gutterIns },
    '&.cm-merge-a .cm-changedLineGutter, .cm-deletedLineGutter': { background: p.gutterDel },
    '.cm-changeGutter': { width: '3px', paddingLeft: '0' },
    '.cm-deletedChunk': { paddingLeft: '6px' },
    '.cm-deletedChunk .cm-chunkButtons': { display: 'none' },
    '.cm-collapsedLines': { background: p.foldBg, color: p.gutterFg },
  }, { dark: p.dark });

  const k = p.tok;
  const highlight = HighlightStyle.define([
    { tag: [t.keyword, t.modifier, t.definitionKeyword, t.moduleKeyword, t.self, t.null, t.bool, t.atom], color: k.keyword },
    { tag: [t.controlKeyword, t.operatorKeyword], color: k.control },
    { tag: [t.string, t.special(t.string), t.character, t.docString], color: k.string },
    { tag: [t.number, t.integer, t.float, t.unit], color: k.number },
    { tag: [t.comment, t.lineComment, t.blockComment, t.docComment], color: k.comment, fontStyle: 'italic' },
    { tag: [t.function(t.variableName), t.function(t.propertyName), t.macroName], color: k.func },
    { tag: [t.typeName, t.className, t.namespace, t.definition(t.typeName), t.standard(t.typeName)], color: k.type },
    { tag: [t.variableName, t.definition(t.variableName), t.labelName], color: k.variable },
    { tag: [t.constant(t.variableName), t.standard(t.variableName), t.color], color: k.constant },
    { tag: [t.propertyName, t.definition(t.propertyName)], color: k.property },
    { tag: t.regexp, color: k.regexp },
    { tag: t.escape, color: k.escape },
    { tag: [t.tagName, t.angleBracket], color: k.tag },
    { tag: t.attributeName, color: k.attr },
    { tag: t.attributeValue, color: k.string },
    { tag: [t.operator, t.derefOperator, t.compareOperator, t.arithmeticOperator, t.logicOperator, t.bitwiseOperator], color: k.operator },
    { tag: [t.punctuation, t.separator, t.bracket, t.paren, t.brace, t.squareBracket], color: k.punctuation },
    { tag: [t.heading, t.heading1, t.heading2, t.heading3], color: k.heading, fontWeight: 'bold' },
    { tag: t.strong, fontWeight: 'bold' },
    { tag: t.emphasis, fontStyle: 'italic' },
    { tag: t.strikethrough, textDecoration: 'line-through' },
    { tag: [t.link, t.url], color: k.link, textDecoration: 'underline' },
    { tag: [t.meta, t.processingInstruction, t.annotation], color: k.meta },
    { tag: t.invalid, color: k.invalid },
    { tag: t.inserted, color: k.string },
    { tag: t.deleted, color: k.invalid },
  ]);

  highlightStyles[p.dark ? 'dark' : 'light'] = highlight;
  return [theme, syntaxHighlighting(highlight)];
}
