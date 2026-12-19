// Frame mode's blurred backdrops: the copy's own footage, blurred, under the
// frame instead of a nature picture. The numbers live here, for the graph, the
// sampler and the preview alike.

import { num } from "./graphCommon";
import type { FrameBlur } from "./types";

/** The blur is done on a picture this many times smaller than the canvas and
 *  scaled back up: cheap, and smoother than a wide blur at full size. */
export const BACKDROP_DOWNSCALE = 8;

/** The range a copy's blur is drawn from, as the Gaussian's sigma in OUTPUT
 *  pixels at the full canvas size: 5..7 at the eighth size it is done at. */
export const BACKDROP_SIGMA_MIN = 40;
export const BACKDROP_SIGMA_MAX = 56;

/** The backdrop is darkened a little, so the sharp footage stands out from it:
 *  undarkened, a bright clip's edge (snow, sky) melts into its own blur. Every
 *  channel is scaled by this, as CSS `brightness()` scales it. */
export const BACKDROP_BRIGHTNESS = 0.85;

/** The size the blur is done at: an eighth of the canvas, on even numbers. */
export function backdropSize(canvas: { w: number; h: number }): { w: number; h: number } {
  const even = (v: number): number => 2 * Math.round(v / 2);
  return { w: even(canvas.w / BACKDROP_DOWNSCALE), h: even(canvas.h / BACKDROP_DOWNSCALE) };
}

/**
 * The backdrop's line of the graph: `from` (the processed footage at the
 * output rate, so mirror and colour are in it) covers the canvas, blurred and
 * darkened, as `to`. The cover is fitted at the small size directly; the
 * picture is blurred there and scaled up. `firstFrame` keeps frame 0 alone,
 * blurs it once and holds it for as long as the overlay asks.
 */
export function backdropLine(
  blur: FrameBlur,
  canvas: { w: number; h: number },
  fps: number,
  from: string,
  to: string
): string {
  const small = backdropSize(canvas);
  const k = num(BACKDROP_BRIGHTNESS);
  const blurred = [
    `scale=${small.w}:${small.h}:force_original_aspect_ratio=increase:force_divisible_by=2`,
    `crop=${small.w}:${small.h}`,
    `gblur=sigma=${num(blur.sigma / BACKDROP_DOWNSCALE)}`,
    // Every channel scaled about black, as CSS brightness() scales R, G and B.
    `lutyuv=y=16+(val-16)*${k}:u=128+(val-128)*${k}:v=128+(val-128)*${k}`,
    `scale=${canvas.w}:${canvas.h}`,
    "setsar=1",
    "format=yuv420p",
  ].join(",");
  const chain =
    blur.source === "firstFrame"
      ? `trim=end_frame=1,${blurred},loop=loop=-1:size=1,setpts=N/(${fps}*TB),fps=${fps}`
      : blurred;
  return `[${from}]${chain}[${to}]`;
}
