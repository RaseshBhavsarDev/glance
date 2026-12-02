// File-type icons: small original glyphs (text badges or simple shapes) coloured by type.
// Lookup order: exact filename → filename pattern → compound extension → extension → default.

type Shape =
  | 'braces' | 'md' | 'image' | 'archive' | 'lock' | 'git' | 'gear' | 'db' | 'term' | 'key'
  | 'doc' | 'info' | 'box' | 'whale' | 'font' | 'video' | 'audio' | 'pdf' | 'test' | 'law' | 'binary' | 'globe';
interface Def { t?: string; s?: Shape; c: string }

const C = {
  blue: '#519aba', yellow: '#cbcb41', orange: '#e37933', red: '#cc3e44', pink: '#f55385', purple: '#a074c4',
  green: '#8dc149', grey: '#6d8086', ignore: '#41535b', white: '#d4d7d6', teal: '#4ec9b0',
};

const NAMES: Record<string, Def> = {
  'package.json': { s: 'box', c: C.red },
  'package-lock.json': { s: 'lock', c: C.red },
  'yarn.lock': { s: 'lock', c: C.blue },
  'pnpm-lock.yaml': { s: 'lock', c: C.yellow },
  'bun.lockb': { s: 'lock', c: C.white },
  'cargo.toml': { s: 'box', c: C.orange },
  'cargo.lock': { s: 'lock', c: C.orange },
  'go.mod': { s: 'box', c: C.blue },
  'go.sum': { s: 'lock', c: C.blue },
  'gemfile': { s: 'box', c: C.red },
  'gemfile.lock': { s: 'lock', c: C.red },
  'requirements.txt': { s: 'box', c: C.blue },
  'pyproject.toml': { s: 'box', c: C.blue },
  'poetry.lock': { s: 'lock', c: C.blue },
  'composer.json': { s: 'box', c: C.yellow },
  'tsconfig.json': { t: 'TS', c: C.blue },
  'jsconfig.json': { t: 'JS', c: C.yellow },
  'nest-cli.json': { s: 'gear', c: C.red },
  'dockerfile': { s: 'whale', c: C.blue },
  'docker-compose.yml': { s: 'whale', c: C.blue },
  'docker-compose.yaml': { s: 'whale', c: C.blue },
  'compose.yml': { s: 'whale', c: C.blue },
  'compose.yaml': { s: 'whale', c: C.blue },
  '.dockerignore': { s: 'whale', c: C.ignore },
  'makefile': { s: 'gear', c: C.orange },
  'procfile': { s: 'gear', c: C.purple },
  '.gitignore': { s: 'git', c: C.ignore },
  '.gitattributes': { s: 'git', c: C.ignore },
  '.gitmodules': { s: 'git', c: C.ignore },
  '.gitkeep': { s: 'git', c: C.ignore },
  '.gitlab-ci.yml': { s: 'git', c: C.orange },
  '.npmrc': { s: 'box', c: C.red },
  '.nvmrc': { s: 'gear', c: C.green },
  '.editorconfig': { s: 'gear', c: C.white },
  '.prettierrc': { s: 'gear', c: C.yellow },
  '.prettierignore': { s: 'gear', c: C.ignore },
  '.eslintignore': { s: 'gear', c: C.ignore },
  '.babelrc': { s: 'gear', c: C.yellow },
  '.env': { s: 'key', c: C.yellow },
  '.envrc': { s: 'key', c: C.yellow },
  'license': { s: 'law', c: C.yellow },
  'license.md': { s: 'law', c: C.yellow },
  'license.txt': { s: 'law', c: C.yellow },
  'copying': { s: 'law', c: C.yellow },
  'readme': { s: 'info', c: C.blue },
  'readme.md': { s: 'info', c: C.blue },
  'changelog.md': { s: 'info', c: C.green },
  'claude.md': { s: 'info', c: C.orange },
  'agents.md': { s: 'info', c: C.orange },
  'codeowners': { s: 'git', c: C.ignore },
  '.ds_store': { s: 'gear', c: C.ignore },
};

