import type { Recipe, MediaInfo } from "./types";
import type { Timeline } from "./timeline";

// What the picture graph and the sound graph both need to agree on: where the
// segments are cut, how they are labelled, which frame a pause holds, how a
// number is written and which input is the banner and which a caption.

/** Cumulative segment boundaries in seconds: [0, t1, ..., duration]. */
export function boundaries(recipe: Recipe, info: MediaInfo): number[] {
  const bounds = [0];
  let acc = 0;
  for (const seg of recipe.segments) {
    acc += seg.fraction;
    bounds.push(acc * info.durationSec);
  }
  bounds[bounds.length - 1] = info.durationSec; // guard float drift on the tail
  return bounds;
}

export const splitLabels = (prefix: string, n: number): string =>
  Array.from({ length: n }, (_, i) => `[${prefix}${i}]`).join("");

/**
 * The frame a pausing banner holds: the one at its start, but never one past
 * the last the picture has. A start that lands on or after the picture's end
 * (the pause point is the last frame, or the picture is a frame shorter than
 * the rounded start says) would otherwise ask `loop` to hold a frame that
 * does not exist, which it silently does not, and the banner would show over
 * nothing. The count is taken one under, as the speed segments and the
 * conversion to the output rate can each round the picture's end by a frame:
 * the held one is a frame earlier than the last, which no one can see.
 */
export function heldFrame(startSec: number, tl: Timeline, fps: number): number {
  const frames = Math.floor(tl.mainSec * fps + 1e-6);
  const lastSafe = frames - 2;
  return Math.max(0, Math.min(Math.round(startSec * fps), lastSafe));
}

/** A time or a count without float dust: 0.1 + 0.2 must read 0.3 in a filter. */
export const num = (x: number): string => String(Number(x.toFixed(4)));

/** The input index of the banner: after the source, the cover and the
 *  background (a blurred backdrop is made of the footage and takes none). */
export const bannerInput = (recipe: Recipe): number =>
  1 + (recipe.firstFrame.mode === "photo" ? 1 : 0) + (recipe.frame?.background !== undefined ? 1 : 0);

/** The input index of the `k`-th caption: after the banner (which only takes
 *  one when there is one), in the order the captions are given. */
export const textInput = (recipe: Recipe, k: number): number =>
  bannerInput(recipe) + (recipe.banner ? 1 : 0) + k;
