import { clampCardMiddle, type Point, type Size } from "../../core/bannerPlace";

/** A press that moves less than this is a click, not a drag. */
export const DRAG_SLOP_PX = 3;
/** How close, in screen pixels, a card's middle comes to a middle line of the
 *  frame before it sticks to it. */
export const SNAP_PX = 8;

export interface MoveResult {
  /** The card's middle in fractions of the frame: what is stored. */
  at: Point;
  /** Which of the frame's middle lines the card is held on. */
  guide: { x: boolean; y: boolean };
}

/**
 * The card's middle after the pointer has travelled `delta` screen pixels from
 * where the drag began. Always counted from the start, and what comes back is
 * the clamped middle, so a pointer that has gone past the edge and returns
 * moves the card at once. `k` is the stage's scale: the one place the screen's
 * pixels become the frame's.
 */
export function dragMiddle(a: { out: Size; card: Size; startMid: Point; delta: Point; k: number }): MoveResult {
  const { out, k } = a;
  const mid = clampCardMiddle(out, a.card, { x: a.startMid.x + a.delta.x / k, y: a.startMid.y + a.delta.y / k });
  const snap = (v: number, frame: number): boolean => Math.abs(v - frame / 2) * k < SNAP_PX;
  const guide = { x: snap(mid.x, out.w), y: snap(mid.y, out.h) };
  return {
    at: { x: (guide.x ? out.w / 2 : mid.x) / out.w, y: (guide.y ? out.h / 2 : mid.y) / out.h },
    guide,
  };
}

/** The size after a corner has been pulled: the start size times how far the
 *  pointer is from the card's middle now against where it began. All points in
 *  one unit (screen pixels). */
export function dragSize(a: { startSize: number; min: number; max: number; centre: Point; from: Point; to: Point }): number {
  const before = Math.hypot(a.from.x - a.centre.x, a.from.y - a.centre.y);
  if (before < 1) return a.startSize;
  const now = Math.hypot(a.to.x - a.centre.x, a.to.y - a.centre.y);
  return Math.min(a.max, Math.max(a.min, (a.startSize * now) / before));
}

/** A key's step: `step` is a share of the frame on each axis. Returns the
 *  card's new middle in fractions of the frame. */
export function nudgeMiddle(out: Size, card: Size, mid: Point, step: Point): Point {
  const next = clampCardMiddle(out, card, { x: mid.x + step.x * out.w, y: mid.y + step.y * out.h });
  return { x: next.x / out.w, y: next.y / out.h };
}

/** Plus and minus: 5% of the fitted banner, which the slider shows as 5%. */
export function nudgeSize(size: number, dir: 1 | -1, min: number, max: number): number {
  return Math.min(max, Math.max(min, size + dir * 0.05));
}
