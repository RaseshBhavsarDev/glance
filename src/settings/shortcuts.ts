// 1.0 Settings › Shortcuts: read-only list of the main shortcuts (native menu + editor keys).
// Keep in step with src-tauri/src/menu.rs and keybindings.ts. Keys are space-separated caps.
export const SHORTCUTS: { group: string; items: [string, string][] }[] = [
  { group: 'Files', items: [
    ['Open Folder…', '⌘ O'],
    ['Go to File', '⌘ P'],
    ['New File', '⌘ N'],
    ['Save', '⌘ S'],
    ['Save All', '⌥ ⌘ S'],
    ['Close Tab', '⌘ W'],
    ['Previous / Next Tab', '⇧ ⌘ [ ]'],
    ['New Window', '⇧ ⌘ N'],
    ['Settings', '⌘ ,'],
  ] },
  { group: 'Editor', items: [
    ['Find', '⌘ F'],
    ['Go to Line', '⌃ G'],
    ['Add Next Occurrence', '⌘ D'],
    ['Toggle Comment', '⌘ /'],
    ['Move Line Up / Down', '⌥ ↑ ↓'],
    ['Go to Definition', 'F12'],
    ['Go Back', '⌃ -'],
    ['Go Forward', '⌃ ⇧ -'],
    ['Markdown Preview', '⇧ ⌘ V'],
    ['Markdown Preview to the Side', '⌘ K V'],
  ] },
  { group: 'Git', items: [
    ['Commit', '⌘ ↵'],
    ['Commit & Push', '⇧ ⌘ ↵'],
    ['Next Change', 'F7'],
    ['Previous Change', '⇧ F7'],
    ['Show History', '⇧ ⌘ H'],
  ] },
  { group: 'View', items: [
    ['Files', '⇧ ⌘ E'],
    ['Search', '⇧ ⌘ F'],
    ['Changes', '⌃ ⇧ G'],
    ['Toggle Sidebar', '⌘ B'],
    ['Terminal', '⌃ `'],
    ['New Terminal', '⌃ ⇧ `'],
    ['Open in External Terminal', '⇧ ⌘ C'],
  ] },
];
