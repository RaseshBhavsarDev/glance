// Glance 1.0 "Quiet precision" dark: SPEC syntax tokens (k/f/s/t/c/n/p).
import { makeTheme } from './theme-factory';

export const darkTheme = makeTheme({
  dark: true,
  bg: '#0f1013', fg: '#c8cad2', gutterFg: '#4a4d57', gutterActiveFg: '#c8cad2',
  selection: 'rgba(76,141,255,0.30)', selectionInactive: 'rgba(76,141,255,0.16)', lineHighlight: 'rgba(255,255,255,0.045)', cursor: '#c8cad2',
  matchBg: 'rgba(231,194,125,0.28)', matchSelectedBg: 'rgba(231,194,125,0.55)', foldBg: 'rgba(76,141,255,0.14)',
  panelBg: '#1a1b21', panelBorder: 'rgba(255,255,255,0.11)', inputBg: '#17181d', inputBorder: 'rgba(255,255,255,0.11)', accent: '#4c8dff',
  insLine: 'rgba(95,211,154,0.12)', insText: 'rgba(95,211,154,0.28)',
  delLine: 'rgba(255,122,133,0.11)', delText: 'rgba(255,122,133,0.26)',
  gutterIns: '#5fd39a', gutterDel: '#ff7a85',
  tok: {
    keyword: '#56c2d6', control: '#56c2d6', string: '#9ad39a', number: '#f29e74', comment: '#6e717c',
    func: '#82b1ff', type: '#e8b572', variable: '#c8cad2', constant: '#f29e74', property: '#b5bccc',
    regexp: '#ff9e8a', tag: '#56c2d6', attr: '#e8b572', operator: '#9497a2', punctuation: '#9497a2',
    heading: '#82b1ff', link: '#82b1ff', invalid: '#ff7a85', escape: '#e8b572', meta: '#9497a2',
  },
});