const PATTERNS: [RegExp, Def][] = [
  [/\.(test|spec)\.(t|j)sx?$/, { s: 'test', c: C.orange }],
  [/\.e2e-spec\.ts$/, { s: 'test', c: C.orange }],
  [/^\.env\..+/, { s: 'key', c: C.yellow }],
  [/^\.eslintrc/, { s: 'gear', c: C.purple }],
  [/^eslint\.config\./, { s: 'gear', c: C.purple }],
  [/^\.prettierrc/, { s: 'gear', c: C.yellow }],
  [/^\.stylelintrc/, { s: 'gear', c: C.white }],
  [/^(vite|vitest|webpack|rollup|jest|babel|tailwind|postcss|next|nuxt|svelte|astro|playwright|karma)\.config\./, { s: 'gear', c: C.yellow }],
  [/^dockerfile\./, { s: 'whale', c: C.blue }],
  [/^docker-compose\./, { s: 'whale', c: C.blue }],
  [/\.postman_collection\.json$/, { s: 'globe', c: C.orange }],
  [/\.postman_environment\.json$/, { s: 'globe', c: C.orange }],
];

const COMPOUND: Record<string, Def> = {
  'd.ts': { t: 'TS', c: C.teal },
  'min.js': { t: 'JS', c: C.grey },
  'module.ts': { t: 'TS', c: C.red },
  'controller.ts': { t: 'TS', c: C.blue },
  'service.ts': { t: 'TS', c: C.yellow },
  'resolver.ts': { t: 'TS', c: C.pink },
  'guard.ts': { t: 'TS', c: C.green },
  'dto.ts': { t: 'TS', c: C.purple },
  'entity.ts': { t: 'TS', c: C.orange },
  'tar.gz': { s: 'archive', c: C.grey },
};

