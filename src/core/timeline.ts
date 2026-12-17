import { secondsText as seconds, m } from "../i18n";
import type { MediaInfo, Recipe } from "./types";

/** How long the footage takes to fade in once the frame mode's delay is over. */
export const FRAME_FADE_SEC = 0.8;

/** What a delay has to leave of the footage after it: the fade and a moment of
 *  the picture at full strength. A delay that leaves less is not made. */
export const REVEAL_MIN_SEC = 1;

/**
 * A sound that starts less than this after the picture counts as starting with
 * it. Measured on clips: AAC priming reads as 0.023 s (MKV, MPEG-TS, a clip cut
 * from the middle) to 0.046 s (two frames of it), and 148 phone and editor
 * exports on this machine have both streams at exactly 0. Above it sits a
 * deliberate delay (0.476 s on a clip whose tone starts at 0.5 s), and 0.08 s
 * is over a frame at 15 fps, which is not a delay either.
 */
export const AUDIO_LAG_MIN_SEC = 0.08;

/** How late the sound starts, or undefined when it starts with the picture
 *  (within `AUDIO_LAG_MIN_SEC`), early, or a start is not known. */
export function audioLagSec(videoStartSec: number | null, audioStartSec: number | null): number | undefined {
  if (videoStartSec === null || audioStartSec === null) return undefined;
  const lag = audioStartSec - videoStartSec;
  return lag >= AUDIO_LAG_MIN_SEC ? lag : undefined;
}

/** What may be missing for a banner or a delay to still count as fitting: a
 *  frame or two is not worth refusing a file for. It is also what the texts
 *  round away, so a refusal never shows numbers that look like they fit. */
const FIT_TOLERANCE_SEC = 0.05;

/**
 * Everything that says where a moment of the finished copy comes from: the
 * graph, the fit check, the verification samples, the progress bar and the
 * preview all read this one description, so none of them can disagree about
 * where the footage is.
 */
export interface Timeline {
  /** Frame mode's delay: the footage runs hidden until this moment of its own
   *  clock. 0: visible from the start. */
  revealSec: number;
  /** The footage's length in the copy, after the speed segments. */
  mainSec: number;
  banner: { startSec: number; durationSec: number; pauses: boolean } | null;
  /** main + (a pausing banner's length). */
  totalSec: number;
  /** When each caption is on, in the copy's own time, `endSec` cut at
   *  `totalSec`. Present only when there are captions, so a timeline without
   *  them is what it was. */
  texts?: { startSec: number; endSec: number }[];
}

/** A caption's time as the user gives it: `toSec` null runs to the copy's end. */
export interface TextTime {
  fromSec: number;
  toSec: number | null;
}

export function planTimeline(x: {
  revealSec: number;
  mainSec: number;
  banner: { atSec: number; durationSec: number; pauseVideo: boolean } | null;
  texts?: readonly TextTime[];
}): Timeline {
  const banner = x.banner
    ? { startSec: x.banner.atSec, durationSec: x.banner.durationSec, pauses: x.banner.pauseVideo }
    : null;
  const totalSec = x.mainSec + (banner?.pauses ? banner.durationSec : 0);
  return {
    revealSec: x.revealSec,
    mainSec: x.mainSec,
    banner,
    totalSec,
    ...(x.texts && x.texts.length > 0
      ? { texts: x.texts.map((t) => ({ startSec: t.fromSec, endSec: Math.min(t.toSec ?? totalSec, totalSec) })) }
      : {}),
  };
}

/**
 * How long the picture runs, which is what a banner has to fit and what the
 * copy ends with. The container's length (`durationSec`) is the longest stream
 * in it and the sound is often longer than the picture; a banner placed in
 * that tail would have nothing under it. Falls back to the container's length
 * and is never above it.
 */
export function footageSec(info: MediaInfo): number {
  const own = info.pictureSec;
  return own !== undefined && Number.isFinite(own) && own > 0 ? Math.min(own, info.durationSec) : info.durationSec;
}

/** The footage's length once each segment runs at its speed. The segments are
 *  cut at fractions of the container's length (the sound's boundaries are the
 *  same), so a picture that ends earlier cuts the last of them short. */
function mainSecOf(recipe: Recipe, info: MediaInfo): number {
  const picture = footageSec(info);
  if (picture >= info.durationSec) {
    return recipe.segments.reduce((sum, seg) => sum + (seg.fraction * info.durationSec) / seg.speed, 0);
  }
  let from = 0;
  return recipe.segments.reduce((sum, seg) => {
    const start = from * info.durationSec;
    from += seg.fraction;
    const span = seg.fraction * info.durationSec;
    return sum + Math.min(span, Math.max(0, picture - start)) / seg.speed;
  }, 0);
}

export function recipeTimeline(recipe: Recipe, info: MediaInfo): Timeline {
  const b = recipe.banner;
  return planTimeline({
    revealSec: recipe.frame?.delaySec ?? 0,
    mainSec: mainSecOf(recipe, info),
    banner: b ? { atSec: b.atSec, durationSec: b.info.durationSec, pauseVideo: b.pauseVideo } : null,
    texts: recipe.texts,
  });
}

/**
 * The length a recipe's copy has, for what is measured against it (the size
 * cap, the progress bar). A recipe that does not pause keeps the
 * source's own duration, as it always did: the segments' speeds move the real
 * length by a fraction of a second, and the number they were tuned with is the
 * one that stays.
 */
export function copyLengthSec(recipe: Recipe, info: MediaInfo): number {
  const t = recipeTimeline(recipe, info);
  return t.banner?.pauses ? t.totalSec : info.durationSec;
}

/** Where the footage's moment `mainSec` lands in the copy. The frame at the
 *  pause point itself is the held one and stays at the pause's start. */
