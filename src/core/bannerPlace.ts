import { MAX_BANNER_SIZE } from "./limits";
import type { BannerOptions, PictureBox } from "./types";

/**
 * Where a banner lands in the frame. Pure, and shared by the ffmpeg graph and
 * the live preview, so the two cannot disagree about where the card is.
 *
 * Size and place are about the visible card, not the file's canvas: a green
 * screen clip is often a full 9:16 picture whose card takes only its middle.
 */

/** The whole picture, for a banner whose card is not known (or is all of it). */
export const WHOLE_PICTURE: PictureBox = { x: 0, y: 0, w: 1, h: 1 };

/** True when the banner is not fitted and centred as it always was. A banner
 *  that is not moved keeps the arguments the render had before this existed. */
export function isBannerMoved(b: Pick<BannerOptions, "size" | "at">): boolean {
  return (b.size !== undefined && b.size !== 1) || (b.at !== undefined && b.at !== null);
}

export interface Size { w: number; h: number }
export interface Point { x: number; y: number }

export interface BannerPlacement {
  /** The whole banner picture in the frame, output pixels, even size. */
  w: number; h: number;
  /** Its offset from the centred position, even numbers. */
  dx: number; dy: number;
  /** The card as it lands: x, y, w, h in output pixels, frame's top left = 0,0. */
  card: { x: number; y: number; w: number; h: number };
}

/** The picture contained in the frame, as `force_original_aspect_ratio=decrease` does. */
function contained(out: Size, picture: Size): Size {
  const k = Math.min(out.w / picture.w, out.h / picture.h);
  return { w: picture.w * k, h: picture.h * k };
}

/** Largest `size` at which the card still fits the frame on both axes, never
 *  above MAX_BANNER_SIZE. At size 1 the card always fits, so never below 1. */
export function maxBannerSize(out: Size, picture: Size, box: PictureBox): number {
  const fit = contained(out, picture);
  const byWidth = box.w > 0 ? out.w / (box.w * fit.w) : MAX_BANNER_SIZE;
  const byHeight = box.h > 0 ? out.h / (box.h * fit.h) : MAX_BANNER_SIZE;
  return Math.max(1, Math.min(MAX_BANNER_SIZE, byWidth, byHeight));
}

/** The nearest even size, never below 2. Shared with the captions' placing. */
export const evenNearest = (n: number): number => Math.max(2, 2 * Math.round(n / 2));

/**
 * One axis. `whole` is the picture's size on it, `from`/`len` the card's start
 * and length as fractions of the picture, `want` where the card's middle should
 * go. Returns the even offset from the centred picture, with the card kept
 * inside `frame` (rounded in so that even steps never push it out). A card as
 * long as the frame leaves no room between the two ends: it is centred, or the
 * wanted middle would push it out.
 */
export function axis(frame: number, whole: number, from: number, len: number, want: number): number {
  const centred = (frame - whole) / 2;
  const cardStart = from * whole;
  const cardLen = len * whole;
  // Offset that puts the card's middle on `middle`, then the range that keeps it inside.
  const offsetFor = (middle: number): number => 2 * Math.round((middle - cardLen / 2 - cardStart - centred) / 2);
  const lo = Math.ceil((-centred - cardStart) / 2) * 2;
  const hi = Math.floor((frame - cardLen - centred - cardStart) / 2) * 2;
  return lo > hi ? offsetFor(frame / 2) : Math.min(hi, Math.max(lo, offsetFor(want)));
}

export function placeBanner(out: Size, picture: Size, box: PictureBox, b: Pick<BannerOptions, "size" | "at">): BannerPlacement {
  const size = Math.min(b.size ?? 1, maxBannerSize(out, picture, box));
  const fit = contained(out, picture);
  const w = evenNearest(fit.w * size);
  const h = evenNearest(fit.h * size);
  // Without a place: the middle the card has at size 1, so that a size alone
  // does not drag a card that sits low in its picture towards the centre.
  const wantX = b.at ? b.at.x * out.w : (out.w - fit.w) / 2 + (box.x + box.w / 2) * fit.w;
  const wantY = b.at ? b.at.y * out.h : (out.h - fit.h) / 2 + (box.y + box.h / 2) * fit.h;
  const dx = axis(out.w, w, box.x, box.w, wantX);
  const dy = axis(out.h, h, box.y, box.h, wantY);
  return {
    w, h, dx, dy,
    card: {
      x: Math.round((out.w - w) / 2 + dx + box.x * w),
      y: Math.round((out.h - h) / 2 + dy + box.y * h),
      w: Math.round(box.w * w),
      h: Math.round(box.h * h),
    },
  };
}

/** Keeps the middle of a card of size `card` where the whole card is inside
 *  the frame; a card wider than the frame has its middle on the frame's. */
export function clampCardMiddle(out: Size, card: Size, mid: Point): Point {
  const one = (frame: number, len: number, at: number): number =>
    len >= frame ? frame / 2 : Math.min(frame - len / 2, Math.max(len / 2, at));
  return { x: one(out.w, card.w, mid.x), y: one(out.h, card.h, mid.y) };
}
