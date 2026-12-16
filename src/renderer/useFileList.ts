import { useCallback, useEffect, useRef, useState } from "react";
import type { FileInfo } from "../../electron/ipc";
import type { MediaInfo } from "../core/types";
import { m, type Lang } from "../i18n";
import { appendNew } from "./util";

/** What the list knows about one file: asked, answered, or refused. */
export type FileEntry =
  | { state: "reading" }
  | { state: "ready"; info: MediaInfo }
  /** `lang` is the language the reason was asked for in. */
  | { state: "unusable"; reason: string; lang?: Lang };

/** Made when it is needed: the language may have changed since the last one. */
const unreadable = (): string => m().files.unreadable;

function entryOf(file: FileInfo | undefined, lang: Lang): FileEntry {
  if (file?.info) return { state: "ready", info: file.info };
  return { state: "unusable", reason: file?.error ?? unreadable(), lang };
}

/**
 * The main mode's list: paths in the order they came, and what the host
 * says each one is. A file joins the list at once, as «reading», and gets its
 * verdict when `inspect` answers; one that cannot be used stays, with its
 * reason. Each mode keeps a list of its own.
 *
 * A reason is a sentence in the language of the moment, and the host wrote it:
 * when `lang` changes, the files that were refused are asked about again, so
 * their reasons come in the new language.
 */
export function useFileList(inspect: (paths: string[]) => Promise<FileInfo[]>, lang: Lang) {
  const [paths, setPaths] = useState<string[]>([]);
  const [entries, setEntries] = useState<ReadonlyMap<string, FileEntry>>(new Map());
  // The list as the next call sees it: two drops in one tick must not both
  // read the same file.
  const current = useRef<string[]>([]);
  const langRef = useRef(lang);
  langRef.current = lang;

  const add = useCallback(
    (more: string[]) => {
      const next = appendNew(current.current, more);
      const fresh = next.slice(current.current.length);
      if (fresh.length === 0) return;
      current.current = next;
      setPaths(next);
      setEntries((m) => {
        const copy = new Map(m);
        for (const p of fresh) copy.set(p, { state: "reading" });
        return copy;
      });
      const settle = (answer: (p: string) => FileEntry) =>
        setEntries((m) => {
          const copy = new Map(m);
          // A file removed while it was being read stays out.
          for (const p of fresh) if (current.current.includes(p)) copy.set(p, answer(p));
          return copy;
        });
      const asked = langRef.current;
      inspect(fresh).then(
        (files) => {
          const byPath = new Map(files.map((f) => [f.path, f]));
          settle((p) => entryOf(byPath.get(p), asked));
        },
        (err: unknown) => {
          const reason = err instanceof Error ? err.message : unreadable();
          settle(() => ({ state: "unusable", reason, lang: asked }));
        }
      );
    },
    [inspect]
  );

  // Also after an answer comes in: it may have been asked for before a switch.
  useEffect(() => {
    const stale = [...entries].filter(([, e]) => e.state === "unusable" && e.lang !== lang).map(([p]) => p);
    if (stale.length === 0) return;
    const settle = (answer: (p: string, old: FileEntry) => FileEntry) =>
      setEntries((map) => {
        const copy = new Map(map);
        for (const p of stale) {
          const old = copy.get(p); // a file removed meanwhile stays out
          if (old) copy.set(p, answer(p, old));
        }
        return copy;
      });
    inspect(stale).then(
      (files) => {
        const byPath = new Map(files.map((f) => [f.path, f]));
        settle((p) => entryOf(byPath.get(p), lang));
      },
      // It cannot be asked about now: the reason stays as it was, and is not asked for in a loop.
      () => settle((_p, old) => (old.state === "unusable" ? { ...old, lang } : old))
    );
  }, [entries, lang, inspect]);

  const remove = useCallback((path: string) => {
    current.current = current.current.filter((p) => p !== path);
    setPaths(current.current);
    setEntries((m) => {
      const copy = new Map(m);
      copy.delete(path);
      return copy;
    });
  }, []);

  const clear = useCallback(() => {
    current.current = [];
    setPaths([]);
    setEntries(new Map());
  }, []);

  return { paths, entries, add, remove, clear };
}
