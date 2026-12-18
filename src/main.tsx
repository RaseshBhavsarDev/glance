import { lazy, Suspense } from 'react';
import { createRoot } from 'react-dom/client';
import { getCurrentWebviewWindow } from '@tauri-apps/api/webviewWindow';
import { App } from './App';
import './styles.css';

// 1.0: the Settings window (label "settings") loads the same page; its UI is a separate chunk.
const SettingsWindow = lazy(() => import('./settings/SettingsWindow'));
const isSettings = '__TAURI_INTERNALS__' in window
  ? getCurrentWebviewWindow().label === 'settings'
  : new URLSearchParams(location.search).has('settings'); // browser preview: ?settings

createRoot(document.getElementById('root')!).render(
  isSettings ? <Suspense fallback={null}><SettingsWindow /></Suspense> : <App />,
);