const EXT: Record<string, Def> = {
  // JS / TS
  js: { t: 'JS', c: C.yellow }, mjs: { t: 'JS', c: C.yellow }, cjs: { t: 'JS', c: C.yellow },
  jsx: { t: 'JSX', c: C.blue }, ts: { t: 'TS', c: C.blue }, mts: { t: 'TS', c: C.blue }, cts: { t: 'TS', c: C.blue },
  tsx: { t: 'TSX', c: C.blue },
  // data / config
  json: { s: 'braces', c: C.yellow }, jsonc: { s: 'braces', c: C.yellow }, json5: { s: 'braces', c: C.yellow },
  yml: { t: 'YML', c: C.purple }, yaml: { t: 'YML', c: C.purple }, toml: { t: 'TML', c: C.grey },
  ini: { s: 'gear', c: C.grey }, cfg: { s: 'gear', c: C.grey }, conf: { s: 'gear', c: C.grey }, properties: { s: 'gear', c: C.grey },
  xml: { t: '<>', c: C.orange }, plist: { t: '<>', c: C.orange }, csv: { t: 'CSV', c: C.green }, tsv: { t: 'TSV', c: C.green },
  env: { s: 'key', c: C.yellow }, lock: { s: 'lock', c: C.grey },
  // docs
  md: { s: 'md', c: C.blue }, mdx: { s: 'md', c: C.yellow }, markdown: { s: 'md', c: C.blue },
  txt: { s: 'doc', c: C.white }, log: { s: 'doc', c: C.grey }, rst: { s: 'doc', c: C.blue }, adoc: { s: 'doc', c: C.red },
  pdf: { s: 'pdf', c: C.red }, doc: { s: 'doc', c: C.blue }, docx: { s: 'doc', c: C.blue },
  xls: { t: 'XLS', c: C.green }, xlsx: { t: 'XLS', c: C.green }, ppt: { t: 'PPT', c: C.orange }, pptx: { t: 'PPT', c: C.orange },
  // web
  html: { t: '<>', c: C.orange }, htm: { t: '<>', c: C.orange }, css: { t: '#', c: C.blue },
  scss: { t: '#', c: C.pink }, sass: { t: '#', c: C.pink }, less: { t: '#', c: C.blue }, styl: { t: '#', c: C.green },
  vue: { t: 'V', c: C.green }, svelte: { t: 'S', c: C.red }, astro: { t: 'A', c: C.orange },
  graphql: { t: 'GQL', c: C.pink }, gql: { t: 'GQL', c: C.pink }, http: { s: 'globe', c: C.purple }, rest: { s: 'globe', c: C.purple },
  hbs: { t: '{{', c: C.orange }, ejs: { t: '<%', c: C.yellow }, pug: { t: 'PUG', c: C.red },
  // backend languages
  py: { t: 'PY', c: C.blue }, pyi: { t: 'PY', c: C.blue }, ipynb: { t: 'NB', c: C.orange },
  rb: { t: 'RB', c: C.red }, erb: { t: 'RB', c: C.red }, go: { t: 'GO', c: C.blue }, rs: { t: 'RS', c: C.orange },
  java: { t: 'J', c: C.red }, kt: { t: 'KT', c: C.orange }, kts: { t: 'KT', c: C.orange }, scala: { t: 'SC', c: C.red },
  groovy: { t: 'GR', c: C.blue }, gradle: { t: 'GR', c: C.blue },
  swift: { t: 'SW', c: C.orange }, m: { t: 'M', c: C.blue }, mm: { t: 'MM', c: C.blue },
  c: { t: 'C', c: C.blue }, h: { t: 'H', c: C.purple }, cpp: { t: 'C++', c: C.blue }, cc: { t: 'C++', c: C.blue },
  cxx: { t: 'C++', c: C.blue }, hpp: { t: 'H++', c: C.purple }, cs: { t: 'C#', c: C.blue }, fs: { t: 'F#', c: C.blue },
  php: { t: 'PHP', c: C.purple }, dart: { t: 'DA', c: C.blue }, lua: { t: 'LUA', c: C.blue }, r: { t: 'R', c: C.blue },
  pl: { t: 'PL', c: C.blue }, ex: { t: 'EX', c: C.purple }, exs: { t: 'EX', c: C.purple }, erl: { t: 'ERL', c: C.red },
  hs: { t: 'HS', c: C.purple }, clj: { t: 'CLJ', c: C.green }, elm: { t: 'ELM', c: C.blue }, zig: { t: 'ZIG', c: C.orange },
  nim: { t: 'NIM', c: C.yellow }, jl: { t: 'JL', c: C.purple }, sol: { t: 'SOL', c: C.grey }, wasm: { s: 'binary', c: C.purple },
  // infra / data
  sql: { s: 'db', c: C.pink }, prisma: { s: 'db', c: C.teal }, db: { s: 'db', c: C.grey }, sqlite: { s: 'db', c: C.grey },
  proto: { t: 'PB', c: C.purple }, tf: { t: 'TF', c: C.purple }, tfvars: { t: 'TF', c: C.purple }, hcl: { t: 'HCL', c: C.purple },
  nix: { t: 'NIX', c: C.blue },
  sh: { s: 'term', c: C.green }, bash: { s: 'term', c: C.green }, zsh: { s: 'term', c: C.green }, fish: { s: 'term', c: C.green },
  ps1: { s: 'term', c: C.blue }, bat: { s: 'term', c: C.grey }, cmd: { s: 'term', c: C.grey },
  // media / binary
  png: { s: 'image', c: C.purple }, jpg: { s: 'image', c: C.purple }, jpeg: { s: 'image', c: C.purple },
  gif: { s: 'image', c: C.purple }, webp: { s: 'image', c: C.purple }, avif: { s: 'image', c: C.purple },
  ico: { s: 'image', c: C.yellow }, bmp: { s: 'image', c: C.purple }, svg: { s: 'image', c: C.orange },
  mp4: { s: 'video', c: C.pink }, mov: { s: 'video', c: C.pink }, webm: { s: 'video', c: C.pink }, mkv: { s: 'video', c: C.pink },
  mp3: { s: 'audio', c: C.pink }, wav: { s: 'audio', c: C.pink }, ogg: { s: 'audio', c: C.pink }, flac: { s: 'audio', c: C.pink },
  ttf: { s: 'font', c: C.red }, otf: { s: 'font', c: C.red }, woff: { s: 'font', c: C.red }, woff2: { s: 'font', c: C.red },
  zip: { s: 'archive', c: C.grey }, tar: { s: 'archive', c: C.grey }, gz: { s: 'archive', c: C.grey }, tgz: { s: 'archive', c: C.grey },
  '7z': { s: 'archive', c: C.grey }, rar: { s: 'archive', c: C.grey }, dmg: { s: 'archive', c: C.white },
  exe: { s: 'binary', c: C.grey }, dll: { s: 'binary', c: C.grey }, so: { s: 'binary', c: C.grey }, dylib: { s: 'binary', c: C.grey },
  bin: { s: 'binary', c: C.grey }, jar: { s: 'archive', c: C.red },
  pem: { s: 'key', c: C.green }, crt: { s: 'key', c: C.green }, key: { s: 'key', c: C.green }, pub: { s: 'key', c: C.green },
};