export function copyTimeOf(t: Timeline, mainSec: number): number {
  return t.banner?.pauses && mainSec > t.banner.startSec ? mainSec + t.banner.durationSec : mainSec;
}

/** A moment of the copy brought back to the footage's own clock: a pausing
 *  banner holds the footage, so what is shown during the hold is the frame at
 *  its start, and what follows is the footage's own time less the hold. */
export function footageClockOf(t: Timeline, copySec: number): number {
  const b = t.banner;
  if (!b?.pauses) return copySec;
  if (copySec <= b.startSec) return copySec;
  return copySec < b.startSec + b.durationSec ? b.startSec : copySec - b.durationSec;
}

/** What a player shows at one moment of the copy. */
export interface TimelineState {
  /** The footage's own time, which runs under the delay too. */
  mainSec: number;
  mainOpacity: number;
  /** False while held by a pause and once the footage has ended. */
  mainRunning: boolean;
  /** The banner's own time on screen; null when it is not shown. */
  bannerSec: number | null;
}

export function stateAt(t: Timeline, copySec: number): TimelineState {
  const b = t.banner;
  const shown = b !== null && copySec >= b.startSec && copySec < b.startSec + b.durationSec;
  const held = shown && b.pauses;
  // The copy's own clock with a pause taken out: what the footage would have
  // reached had nothing been held.
  const running = b?.pauses && copySec >= b.startSec + b.durationSec ? copySec - b.durationSec : held ? b.startSec : copySec;
  const bannerSec = shown ? copySec - b.startSec : null;
  const mainSec = Math.min(t.mainSec, running);
  return {
    mainSec,
    mainOpacity: t.revealSec > 0 ? Math.min(1, Math.max(0, (mainSec - t.revealSec) / FRAME_FADE_SEC)) : 1,
    mainRunning: !held && mainSec < t.mainSec,
    bannerSec,
  };
}

export type BannerFit = { fits: true } | { fits: false; needSec: number; haveSec: number };

/**
 * Whether the banner belongs in this copy. A pausing banner only has to start
 * while the footage is still running — the copy is as long as it needs. A plain
 * one has to end by the footage's end. Meant for the nominal timeline (speed 1,
 * the source's duration): the sampler's drawn speeds are brought back to fit.
 */
export function bannerFit(t: Timeline): BannerFit {
  const b = t.banner;
  if (!b) return { fits: true };
  const haveSec = t.mainSec;
  if (b.pauses) return b.startSec < haveSec ? { fits: true } : { fits: false, needSec: b.startSec, haveSec };
  const needSec = b.startSec + b.durationSec;
  return needSec <= haveSec + FIT_TOLERANCE_SEC ? { fits: true } : { fits: false, needSec, haveSec };
}

/** Whether the delay leaves the footage time to show. No delay always does. */
function revealFits(t: Timeline): boolean {
  return t.revealSec === 0 || t.revealSec + REVEAL_MIN_SEC <= t.mainSec + FIT_TOLERANCE_SEC + 1e-9;
}

/** Why a copy cannot be made, as `timelineMisfit` tells it: which setting
 *  does not fit, and the text the app shows for it. */
export interface TimelineMisfit {
  kind: "reveal" | "banner" | "text";
  message: string;
}

/**
 * The reason a timeline cannot be made, or null when it can: the delay first,
 * since a banner is placed on a copy that has its picture. Like a banner that
 * does not fit, the file is skipped and the delay is never adjusted. Meant for
 * the nominal timeline.
 */
export function timelineMisfit(t: Timeline): TimelineMisfit | null {
  if (!revealFits(t)) {
    return {
      kind: "reveal",
      message: m().engine.revealMisfit(seconds(t.revealSec), seconds(REVEAL_MIN_SEC), seconds(t.mainSec)),
    };
  }
  const fit = bannerFit(t);
  if (!fit.fits) return { kind: "banner", message: bannerMisfitMessage(fit, { pauses: t.banner?.pauses ?? false }) };
  // A caption that starts at or after the copy's end would never be seen.
  const late = t.texts?.find((x) => x.startSec >= t.totalSec);
  if (late) return { kind: "text", message: m().engine.textDoesNotFit(seconds(late.startSec), seconds(t.totalSec)) };
  return null;
}

/**
 * The copy as the settings describe it, before any speed is drawn: what the
 * fit check is made on and what the preview plays. `bannerSec` is the banner
 * file's own length. The delay belongs to frame mode, so it is ignored while
 * the frame is off.
 */
export function nominalTimeline(
  footageSec: number,
  opts: {
    frame?: boolean;
    frameDelaySec?: number;
    banner?: { atSec: number; pauseVideo: boolean } | null;
    texts?: readonly TextTime[];
  },
  bannerSec: number
): Timeline {
  return planTimeline({
    revealSec: opts.frame ? (opts.frameDelaySec ?? 0) : 0,
    mainSec: footageSec,
    banner: opts.banner ? { atSec: opts.banner.atSec, durationSec: bannerSec, pauseVideo: opts.banner.pauseVideo } : null,
    texts: opts.texts,
  });
}

/**
 * Why a file is skipped, as the app says it: before Run and on its card. A
 * pausing banner is not measured by its own length (the copy grows to hold it),
 * so what it lacks is a start inside the footage, and it is told that.
 */
export function bannerMisfitMessage(fit: Extract<BannerFit, { fits: false }>, banner?: { pauses: boolean }): string {
  if (banner?.pauses) {
    return m().engine.bannerMustStartEarlier(seconds(fit.needSec), seconds(fit.haveSec));
  }
  return m().engine.bannerDoesNotFit(seconds(fit.needSec), seconds(fit.haveSec));
}
