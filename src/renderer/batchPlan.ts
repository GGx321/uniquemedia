import type { MediaInfo, MediaKind } from "../core/types";
import { bannerFit, bannerMisfitMessage, footageSec, nominalTimeline } from "../core/timeline";
import type { SettingsState } from "./components/SettingsPanel";
import type { FileEntry } from "./useFileList";

/** What Run will do with one file, as far as the screen can tell. */
export type Verdict =
  | { kind: "reading" }
  | { kind: "unusable"; reason: string }
  | { kind: "ok"; media: MediaKind }
  /** A video the banner does not fit: sent, so the engine reports it on its cards. */
  | { kind: "misfit"; message: string };

/** Why the banner does not fit this file with these settings; null when it
 *  does, or when there is nothing to fit. Only footage can misfit. */
export function misfitMessage(info: MediaInfo, s: SettingsState): string | null {
  if (info.kind !== "video" || !s.banner) return null;
  const fit = bannerFit(
    nominalTimeline(
      footageSec(info),
      {
        frame: s.advanced.frame,
        frameDelaySec: s.advanced.frameDelaySec,
        banner: { atSec: s.banner.atSec, pauseVideo: s.banner.pauseVideo },
      },
      s.banner.durationSec
    )
  );
  return fit.fits ? null : bannerMisfitMessage(fit, { pauses: s.banner.pauseVideo });
}

function verdictOf(entry: FileEntry | undefined, s: SettingsState): Verdict {
  if (!entry || entry.state === "reading") return { kind: "reading" };
  if (entry.state === "unusable") return { kind: "unusable", reason: entry.reason };
  const message = misfitMessage(entry.info, s);
  return message ? { kind: "misfit", message } : { kind: "ok", media: entry.info.kind };
}

/** The first video of the list that could be read, in list order: the one the
 *  live preview plays. A video the banner does not fit still counts, so the
 *  preview can show why. */
export function firstUsableVideo(
  paths: readonly string[],
  entries: ReadonlyMap<string, FileEntry>
): { path: string; info: MediaInfo } | null {
  for (const path of paths) {
    const entry = entries.get(path);
    if (entry?.state === "ready" && entry.info.kind === "video") return { path, info: entry.info };
  }
  return null;
}

/** What the preview is given: the first video, or the first still when the list
 *  has no video, so that it can say there is nothing to play. */
export function previewSourceOf(
  paths: readonly string[],
  entries: ReadonlyMap<string, FileEntry>
): { path: string; info: MediaInfo } | null {
  const video = firstUsableVideo(paths, entries);
  if (video) return video;
  for (const path of paths) {
    const entry = entries.get(path);
    if (entry?.state === "ready") return { path, info: entry.info };
  }
  return null;
}

export interface BatchPlan {
  verdicts: ReadonlyMap<string, Verdict>;
  /** What goes to the host, in list order: everything it can read, misfits
   *  included (it reports those itself). Unreadable files stay out. */
  send: string[];
  /** Files that will actually be rendered. */
  renderable: number;
  /** Videos the banner does not fit. */
  misfits: number;
  /** Readable videos, those included. */
  videos: number;
  /** Some file has not been read yet. */
  reading: boolean;
  /** Video-only settings apply: the list is empty, still being read, or holds
   *  a video. */
  hasVideo: boolean;
  /** A still is in the list, so settings that reach stills apply. */
  hasPhoto: boolean;
  preview: { path: string; info: MediaInfo } | null;
}

export function planBatch(
  paths: readonly string[],
  entries: ReadonlyMap<string, FileEntry>,
  s: SettingsState
): BatchPlan {
  const verdicts = new Map<string, Verdict>();
  const send: string[] = [];
  let renderable = 0;
  let misfits = 0;
  let reading = false;
  let videos = 0;
  let photo = false;
  for (const path of paths) {
    const entry = entries.get(path);
    const v = verdictOf(entry, s);
    verdicts.set(path, v);
    if (v.kind === "reading") reading = true;
    if (v.kind === "unusable" || v.kind === "reading") continue;
    send.push(path);
    if (v.kind === "ok") renderable++;
    if (v.kind === "misfit") misfits++;
    if (entry?.state === "ready") {
      if (entry.info.kind === "video") videos++;
      else photo = true;
    }
  }
  return {
    verdicts,
    send,
    renderable,
    misfits,
    videos,
    reading,
    hasVideo: paths.length === 0 || reading || videos > 0,
    hasPhoto: photo,
    preview: firstUsableVideo(paths, entries),
  };
}
