import { useCallback, useRef, useState } from "react";
import type { FileInfo } from "../../electron/ipc";
import type { MediaInfo } from "../core/types";
import { appendNew } from "./util";

/** What the list knows about one file: asked, answered, or refused. */
export type FileEntry =
  | { state: "reading" }
  | { state: "ready"; info: MediaInfo }
  | { state: "unusable"; reason: string };

const UNREADABLE = "Файл не удалось прочитать.";

function entryOf(file: FileInfo): FileEntry {
  return file.info ? { state: "ready", info: file.info } : { state: "unusable", reason: file.error ?? UNREADABLE };
}

/**
 * The main mode's list: paths in the order they came, and what the host
 * says each one is. A file joins the list at once, as «reading», and gets its
 * verdict when `inspect` answers; one that cannot be used stays, with its
 * reason. Each mode keeps a list of its own.
 */
export function useFileList(inspect: (paths: string[]) => Promise<FileInfo[]>) {
  const [paths, setPaths] = useState<string[]>([]);
  const [entries, setEntries] = useState<ReadonlyMap<string, FileEntry>>(new Map());
  // The list as the next call sees it: two drops in one tick must not both
  // read the same file.
  const current = useRef<string[]>([]);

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
      inspect(fresh).then(
        (files) => {
          const byPath = new Map(files.map((f) => [f.path, f]));
          settle((p) => {
            const file = byPath.get(p);
            return file ? entryOf(file) : { state: "unusable", reason: UNREADABLE };
          });
        },
        (err: unknown) => {
          const reason = err instanceof Error ? err.message : UNREADABLE;
          settle(() => ({ state: "unusable", reason }));
        }
      );
    },
    [inspect]
  );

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
