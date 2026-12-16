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
}

export function planTimeline(x: {
  revealSec: number;
  mainSec: number;
  banner: { atSec: number; durationSec: number; pauseVideo: boolean } | null;
}): Timeline {
  const banner = x.banner
    ? { startSec: x.banner.atSec, durationSec: x.banner.durationSec, pauses: x.banner.pauseVideo }
    : null;
  return {
    revealSec: x.revealSec,
    mainSec: x.mainSec,
    banner,
    totalSec: x.mainSec + (banner?.pauses ? banner.durationSec : 0),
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
  kind: "reveal" | "banner";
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
      message: `Видео не успеет появиться: после задержки ${seconds(t.revealSec)} должна остаться хотя бы ${seconds(REVEAL_MIN_SEC)}, а ролик длится ${seconds(t.mainSec)}.`,
    };
  }
  const fit = bannerFit(t);
  if (!fit.fits) return { kind: "banner", message: bannerMisfitMessage(fit, { pauses: t.banner?.pauses ?? false }) };
  return null;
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

/** A stretch of the footage's own time that a read of the copy would not see
 *  the footage in. */
interface Covered {
  lo: number;
  hi: number;
}

/** Sorted and joined where they touch, so lengths add up. */
function merged(ws: Covered[]): Covered[] {
  const out: Covered[] = [];
  for (const w of [...ws].sort((x, y) => x.lo - y.lo)) {
    const last = out[out.length - 1];
    if (last && w.lo <= last.hi) last.hi = Math.max(last.hi, w.hi);
    else out.push({ ...w });
  }
  return out;
}

const freeOf = (ws: Covered[], mainSec: number): number => mainSec - ws.reduce((sum, w) => sum + (w.hi - w.lo), 0);

/**
 * Where the finished copy does not show the footage as it is, on the footage's
 * clock: the hidden stretch of a delay (it is background only, and the fade
 * after it is partly so) and, padded, a plain banner (it lies over the picture;
 * a pausing one holds the picture and covers nothing). When the two together
 * leave nothing, only the hidden stretch is kept: a moment under the banner
 * still shows the footage, one under the background does not.
 */
function coveredOf(t: Timeline): Covered[] {
  const hidden: Covered[] = t.revealSec > 0 ? [{ lo: 0, hi: Math.min(t.mainSec, t.revealSec + FRAME_FADE_SEC) }] : [];
  const b = t.banner;
  const over: Covered[] =
    b && !b.pauses
      ? [
          {
            lo: Math.min(t.mainSec, Math.max(0, b.startSec - BANNER_WINDOW_PAD_SEC)),
            hi: Math.min(t.mainSec, Math.max(0, b.startSec + b.durationSec + BANNER_WINDOW_PAD_SEC)),
          },
        ]
      : [];
  const both = merged([...hidden, ...over]);
  return hidden.length > 0 && freeOf(both, t.mainSec) <= 0 ? hidden : both;
}

/**
 * Footage moments away from what a read would not see the footage in (see
 * `coveredOf`): the same number of evenly spaced moments, over the stretches
 * of the footage that nothing covers. Undefined when none of the default
 * moments would be read in a covered stretch (nothing to move), or when
 * everything is covered.
 *
 * Whether to move is decided on the NOMINAL copy (speed 1), the same for every
 * copy of a batch: the copies are compared with each other, and two read at
 * different places (one moved off the banner, the other not) would be compared
 * on different pictures. Where the moments then go is each copy's own, since
 * its speeds put the banner at another stretch of its footage.
 */
function clearOfCovered(recipe: Recipe, info: MediaInfo, t: Timeline, nominal: Timeline, count: number): SampleMoments | undefined {
  if (t.mainSec <= 0 || nominal.mainSec <= 0) return undefined;
  const wanted = coveredOf(nominal);
  const hit = Array.from({ length: count }, (_, i) => (nominal.mainSec * (i + 0.5)) / count).some((m) =>
    wanted.some((w) => m >= w.lo && m < w.hi)
  );
  if (!hit || freeOf(wanted, nominal.mainSec) <= 0) return undefined;
  const own = coveredOf(t);
  const free = freeOf(own, t.mainSec);
  if (free <= 0) return undefined;
  const spans = playedSpans(recipe, info);
  const mains = Array.from({ length: count }, (_, i) => {
    let m = (free * (i + 0.5)) / count;
    for (const w of own) {
      if (m < w.lo) break;
      m += w.hi - w.lo;
    }
    return m;
  });
  return { copySec: mains.map((m) => copyTimeOf(t, m)), sourceSec: mains.map((m) => sourceMomentOf(spans, m)) };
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
 * A pause moves the copy's moments: `count` evenly spaced footage fractions,
 * each placed through it. A banner that does not pause is laid over the
 * picture, and a moment read under it compares the banner with the source: a
 * big opaque one made every copy look far from its source and sent it to be
 * rendered again. The same goes for the seconds a delay hides, where the copy
 * shows the background alone. Moments that would fall there go to the footage
 * that is clear, and the source is read at the footage moments they show.
 */
export function sampleMoments(recipe: Recipe, info: MediaInfo, count: number): SampleMoments | undefined {
  const t = recipeTimeline(recipe, info);
  const clear = clearOfCovered(recipe, info, t, nominalOf(recipe, info), count);
  if (clear) return clear;
  if (t.revealSec === 0 && !t.banner?.pauses) return undefined;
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
    revealSec: opts.frame ? (opts.frameDelaySec ?? 0) : 0,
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
