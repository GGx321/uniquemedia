import type { MediaInfo, Recipe } from "./types";

/** How long the footage takes to fade in after the frame mode's delay. */
export const FRAME_FADE_SEC = 0.8;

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

/** A banner that ends this far past the footage still counts as fitting: a
 *  frame or two of the banner's tail is not worth refusing a file for. */
const FIT_TOLERANCE_SEC = 0.05;

/**
 * Everything that says where a moment of the finished copy comes from: the
 * graph, the fit check, the verification samples, the progress bar and the
 * preview all read this one description, so none of them can disagree about
 * where the footage is.
 */
export interface Timeline {
  /** Frame mode's delay: the background alone, before the footage. 0 without. */
  introSec: number;
  /** The footage's length in the copy, after the speed segments. */
  mainSec: number;
  banner: { startSec: number; durationSec: number; pauses: boolean } | null;
  /** intro + main + (a pausing banner's length). */
  totalSec: number;
}

export function planTimeline(x: {
  introSec: number;
  mainSec: number;
  banner: { atSec: number; durationSec: number; pauseVideo: boolean } | null;
}): Timeline {
  const banner = x.banner
    ? { startSec: x.banner.atSec, durationSec: x.banner.durationSec, pauses: x.banner.pauseVideo }
    : null;
  return {
    introSec: x.introSec,
    mainSec: x.mainSec,
    banner,
    totalSec: x.introSec + x.mainSec + (banner?.pauses ? banner.durationSec : 0),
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
    introSec: recipe.frame?.delaySec ?? 0,
    mainSec: mainSecOf(recipe, info),
    banner: b ? { atSec: b.atSec, durationSec: b.info.durationSec, pauseVideo: b.pauseVideo } : null,
  });
}

/**
 * The length a recipe's copy has, for what is measured against it (the size
 * cap, the progress bar). A recipe that neither delays nor pauses keeps the
 * source's own duration, as it always did: the segments' speeds move the real
 * length by a fraction of a second, and the number they were tuned with is the
 * one that stays.
 */
export function copyLengthSec(recipe: Recipe, info: MediaInfo): number {
  const t = recipeTimeline(recipe, info);
  return t.introSec > 0 || t.banner?.pauses ? t.totalSec : info.durationSec;
}

/** Where the footage's moment `mainSec` lands in the copy. The frame at the
 *  pause point itself is the held one and stays at the pause's start. */
export function copyTimeOf(t: Timeline, mainSec: number): number {
  const at = t.introSec + mainSec;
  return t.banner?.pauses && at > t.banner.startSec ? at + t.banner.durationSec : at;
}

