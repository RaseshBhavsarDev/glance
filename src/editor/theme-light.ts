// Glance "Review Desk" light (M12): white ground, calm token colours, blue accent.
import { makeTheme } from './theme-factory';

export const lightTheme = makeTheme({
  dark: false,
  bg: '#ffffff', fg: '#3a3b42', gutterFg: '#a7a9b2', gutterActiveFg: '#3a3b42',
  selection: 'rgba(37,99,235,0.20)', selectionInactive: 'rgba(37,99,235,0.10)', lineHighlight: '#f1f1f4', cursor: '#16171b',
  matchBg: 'rgba(183,121,31,0.20)', matchSelectedBg: 'rgba(183,121,31,0.40)', foldBg: 'rgba(37,99,235,0.08)',
  panelBg: '#f7f7f9', panelBorder: '#e4e4ea', inputBg: '#ffffff', inputBorder: '#dcdce3', accent: '#2563eb',
  insLine: 'rgba(31,157,92,0.09)', insText: 'rgba(31,157,92,0.20)',
  delLine: 'rgba(214,54,74,0.08)', delText: 'rgba(214,54,74,0.18)',
  gutterIns: '#1f9d5c', gutterDel: '#d6364a',
  tok: {
    keyword: '#0e7490', control: '#0e7490', string: '#1f7a46', number: '#b4540a', comment: '#8a8d97',
    func: '#1d4ed8', type: '#9a5b00', variable: '#3a3b42', constant: '#b4540a', property: '#4b5563',
    regexp: '#c2410c', tag: '#0e7490', attr: '#9a5b00', operator: '#6b6e78', punctuation: '#6b6e78',
    heading: '#1d4ed8', link: '#1d4ed8', invalid: '#d6364a', escape: '#9a5b00', meta: '#6b6e78',
  },
});
