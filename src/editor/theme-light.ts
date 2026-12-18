// Glance 1.0 "Quiet precision" light: SPEC syntax tokens (k/f/s/t/c/n/p).
import { makeTheme } from './theme-factory';

export const lightTheme = makeTheme({
  dark: false,
  bg: '#ffffff', fg: '#3a3b42', gutterFg: '#a9abb3', gutterActiveFg: '#3a3b42',
  selection: 'rgba(37,99,235,0.20)', selectionInactive: 'rgba(37,99,235,0.10)', lineHighlight: 'rgba(0,0,0,0.04)', cursor: '#111216',
  matchBg: 'rgba(183,121,31,0.20)', matchSelectedBg: 'rgba(183,121,31,0.40)', foldBg: 'rgba(37,99,235,0.08)',
  panelBg: '#ffffff', panelBorder: 'rgba(0,0,0,0.12)', inputBg: '#ffffff', inputBorder: 'rgba(0,0,0,0.12)', accent: '#2563eb',
  insLine: 'rgba(26,127,75,0.08)', insText: 'rgba(26,127,75,0.20)',
  delLine: 'rgba(198,40,55,0.07)', delText: 'rgba(198,40,55,0.18)',
  gutterIns: '#1a7f4b', gutterDel: '#c62837',
  tok: {
    keyword: '#0b7285', control: '#0b7285', string: '#2e7d32', number: '#c2410c', comment: '#80838d',
    func: '#1d4ed8', type: '#b45309', variable: '#3a3b42', constant: '#c2410c', property: '#4b5563',
    regexp: '#c2410c', tag: '#0b7285', attr: '#b45309', operator: '#5f626c', punctuation: '#5f626c',
    heading: '#1d4ed8', link: '#1d4ed8', invalid: '#c62837', escape: '#b45309', meta: '#5f626c',
  },
});
