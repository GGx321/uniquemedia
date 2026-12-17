import {
  FRAME_FADE_SEC,
  copyTimeOf,
  footageSec,
  nominalTimeline,
  recipeTimeline,
  type Timeline,
} from "./timeline";
import type { MediaInfo, Recipe } from "./types";

// Where to read a finished copy and its source for the distance check, so the
// two are compared at the same moments of the footage. Reads the timeline;
// moved out of `timeline.ts` unchanged.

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

/** A moment of the copy brought back to the footage's own clock: a pausing
 *  banner holds the footage, so what is shown during the hold is the frame at
 *  its start, and what follows is the footage's own time less the hold. */
function footageClockOf(t: Timeline, copySec: number): number {
  const b = t.banner;
  if (!b?.pauses) return copySec;
  if (copySec <= b.startSec) return copySec;
  return copySec < b.startSec + b.durationSec ? b.startSec : copySec - b.durationSec;
}

/** Where each caption lies over the footage, on the footage's clock and
 *  padded like a plain banner. A caption that lies wholly in a hold covers no
 *  footage of its own and is left out. */
function textsCovered(t: Timeline): Covered[] {
  const out: Covered[] = [];
  for (const x of t.texts ?? []) {
    const from = footageClockOf(t, x.startSec);
    const to = footageClockOf(t, x.endSec);
    if (to <= from) continue;
    out.push({
      lo: Math.min(t.mainSec, Math.max(0, from - BANNER_WINDOW_PAD_SEC)),
      hi: Math.min(t.mainSec, Math.max(0, to + BANNER_WINDOW_PAD_SEC)),
    });
  }
  return out;
}

/**
 * Where the finished copy does not show the footage as it is, on the footage's
 * clock: the hidden stretch of a delay (it is background only, and the fade
 * after it is partly so), and, padded, a caption and a plain banner (they lie
 * over the picture; a pausing banner holds the picture and covers nothing).
 * When everything together leaves nothing, the captions are dropped first and
 * then the banner, keeping the hidden stretch: a moment under the banner still
 * shows the footage, one under the background does not.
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
  const withTexts = merged([...hidden, ...textsCovered(t), ...over]);
  if (freeOf(withTexts, t.mainSec) > 0) return withTexts;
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
    {
      frame: recipe.frame !== undefined,
      frameDelaySec: recipe.frame?.delaySec,
      banner: b ? { atSec: b.atSec, pauseVideo: b.pauseVideo } : null,
      texts: recipe.texts,
    },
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
