import { useSyncExternalStore } from "react";
import { DEFAULT_LANG, getLang, isLang, setLang, subscribe, type Lang } from "../i18n";

/** Where the window remembers the language between launches. */
export const LANG_STORAGE_KEY = "uniquemedia.lang";

/** The saved language, or English: a missing, unknown or unreadable value
 *  (a storage that throws counts) is never an error, only the default. */
export function readStoredLang(): Lang {
  try {
    const stored = window.localStorage.getItem(LANG_STORAGE_KEY);
    return isLang(stored) ? stored : DEFAULT_LANG;
  } catch {
    return DEFAULT_LANG;
  }
}

/** Takes the saved language on start. */
export function restoreLang(): void {
  setLang(readStoredLang());
}

/** The user's choice: the window switches at once and the choice is kept. A
 *  storage that refuses to keep it costs the next launch's language, nothing more. */
export function chooseLang(lang: Lang): void {
  setLang(lang);
  try {
    window.localStorage.setItem(LANG_STORAGE_KEY, lang);
  } catch {
    // The choice holds for this session.
  }
}

/** The current language; the component re-renders when it changes. */
export function useLang(): Lang {
  return useSyncExternalStore(subscribe, getLang, getLang);
}
