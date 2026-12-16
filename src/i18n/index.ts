import { en, type Messages } from "./en";
import { ru } from "./ru";

export type { Messages };
export { pluralEn, pluralRu } from "./plural";

export const LANGS = ["en", "ru"] as const;
export type Lang = (typeof LANGS)[number];

/** What a first launch speaks, whatever the system's language is. */
export const DEFAULT_LANG: Lang = "en";

const CATALOGUES: Record<Lang, Messages> = { en, ru };

export function isLang(value: unknown): value is Lang {
  return LANGS.some((lang) => lang === value);
}

// One language per process: the window keeps its own copy, and the host keeps
// the one the window last told it about. Everything user-facing reads it from
// here at the moment it is shown, never at import time.
let current: Lang = DEFAULT_LANG;
const listeners = new Set<() => void>();

export function getLang(): Lang {
  return current;
}

export function setLang(lang: Lang): void {
  if (lang === current) return;
  current = lang;
  for (const listener of [...listeners]) listener();
}

/** The catalogue of the current language. Call it where the text is shown. */
export function m(): Messages {
  return CATALOGUES[current];
}

/** For `useSyncExternalStore`: told whenever the language changes. */
export function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** Seconds with one decimal at most and the language's own separator. */
export function formatSec(n: number): string {
  return String(Math.round(n * 10) / 10).replace(".", m().decimal);
}

/** Seconds with their unit: «1.5 s», «1,5 с». */
export function secondsText(n: number): string {
  return m().seconds(formatSec(n));
}