const DEFAULT: Def = { s: 'doc', c: 'var(--fg-dim)' };

export function fileIconDef(path: string): Def {
  const name = (path.split('/').pop() ?? path).toLowerCase();
  if (NAMES[name]) return NAMES[name];
  for (const [re, d] of PATTERNS) if (re.test(name)) return d;
  const parts = name.split('.');
  if (parts.length > 2) {
    const two = parts.slice(-2).join('.');
    if (COMPOUND[two]) return COMPOUND[two];
  }
  if (parts.length > 1) {
    const ext = parts[parts.length - 1];
    if (EXT[ext]) return EXT[ext];
  }
  return DEFAULT;
}

const P = { fill: 'none', stroke: 'currentColor', strokeWidth: 1.2, strokeLinecap: 'round', strokeLinejoin: 'round' } as const;

function ShapeGlyph({ s }: { s: Shape }) {
  switch (s) {
    case 'braces': return <path {...P} d="M6 2.5c-1.5 0-2 .6-2 1.8v1.6c0 1-.5 1.6-1.5 2.1 1 .5 1.5 1.1 1.5 2.1v1.6c0 1.2.5 1.8 2 1.8M10 2.5c1.5 0 2 .6 2 1.8v1.6c0 1 .5 1.6 1.5 2.1-1 .5-1.5 1.1-1.5 2.1v1.6c0 1.2-.5 1.8-2 1.8" />;
    case 'md': return <path {...P} d="M1.5 11V5l2.5 3 2.5-3v6M11.5 4.5v6.5M9 8.5l2.5 2.5 2.5-2.5" />;
    case 'image': return <g {...P}><rect x="1.5" y="2.5" width="13" height="11" rx="1.5" /><path d="M2 12l4-4.5 3 3 2-2 3.5 3.5" /><circle cx="11" cy="5.5" r="1" /></g>;
    case 'archive': return <g {...P}><rect x="3" y="1.5" width="10" height="13" rx="1" /><path d="M8 1.5v2M7 3.5h2M8 4.5v2M7 6.5h2M8 7.5v1" /><rect x="6.8" y="9" width="2.4" height="2.5" rx=".5" /></g>;
    case 'lock': return <g {...P}><rect x="3" y="7" width="10" height="7.5" rx="1.2" /><path d="M5 7V5a3 3 0 0 1 6 0v2" /></g>;
    case 'git': return <g {...P}><circle cx="4.5" cy="3.5" r="1.5" /><circle cx="4.5" cy="12.5" r="1.5" /><circle cx="11.5" cy="5.5" r="1.5" /><path d="M4.5 5v6M11.5 7c0 2.5-3 3-6.2 4.5" /></g>;
    case 'gear': return <g {...P}><circle cx="8" cy="8" r="2.2" /><path d="M8 1.5v2M8 12.5v2M1.5 8h2M12.5 8h2M3.4 3.4l1.4 1.4M11.2 11.2l1.4 1.4M3.4 12.6l1.4-1.4M11.2 4.8l1.4-1.4" /></g>;
    case 'db': return <g {...P}><ellipse cx="8" cy="3.5" rx="5" ry="2" /><path d="M3 3.5v9c0 1.1 2.2 2 5 2s5-.9 5-2v-9M3 8c0 1.1 2.2 2 5 2s5-.9 5-2" /></g>;
    case 'term': return <g {...P}><rect x="1.5" y="2.5" width="13" height="11" rx="1.5" /><path d="M4 6l2.5 2L4 10M8 10.5h4" /></g>;
    case 'key': return <g {...P}><circle cx="5" cy="8" r="3" /><path d="M8 8h6.5M12 8v2.5M14 8v2" /></g>;
    case 'doc': return <g {...P} strokeWidth={1}><path d="M9.5 1.5h-6v13h9v-10z" /><path d="M9.5 1.5v3h3M5.5 8h5M5.5 10.5h5" /></g>;
    case 'info': return <g {...P}><circle cx="8" cy="8" r="6.5" /><path d="M8 7v4.5" /><circle cx="8" cy="4.8" r=".4" fill="currentColor" /></g>;
    case 'box': return <g {...P}><path d="M8 1.5l6 3v7l-6 3-6-3v-7z" /><path d="M2 4.5l6 3 6-3M8 7.5v7" /></g>;
    case 'whale': return <g {...P}><path d="M1.5 8.5h11.5c.8 0 1.5-.8 1.5-2M1.5 8.5c0 3 2.5 5 6 5 3 0 5-1.6 5.5-5" /><path d="M3.5 6.5h2v2h-2zM5.5 6.5h2v2h-2zM7.5 6.5h2v2h-2zM5.5 4.5h2v2h-2z" /></g>;
    case 'font': return <path {...P} d="M3 13.5L7 2.5h2l4 11M4.8 9.5h6.4" />;
    case 'video': return <g {...P}><rect x="1.5" y="3.5" width="9.5" height="9" rx="1.5" /><path d="M11 7l3.5-2v6L11 9" /></g>;
    case 'audio': return <g {...P}><path d="M6 12V3.5l7-1.5v8.5" /><circle cx="4.5" cy="12" r="1.5" /><circle cx="11.5" cy="10.5" r="1.5" /></g>;
    case 'pdf': return <g {...P} strokeWidth={1}><path d="M9.5 1.5h-6v13h9v-10z" /><path d="M9.5 1.5v3h3" /><text x="8" y="12" textAnchor="middle" fontSize="4.5" fontWeight="700" fill="currentColor" stroke="none">PDF</text></g>;
    case 'test': return <g {...P}><path d="M6 1.5h4M6.5 1.5v4.5L2.8 12.6c-.4.8.1 1.9 1.1 1.9h8.2c1 0 1.5-1.1 1.1-1.9L9.5 6V1.5" /><path d="M4.5 10h7" /></g>;
    case 'law': return <g {...P}><path d="M8 2v12M4.5 14h7M3 4.5h10M3 4.5l-1.5 4h3zM13 4.5l-1.5 4h3z" /></g>;
    case 'binary': return <g {...P}><text x="8" y="7" textAnchor="middle" fontSize="5.5" fontWeight="700" fill="currentColor" stroke="none">01</text><text x="8" y="13.5" textAnchor="middle" fontSize="5.5" fontWeight="700" fill="currentColor" stroke="none">10</text></g>;
    case 'globe': return <g {...P}><circle cx="8" cy="8" r="6.5" /><path d="M1.5 8h13M8 1.5c-2 2-2.8 4.2-2.8 6.5S6 12.5 8 14.5M8 1.5c2 2 2.8 4.2 2.8 6.5S10 12.5 8 14.5" /></g>;
  }
}

/** Coloured file-type glyph, 16×16. */
export function FileIcon({ name }: { name: string }) {
  const d = fileIconDef(name);
  const len = d.t?.length ?? 0;
  const fontSize = len <= 1 ? 11 : len === 2 ? 9 : 7;
  return (
    <span className="file-icon" style={{ color: d.c }}>
      <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true">
        {d.t
          ? <text x="8" y="8" dominantBaseline="central" textAnchor="middle" fontSize={fontSize} fontWeight="700"
              fontFamily="-apple-system, 'SF Pro Text', 'Helvetica Neue', sans-serif" fill="currentColor"
              letterSpacing={len >= 3 ? -0.3 : 0}>{d.t}</text>
          : <ShapeGlyph s={d.s!} />}
      </svg>
    </span>
  );
}
