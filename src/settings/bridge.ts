// 1.0 Settings, main windows only: mirrors settings.json into the app store (Auto Save,
// Line History), so a change in the Settings window or another window applies here live.
import { useStore } from '../store';
import { useSettings, type Settings } from '../settings';
import { applyAutoSave } from '../editing';
import { migrateWhenLoaded, startSettingsLook } from './apply';

function sync(s: Settings, prev: Settings | null) {
  const st = useStore.getState();
  if (!prev || prev.autoSave !== s.autoSave) {
    if (st.autoSave !== s.autoSave) {
      useStore.setState({ autoSave: s.autoSave });
      applyAutoSave(s.autoSave);
    }
  }
  if (!prev || prev.lineHistory !== s.lineHistory) {
    if (st.inlineBlame !== s.lineHistory) {
      useStore.setState({ inlineBlame: s.lineHistory, ...(s.lineHistory ? {} : { blameText: null }) });
    }
  }
}

let started = false;
export function startSettingsBridge() {
  startSettingsLook();
  migrateWhenLoaded();
  if (started) return;
  started = true;
  // Only mirror once settings.json is loaded, so defaults never overwrite the store.
  if (useSettings.getState().loaded) sync(useSettings.getState().s, null);
  useSettings.subscribe((st, old) => {
    if (!st.loaded) return;
    sync(st.s, old.loaded ? old.s : null);
  });
}
