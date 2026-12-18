// 1.0 Settings: one JSON file (settings.json in the app config folder), shared by every window.
// The Settings window writes through `setSettings`; every window gets `settings-changed`.
// Add a key here (with its default) before using it anywhere.
import { create } from 'zustand';
import { listen } from '@tauri-apps/api/event';
import { api } from './ipc';

export const DEFAULTS = {
  // Git
  fetchOnFocus: true,
  // Editor / appearance (wired by the Settings window work)
  theme: 'system' as 'system' | 'light' | 'dark',
  fontSize: 12.5, // px; line height = 1.6 × size
  wordWrap: false,
  lineHistory: true,
  autoSave: false,
  // Updates
  autoCheckUpdates: true,
  // First run: the one-time setup sheet (src/Onboarding.tsx) sets this once dismissed
  onboarded: false,
  // Shortcuts: command id → accelerator override
  keybindings: {} as Record<string, string>,
};
export type Settings = typeof DEFAULTS;

interface S { s: Settings; loaded: boolean }
export const useSettings = create<S>(() => ({ s: { ...DEFAULTS }, loaded: false }));

const merge = (v: Record<string, unknown>): Settings => ({ ...DEFAULTS, ...(v as Partial<Settings>) });

/** Current value, for non-React code. */
export function setting<K extends keyof Settings>(k: K): Settings[K] {
  return useSettings.getState().s[k];
}

export async function setSettings(patch: Partial<Settings>) {
  const v = await api.settingsUpdate(patch as Record<string, unknown>);
  useSettings.setState({ s: merge(v), loaded: true });
}

let started = false;
/** Call once per window at start. */
export function initSettings() {
  if (started) return;
  started = true;
  api.settingsGet().then((v) => useSettings.setState({ s: merge(v), loaded: true })).catch(() => useSettings.setState({ loaded: true }));
  listen<Record<string, unknown>>('settings-changed', (e) => useSettings.setState({ s: merge(e.payload), loaded: true }));
}
