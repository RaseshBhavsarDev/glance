// 1.0: Settings commands for the command palette (same shape as gitActions' gitCommands).
import { api } from '../ipc';

export const settingsCommands: { id: string; label: string; run: () => void }[] = [
  { id: 'glance.openSettings', label: 'Glance: Settings… (⌘,)', run: () => void api.openSettings().catch(() => {}) },
  { id: 'glance.openSettingsJson', label: 'Glance: Open settings.json', run: () => void api.settingsOpenFile().catch(() => {}) },
];