/** What a player shows at one moment of the copy. */
export interface TimelineState {
  /** The footage's own time on screen; null before it has started. */
  mainSec: number | null;
  mainOpacity: number;
  /** False while held by a pause and before the footage starts. */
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
  if (running < t.introSec) {
    return { mainSec: null, mainOpacity: 0, mainRunning: false, bannerSec };
  }
  const mainSec = Math.min(t.mainSec, running - t.introSec);
  return {
    mainSec,
    mainOpacity: t.introSec > 0 ? Math.min(1, mainSec / FRAME_FADE_SEC) : 1,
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
  const haveSec = t.introSec + t.mainSec;
  if (b.pauses) return b.startSec < haveSec ? { fits: true } : { fits: false, needSec: b.startSec, haveSec };
  const needSec = b.startSec + b.durationSec;
  return needSec <= haveSec + FIT_TOLERANCE_SEC ? { fits: true } : { fits: false, needSec, haveSec };
}

/** What `sampleMoments` hands the verification: where to read the finished copy
 *  and, when it differs from the default, where to read the source. */
export interface SampleMoments {
  /** Seconds into the finished copy. */
  copySec: number[];
  /** Seconds into the source of the SAME footage moments, when they are not the
   *  default fractions of the footage. Absent: read the source as always. */
  sourceSec?: number[];
}

/** A banner's window is not read to the frame: its start is snapped to a frame,
 *  and a seek lands a frame or so off. */
const BANNER_WINDOW_PAD_SEC = 0.1;

/** The stretches of the source the segments play, as they play: where each runs
 *  in the source, how fast, and where it starts in the footage's own time in
 *  the copy. The cut is the one `mainSecOf` measures. */
function playedSpans(recipe: Recipe, info: MediaInfo): { from: number; len: number; speed: number; at: number }[] {
  const picture = footageSec(info);
  let from = 0;
  let at = 0;
  return recipe.segments.map((seg) => {
    const start = from * info.durationSec;
    from += seg.fraction;
    const len = Math.min(seg.fraction * info.durationSec, Math.max(0, picture - start));
    const span = { from: start, len, speed: seg.speed, at };
    at += len / seg.speed;
    return span;
  });
}

/** The source moment that plays `mainSec` into the footage's own time in the copy. */
function sourceMomentOf(spans: ReturnType<typeof playedSpans>, mainSec: number): number {
  for (const sp of spans) {
    if (mainSec < sp.at + sp.len / sp.speed) return sp.from + (mainSec - sp.at) * sp.speed;
  }
  const last = spans[spans.length - 1];
  return last.from + last.len;
}

/** The stretch of a copy's footage (its own time) a plain banner covers, padded,
 *  and what is left outside it. */
function bannerWindow(t: Timeline, b: NonNullable<Timeline["banner"]>): { lo: number; hi: number; free: number } {
  const lo = Math.min(t.mainSec, Math.max(0, b.startSec - t.introSec - BANNER_WINDOW_PAD_SEC));
  const hi = Math.min(t.mainSec, Math.max(0, b.startSec + b.durationSec - t.introSec + BANNER_WINDOW_PAD_SEC));
  return { lo, hi, free: lo + (t.mainSec - hi) };
}

/**
 * Footage moments away from a banner that does not pause: the same number of
 * evenly spaced moments, over the stretches of the footage that no banner
 * covers. Undefined when none of the default moments would be read under the
 * banner (nothing to move), or when the banner covers everything.
 *
 * Whether to move is decided on the NOMINAL copy (speed 1), the same for every
 * copy of a batch: the copies are compared with each other, and two read at
 * different places (one moved off the banner, the other not) would be compared
 * on different pictures. Where the moments then go is each copy's own, since
 * its speeds put the banner at another stretch of its footage.
 */
function clearOfBanner(recipe: Recipe, info: MediaInfo, t: Timeline, nominal: Timeline, count: number): SampleMoments | undefined {
  const b = t.banner;
  const nb = nominal.banner;
  if (!b || !nb || b.pauses || t.mainSec <= 0 || nominal.mainSec <= 0) return undefined;
  const wanted = bannerWindow(nominal, nb);
  const covered = Array.from({ length: count }, (_, i) => (nominal.mainSec * (i + 0.5)) / count).some((m) => m >= wanted.lo && m < wanted.hi);
  if (!covered || wanted.free <= 0) return undefined;
  const { lo, hi, free } = bannerWindow(t, b);
  if (free <= 0) return undefined;
  const spans = playedSpans(recipe, info);
  const mains = Array.from({ length: count }, (_, i) => {
    const q = (free * (i + 0.5)) / count;
    return q < lo ? q : hi + (q - lo);
  });
  return { copySec: mains.map((m) => t.introSec + m), sourceSec: mains.map((m) => sourceMomentOf(spans, m)) };
}

/** The recipe's copy before any speed is drawn: the same for every copy of a batch. */
function nominalOf(recipe: Recipe, info: MediaInfo): Timeline {
  const b = recipe.banner;
  return nominalTimeline(
    footageSec(info),
    { frame: recipe.frame !== undefined, frameDelaySec: recipe.frame?.delaySec, banner: b ? { atSec: b.atSec, pauseVideo: b.pauseVideo } : null },
    b?.info.durationSec ?? 0
  );
}

/**
 * Where to read a finished copy, and its source, so that the two are compared
 * at the same moments of the FOOTAGE. Undefined when nothing moves them, and
 * both are read at fractions of their own length as they always were.
 *
 * A delay and a pause move the copy's moments: `count` evenly spaced footage
 * fractions, each placed through them. A banner that does not pause is laid
 * over the picture, and a moment read under it compares the banner with the
 * source: a big opaque one made every copy look far from its source and sent
 * it to be rendered again. Moments that would fall under it go to the footage
 * that is clear of it, and the source is read at the footage moments they
 * show.
 */
export function sampleMoments(recipe: Recipe, info: MediaInfo, count: number): SampleMoments | undefined {
  const t = recipeTimeline(recipe, info);
  const clear = clearOfBanner(recipe, info, t, nominalOf(recipe, info), count);
  if (clear) return clear;
  if (t.introSec === 0 && !t.banner?.pauses) return undefined;
  return { copySec: Array.from({ length: count }, (_, i) => copyTimeOf(t, (t.mainSec * (i + 0.5)) / count)) };
}

/**
 * The copy as the settings describe it, before any speed is drawn: what the
 * fit check is made on and what the preview plays. `bannerSec` is the banner
 * file's own length. The delay belongs to frame mode, so it is ignored while
 * the frame is off.
 */
export function nominalTimeline(
  footageSec: number,
  opts: { frame?: boolean; frameDelaySec?: number; banner?: { atSec: number; pauseVideo: boolean } | null },
  bannerSec: number
): Timeline {
  return planTimeline({
    introSec: opts.frame ? (opts.frameDelaySec ?? 0) : 0,
    mainSec: footageSec,
    banner: opts.banner ? { atSec: opts.banner.atSec, durationSec: bannerSec, pauseVideo: opts.banner.pauseVideo } : null,
  });
}

const seconds = (n: number): string => `${String(Math.round(n * 10) / 10).replace(".", ",")} с`;

/**
 * Why a file is skipped, as the app says it: before Run and on its card. A
 * pausing banner is not measured by its own length (the copy grows to hold it),
 * so what it lacks is a start inside the footage, and it is told that.
 */
export function bannerMisfitMessage(fit: Extract<BannerFit, { fits: false }>, banner?: { pauses: boolean }): string {
  if (banner?.pauses) {
    return `Баннер должен начаться раньше конца ролика: старт на ${seconds(fit.needSec)}, а ролик длится ${seconds(fit.haveSec)}.`;
  }
  return `Баннер не помещается: нужно ${seconds(fit.needSec)}, а ролик длится ${seconds(fit.haveSec)}.`;
}
