// Small inline-SVG icons in the spirit of VS Code codicons (16px grid, currentColor).
import type { ReactNode } from 'react';

function Svg({ size = 16, children, sw = 1.2 }: { size?: number; children: ReactNode; sw?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth={sw}
      strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {children}
    </svg>
  );
}

export const IconFiles = ({ size = 24 }: { size?: number }) => (
  <Svg size={size} sw={1}>
    <path d="M5.5 3.5V2.5h5l3 3v7.5h-2" />
    <path d="M10.5 2.5v3h3" />
    <path d="M2.5 4.5h5l3 3v6h-8z" />
    <path d="M7.5 4.5v3h3" />
  </Svg>
);
export const IconSearch = ({ size = 24 }: { size?: number }) => (
  <Svg size={size} sw={1}>
    <circle cx="9.5" cy="6.5" r="4" />
    <path d="M6.6 9.4 2.5 13.5" />
  </Svg>
);
export const IconScm = ({ size = 24 }: { size?: number }) => (
  <Svg size={size} sw={1}>
    <circle cx="4.5" cy="3" r="1.5" />
    <circle cx="4.5" cy="13" r="1.5" />
    <circle cx="11.5" cy="5" r="1.5" />
    <path d="M4.5 4.5v7" />
    <path d="M11.5 6.5c0 3-7 2-7 5" />
  </Svg>
);
export const IconBranch = () => (
  <Svg size={14}>
    <circle cx="4.5" cy="3" r="1.5" />
    <circle cx="4.5" cy="13" r="1.5" />
    <circle cx="11.5" cy="5" r="1.5" />
    <path d="M4.5 4.5v7" />
    <path d="M11.5 6.5c0 3-7 2-7 5" />
  </Svg>
);
export const IconSync = ({ spin }: { spin?: boolean }) => (
  <span className={spin ? 'spin' : undefined} style={{ display: 'inline-flex' }}>
    <Svg size={14}>
      <path d="M13 8a5 5 0 0 1-8.9 3.1" />
      <path d="M3 8a5 5 0 0 1 8.9-3.1" />
      <path d="M12.2 2v3h-3" />
      <path d="M3.8 14v-3h3" />
    </Svg>
  </span>
);
export const IconCloudUp = () => (
  <Svg size={14}>
    <path d="M4.5 12.5h-.5a3 3 0 0 1-.3-6 4 4 0 0 1 7.7-1 3.5 3.5 0 0 1 .6 7h-.5" />
    <path d="M8 13.5v-6M5.8 9.5 8 7.3l2.2 2.2" />
  </Svg>
);
export const IconCheck = () => <Svg><path d="M3 8.5 6.5 12 13 4.5" /></Svg>;
export const IconPlus = () => <Svg><path d="M8 3v10M3 8h10" /></Svg>;
export const IconMinus = () => <Svg><path d="M3 8h10" /></Svg>;
export const IconDiscard = () => (
  <Svg>
    <path d="M3.5 6.5h6a3.5 3.5 0 0 1 0 7h-3" />
    <path d="M6 3.5 3 6.5l3 3" />
  </Svg>
);
export const IconGoToFile = () => (
  <Svg>
    <path d="M9.5 1.5h-6v13h9v-10z" />
    <path d="M9.5 1.5v3h3" />
    <path d="M5.5 10h5M8.5 8l2 2-2 2" />
  </Svg>
);
export const IconLinkExternal = () => (
  <Svg>
    <path d="M9 2.5h4.5V7" />
    <path d="M13.5 2.5 7.5 8.5" />
    <path d="M11.5 9.5v4h-9v-9h4" />
  </Svg>
);
export const IconChevronRight = () => <Svg><path d="M6 3.5 10.5 8 6 12.5" /></Svg>;
export const IconChevronDown = () => <Svg><path d="M3.5 6 8 10.5 12.5 6" /></Svg>;
export const IconClose = () => <Svg><path d="M4 4l8 8M12 4l-8 8" /></Svg>;
export const IconArrowUp = () => <Svg><path d="M8 13V3M3.5 7.5 8 3l4.5 4.5" /></Svg>;
export const IconArrowDown = () => <Svg><path d="M8 3v10M3.5 8.5 8 13l4.5-4.5" /></Svg>;
export const IconArrowLeft = () => <Svg><path d="M13 8H3M7.5 3.5 3 8l4.5 4.5" /></Svg>;
export const IconArrowRight = () => <Svg><path d="M3 8h10M8.5 3.5 13 8l-4.5 4.5" /></Svg>;
export const IconSplit = () => (
  <Svg>
    <rect x="2" y="2.5" width="12" height="11" rx="0.5" />
    <path d="M8 2.5v11" />
  </Svg>
);
export const IconInline = () => (
  <Svg>
    <rect x="2" y="2.5" width="12" height="11" rx="0.5" />
    <path d="M4.5 6h7M4.5 8h5M4.5 10h7" />
  </Svg>
);
export const IconRefresh = () => (
  <Svg>
    <path d="M13 3v3.5H9.5" />
    <path d="M12.8 6.5A5 5 0 1 0 13 9" />
  </Svg>
);
export const IconCollapseAll = () => (
  <Svg>
    <rect x="4.5" y="4.5" width="9" height="9" />
    <path d="M2.5 11.5v-9h9M6.5 9h5" />
  </Svg>
);
export const IconFile = () => (
  <Svg size={16} sw={1}>
    <path d="M9.5 1.5h-6v13h9v-10z" />
    <path d="M9.5 1.5v3h3" />
  </Svg>
);

export { FileIcon } from './fileIcons';
export const IconPreview = () => (
  <Svg>
    <path d="M1.5 8s2.5-4.5 6.5-4.5S14.5 8 14.5 8 12 12.5 8 12.5 1.5 8 1.5 8z" />
    <circle cx="8" cy="8" r="2" />
  </Svg>
);
export const IconPreviewSide = () => (
  <Svg>
    <rect x="1.5" y="2.5" width="13" height="11" rx="0.5" />
    <path d="M8 2.5v11M3.5 5.5h3M3.5 7.5h3M3.5 9.5h2" />
    <circle cx="11.25" cy="8" r="1.25" />
  </Svg>
);
export const IconSource = () => (
  <Svg>
    <path d="M5.5 4.5 2 8l3.5 3.5M10.5 4.5 14 8l-3.5 3.5" />
  </Svg>
);

// M10
export const IconLock = () => (
  <Svg><rect x="3.5" y="7" width="9" height="6.5" rx="1" /><path d="M5.5 7V5a2.5 2.5 0 0 1 5 0v2" /></Svg>
);
export const IconUnlock = () => (
  <Svg><rect x="3.5" y="7" width="9" height="6.5" rx="1" /><path d="M5.5 7V5a2.5 2.5 0 0 1 4.9-.7" /></Svg>
);
export const IconNewFile = () => (
  <Svg><path d="M9 1.5H4a1 1 0 0 0-1 1v11a1 1 0 0 0 1 1h4M9 1.5 12.5 5v3M9 1.5V5h3.5M12 10.5v4M10 12.5h4" /></Svg>
);
export const IconNewFolder = () => (
  <Svg><path d="M8 13.5H2.5a1 1 0 0 1-1-1v-9a1 1 0 0 1 1-1h3.5l1.5 1.5h6a1 1 0 0 1 1 1V8M12 10v4.5M9.75 12.25h4.5" /></Svg>
);
