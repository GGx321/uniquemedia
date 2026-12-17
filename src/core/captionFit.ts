import { footageClockOf, planTimeline, type Timeline } from "./timeline";
import type { ResolvedCopyOptions, TextLayer } from "./types";

/*
 * Captions against the drawn speeds. A caption's time is given on the nominal
 * copy (speed 1), while the real one comes out a few percent shorter or longer:
 * what was set at the end would fall off it or stop before it.
 */

/** How long a caption is kept on screen at least, if it was asked for that long. */
const MIN_SHOWN_SEC = 1;
/** Closer to the end than this is the end: the length is shown rounded. */
const END_TOLERANCE_SEC = 0.05;

/** The copy the options describe, at speed 1. */
export function nominalOf(opts: Pick<ResolvedCopyOptions, "banner" | "frame" | "texts">, footageSec: number): Timeline {
  const b = opts.banner;
  return planTimeline({
    revealSec: opts.frame?.delaySec ?? 0,
    mainSec: footageSec,
    banner: b ? { atSec: b.atSec, durationSec: b.info.durationSec, pauseVideo: b.pauseVideo } : null,
    texts: opts.texts,
  });
}

/** A caption told to end where the nominal copy ends runs to the end of the
 *  real one, whatever its length. */
export function openEnds(texts: readonly TextLayer[], nominal: Timeline): TextLayer[] {
  return texts.map((t) =>
    t.toSec !== null && t.toSec >= nominal.totalSec - END_TOLERANCE_SEC ? { ...t, toSec: null } : t
  );
}

/** How much footage the copy needs, on the footage's clock, for every caption
 *  to be seen: a second of it, or all of it when it was meant to be shorter. */
export function captionsNeedSec(nominal: Timeline): number {
  return (nominal.texts ?? []).reduce((need, t) => {
    if (t.startSec <= 0) return need;
    return Math.max(need, footageClockOf(nominal, Math.min(t.startSec + MIN_SHOWN_SEC, t.endSec)));
  }, 0);
}
