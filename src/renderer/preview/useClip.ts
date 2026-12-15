import { useEffect, useRef, useState } from "react";
import type { PreviewResult } from "../../../electron/ipc";
import { createLatest } from "./latest";

export type ClipState =
  | { status: "idle" }
  | { status: "loading" }
  | { status: "error"; message: string }
  | { status: "ready"; url: string; width: number; height: number; durationSec: number; hasAudio: boolean };

const MIME = { source: "video/mp4", banner: "video/webm" } as const;

/**
 * Fetches one preview clip and serves it as an object URL. The URL of a
 * replaced clip is revoked, and so is the last one on unmount. Answers of an
 * older path that arrive late are dropped (`createLatest`).
 */
export function useClip(
  path: string | null,
  kind: keyof typeof MIME,
  load: (path: string) => Promise<PreviewResult>,
  /** Told when a clip still being prepared is no longer wanted, so the host can
   *  stop the ffmpeg that makes it. */
  cancel?: (kind: keyof typeof MIME) => void
): ClipState {
  const [state, setState] = useState<ClipState>({ status: "idle" });
  const loadRef = useRef(load);
  loadRef.current = load;
  const cancelRef = useRef(cancel);
  cancelRef.current = cancel;
  const latest = useRef(createLatest());

  useEffect(() => {
    if (!path) {
      setState({ status: "idle" });
      return;
    }
    setState({ status: "loading" });
    const isCurrent = latest.current.begin();
    let url: string | null = null;
    let pending = true;
    loadRef.current(path).then(
      (r) => {
        pending = false;
        if (!isCurrent()) return;
        if ("error" in r) {
          setState({ status: "error", message: r.error });
          return;
        }
        url = URL.createObjectURL(new Blob([new Uint8Array(r.bytes)], { type: MIME[kind] }));
        setState({ status: "ready", url, width: r.width, height: r.height, durationSec: r.durationSec, hasAudio: r.hasAudio });
      },
      () => {
        pending = false;
        if (isCurrent()) setState({ status: "error", message: "Не удалось подготовить превью." });
      }
    );
    return () => {
      latest.current.cancel();
      if (pending) cancelRef.current?.(kind);
      if (url) URL.revokeObjectURL(url);
    };
  }, [path, kind]);

  return state;
}
