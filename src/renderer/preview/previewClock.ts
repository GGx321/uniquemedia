/*
 * The player's clock logic, free of the DOM so it can be tested: the virtual
 * clock is the truth, a <video> is only made to agree with it.
 */

/** How far a playing video may stray from the clock before it is seeked back.
 *  Seeking stutters, so small drift is left alone. */
export const DRIFT_SEC = 0.15;
/** A paused video is put on its exact moment when it is further off than this
 *  (about half a frame): a frame-accurate scrub, no needless decode. */
export const PAUSED_EPS_SEC = 0.02;
/** A stall longer than this is waited out no more: the clock goes on. */
export const MAX_STALL_SEC = 4;

const HAVE_FUTURE_DATA = 3;

/** What a media element reports. */
export interface MediaView {
  currentTime: number;
  paused: boolean;
  seeking: boolean;
  readyState: number;
}

/** What the timeline says the element should be doing. */
export interface MediaWant {
  /** The element's own time that is on screen. */
  sec: number;
  /** Whether it runs, rather than stands on `sec`. */
  running: boolean;
}

export interface SyncStep {
  seekTo: number | null;
  action: "play" | "pause" | null;
}

/** The least that brings the element to `want`; null fields mean "leave it". */
export function planSync(want: MediaWant, playing: boolean, v: MediaView): SyncStep {
  const drift = Math.abs(v.currentTime - want.sec);
  if (!(playing && want.running)) {
    return { seekTo: drift > PAUSED_EPS_SEC ? want.sec : null, action: v.paused ? null : "pause" };
  }
  if (v.paused) return { seekTo: drift > PAUSED_EPS_SEC ? want.sec : null, action: "play" };
  return { seekTo: drift > DRIFT_SEC ? want.sec : null, action: null };
}

/** An element that should be running but has nothing to show yet. The clock
 *  waits for it instead of leaving it behind. */
export function isStalled(want: MediaWant, playing: boolean, v: MediaView): boolean {
  return playing && want.running && (v.seeking || v.readyState < HAVE_FUTURE_DATA);
}

/** The clock after `dtSec`, and whether it has reached the end. */
export function advance(t: number, dtSec: number, endSec: number): { t: number; ended: boolean } {
  const next = Math.min(endSec, t + Math.max(0, dtSec));
  return { t: next, ended: next >= endSec };
}
