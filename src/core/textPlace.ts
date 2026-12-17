import { axis, evenNearest, type Point, type Size } from "./bannerPlace";

/**
 * Where a caption lands in the frame. Pure, and shared by the ffmpeg graph and
 * the live preview, so the two cannot disagree about where the picture is.
 *
 * The window draws a caption for a frame whose shorter side is `TEXT_REF_SIDE`
 * pixels, so the same picture is scaled by the frame's shorter side over it.
 */
export const TEXT_REF_SIDE = 2160;

/** A caption takes at most this share of the frame on an axis, so that one
 *  shrunk to fit does not touch the edges. */
export const TEXT_FRAME_SHARE = 0.96;

export interface TextPlacement {
  /** The caption's picture in the frame, output pixels, even size. */
  w: number;
  h: number;
  /** Its offset from the centred position, even numbers. */
  dx: number;
  dy: number;
  /** Where the picture lands: x, y, w, h in output pixels, the frame's top left = 0,0. */
  card: { x: number; y: number; w: number; h: number };
}

/** The largest even size not above `n`. */
const evenBelow = (n: number): number => 2 * Math.floor(n / 2);

/**
 * `picture` is the caption's own pixels, `at` where its middle should go as
 * fractions of the frame. A picture that would not fit the frame on an axis is
 * made smaller on both, never cropped; the whole of it stays inside the frame.
 */
export function placeText(out: Size, picture: Size, at: Point): TextPlacement {
  const fits = (frame: number, side: number): number => (frame * TEXT_FRAME_SHARE) / side;
  const k = Math.min(Math.min(out.w, out.h) / TEXT_REF_SIDE, fits(out.w, picture.w), fits(out.h, picture.h));
  // Rounding to even can reach past the frame by a pixel; the frame is even too.
  const w = Math.min(evenNearest(picture.w * k), evenBelow(out.w));
  const h = Math.min(evenNearest(picture.h * k), evenBelow(out.h));
  const dx = axis(out.w, w, 0, 1, at.x * out.w);
  const dy = axis(out.h, h, 0, 1, at.y * out.h);
  return { w, h, dx, dy, card: { x: Math.round((out.w - w) / 2 + dx), y: Math.round((out.h - h) / 2 + dy), w, h } };
}
