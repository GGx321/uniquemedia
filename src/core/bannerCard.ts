import type { PictureBox } from "./types";

/** A pixel counts as part of the card from this alpha up (of 255): soft edges
 *  and a faint glow stay out, a solid card is far above it. */
export const CARD_ALPHA = 32;

/** A pixel belongs to the card when it shows in at least this share of the
 *  frames that show anything: enough to leave out a card's way in, and little
 *  enough to keep a card that is there for a fifth of the time beside a logo. */
const CARD_SHARE = 1 / 10;

/**
 * The visible card of a banner, from its alpha channel: `frames` is
 * consecutive gray frames of `w` x `h`, one byte a pixel.
 *
 * A pixel is the card's when it is visible in at least a tenth of the frames
 * that show anything, so a burst of confetti or a card flying in does not blow
 * the box up. When nothing stays that long (something is always moving), the
 * box is that of everything ever visible. Null when nothing is visible at all.
 */
export function cardBoxOfAlpha(frames: Uint8Array, w: number, h: number): PictureBox | null {
  const size = w * h;
  const count = Math.floor(frames.length / size);
  const seen = new Uint32Array(size);
  let shown = 0;
  for (let f = 0; f < count; f++) {
    let any = false;
    for (let i = 0, at = f * size; i < size; i++) {
      if (frames[at + i] >= CARD_ALPHA) {
        seen[i]++;
        any = true;
      }
    }
    if (any) shown++;
  }
  if (shown === 0) return null;
  const need = Math.ceil(shown * CARD_SHARE);
  return boxOf(seen, w, h, need) ?? boxOf(seen, w, h, 1);
}

/** The bounding box of the pixels seen at least `need` times, or null. */
function boxOf(seen: Uint32Array, w: number, h: number, need: number): PictureBox | null {
  let x0 = w, y0 = h, x1 = -1, y1 = -1;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (seen[y * w + x] < need) continue;
      if (x < x0) x0 = x;
      if (x > x1) x1 = x;
      if (y < y0) y0 = y;
      if (y > y1) y1 = y;
    }
  }
  if (x1 < 0) return null;
  return { x: x0 / w, y: y0 / h, w: (x1 + 1 - x0) / w, h: (y1 + 1 - y0) / h };
}
