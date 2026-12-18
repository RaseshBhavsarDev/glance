// 1.0 empty states: small line illustrations shared by Changes, Search, History and the editor.
// Colours come from theme variables only, so they read in light and dark.
import type { ReactNode } from 'react';

const svg = (w: number, h: number, vb: string, children: ReactNode, extra?: Record<string, string>) => (
  <svg width={w} height={h} viewBox={vb} fill="none" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className="es-art" {...extra}>{children}</svg>
);

/** Working tree clean: a commit dot on a line, checked. */
export const ArtClean = () => svg(88, 40, '0 0 88 40', <>
  <path d="M2 20h22M64 20h22" stroke="var(--border-strong)" />
  <circle cx="12" cy="20" r="3.5" stroke="var(--fg-faint)" />
  <circle cx="76" cy="20" r="3.5" stroke="var(--border-strong)" strokeDasharray="2 2.5" />
  <circle cx="44" cy="20" r="15" stroke="var(--add)" />
  <path d="m37.5 20.5 4.5 4.5 8.5-9" stroke="var(--add)" />
</>);

/** No search results / no history: a magnifier over an empty line. */
export const ArtNoResults = () => svg(40, 40, '0 0 40 40', <>
  <circle cx="17" cy="17" r="11" stroke="var(--fg-faint)" />
  <path d="m25 25 9 9" stroke="var(--fg-faint)" />
  <path d="M12.5 17h9" stroke="var(--border-strong)" />
</>);

/** Plain folder: a folder with a "+" to initialize Git. */
export const ArtNoGit = () => svg(56, 44, '0 0 56 44', <>
  <path d="M4 9a3 3 0 0 1 3-3h11l4 5h19a3 3 0 0 1 3 3v19a3 3 0 0 1-3 3H7a3 3 0 0 1-3-3Z" stroke="var(--fg-faint)" />
  <circle cx="44" cy="33" r="9" fill="var(--sidebar-bg)" stroke="var(--accent)" />
  <path d="M44 29.5v7M40.5 33h7" stroke="var(--accent)" />
</>);

/** No history: three commit dots on a line. */
export const ArtNoHistory = () => svg(56, 40, '0 0 56 40', <>
  <path d="M28 4v32" stroke="var(--border-strong)" />
  <circle cx="28" cy="10" r="3.5" fill="var(--sidebar-bg)" stroke="var(--fg-faint)" />
  <circle cx="28" cy="20" r="3.5" fill="var(--sidebar-bg)" stroke="var(--border-strong)" strokeDasharray="2 2.5" />
  <circle cx="28" cy="30" r="3.5" fill="var(--sidebar-bg)" stroke="var(--border-strong)" strokeDasharray="2 2.5" />
</>);

/** No file open: a small window with a diff, checked. */
export const ArtNoFile = () => svg(70, 65, '0 0 56 52', <>
  <rect x="2" y="2" width="46" height="40" rx="7" stroke="var(--border-strong)" fill="var(--card-bg)" />
  <path d="M2 12h46" stroke="var(--border-strong)" />
  <circle cx="8" cy="7" r="1" fill="var(--fg-faint)" stroke="none" />
  <circle cx="12" cy="7" r="1" fill="var(--fg-faint)" stroke="none" />
  <circle cx="16" cy="7" r="1" fill="var(--fg-faint)" stroke="none" />
  <path d="M9 20h3M16 20h18" stroke="var(--del)" />
  <path d="M9 27h3M10.5 25.5v3M16 27h22M9 34h3M10.5 32.5v3M16 34h14" stroke="var(--add)" />
  <circle cx="45" cy="41" r="9" fill="var(--accent)" stroke="var(--editor-bg)" strokeWidth="2" />
  <path d="m41 41 2.8 2.8L49 38.5" stroke="var(--accent-fg)" strokeWidth="1.75" />
</>);
