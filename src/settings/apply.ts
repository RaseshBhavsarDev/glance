// 1.0 Settings: applies settings.json live in every window (theme, code font size),
// and, in main windows, mirrors autoSave / lineHistory into the app store.
import { getCurrentWindow } from '@tauri-apps/api/window';
import { initSettings, setSettings, useSettings, type Settings } from '../settings';

const inTauri = typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;

function applyLook(s: Settings, prev: Settings | null) {
  const root = document.documentElement;
  if (!prev || prev.fontSize !== s.fontSize) {
    const n = Math.min(24, Math.max(9, Number(s.fontSize) || 12.5));
    root.style.setProperty('--code-size', `${n}px`);
    root.style.setProperty('--code-line', `${Math.round(n * 1.6)}px`);
  }
  if (!prev || prev.theme !== s.theme) {
    // The window's NSAppearance drives prefers-color-scheme, so CSS, CodeMirror and the
    // terminal (all matchMedia based) follow without further work.
    if (inTauri) {
      const t = s.theme === 'light' || s.theme === 'dark' ? s.theme : null;
      getCurrentWindow().setTheme(t).catch(() => {});
    }
  }
}

let looked = false;
/** Every window (main and Settings): load settings and keep the look applied. */
export function startSettingsLook() {
  initSettings();
  if (looked) return;
  looked = true;
  applyLook(useSettings.getState().s, null);
  useSettings.subscribe((st, old) => applyLook(st.s, old.s));
}

/** Older builds kept these in localStorage; move them into settings.json once. */
const LEGACY: [string, keyof Settings, (raw: string) => unknown][] = [
  ['glance.autoSave', 'autoSave', (v) => v === '1'],
  ['glance.inlineBlame', 'lineHistory', (v) => v !== '0'],
  ['glance.update.autoCheck', 'autoCheckUpdates', (v) => { try { return JSON.parse(v) !== false; } catch { return true; } }],
];
function migrateLegacy() {
  const patch: Record<string, unknown> = {};
  for (const [key, name, conv] of LEGACY) {
    let raw: string | null = null;
    try { raw = localStorage.getItem(key); localStorage.removeItem(key); } catch { /* ignore */ }
    if (raw != null) patch[name] = conv(raw);
  }
  if (Object.keys(patch).length) void setSettings(patch as Partial<Settings>).catch(() => {});
}

let migrated = false;
/** Run the one-time migration as soon as settings.json has loaded. */
export function migrateWhenLoaded() {
  if (migrated) return;
  const go = () => { if (!migrated) { migrated = true; migrateLegacy(); } };
  if (useSettings.getState().loaded) { go(); return; }
  const un = useSettings.subscribe((st) => { if (st.loaded) { un(); go(); } });
}
