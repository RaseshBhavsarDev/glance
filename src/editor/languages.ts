import { LanguageDescription } from '@codemirror/language';
import { languages } from '@codemirror/language-data';
import type { Extension } from '@codemirror/state';

const cache = new Map<string, Promise<Extension | null>>();

/** Lazily load the language support for a file, matched by its filename. */
export function languageFor(path: string): Promise<Extension | null> {
  const name = path.slice(path.lastIndexOf('/') + 1);
  const desc = LanguageDescription.matchFilename(languages, name);
  if (!desc) return Promise.resolve(null);
  let p = cache.get(desc.name);
  if (!p) {
    p = desc.load().then((s) => s as Extension, () => null);
    cache.set(desc.name, p);
  }
  return p;
}
