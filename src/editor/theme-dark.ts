// Glance "Review Desk" dark (M12): near-black ground, calm token colours, blue accent.
import { makeTheme } from './theme-factory';

export const darkTheme = makeTheme({
  dark: true,
  bg: '#0f1013', fg: '#c8cad2', gutterFg: '#464953', gutterActiveFg: '#c8cad2',
  selection: 'rgba(76,141,255,0.30)', selectionInactive: 'rgba(76,141,255,0.16)', lineHighlight: '#1a1c22', cursor: '#c8cad2',
  matchBg: 'rgba(231,194,125,0.28)', matchSelectedBg: 'rgba(231,194,125,0.55)', foldBg: 'rgba(76,141,255,0.14)',
  panelBg: '#17181d', panelBorder: '#2a2d35', inputBg: '#17191e', inputBorder: '#2a2d35', accent: '#4c8dff',
  insLine: 'rgba(95,211,154,0.10)', insText: 'rgba(95,211,154,0.24)',
  delLine: 'rgba(255,122,133,0.10)', delText: 'rgba(255,122,133,0.26)',
  gutterIns: '#5fd39a', gutterDel: '#ff7a85',
  tok: {
    keyword: '#56c2d6', control: '#56c2d6', string: '#9fd8a8', number: '#f5a97f', comment: '#5d606b',
    func: '#7fb0ff', type: '#f0c78a', variable: '#c8cad2', constant: '#f5a97f', property: '#b5bccc',
    regexp: '#ff9e8a', tag: '#56c2d6', attr: '#f0c78a', operator: '#9a9da8', punctuation: '#8b8e99',
    heading: '#7fb0ff', link: '#7fb0ff', invalid: '#ff7a85', escape: '#f0c78a', meta: '#8b8e99',
  },
});
