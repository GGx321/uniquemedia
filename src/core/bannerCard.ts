import type { PictureBox } from "./types";

/** A pixel counts as part of the card from this alpha up (of 255): soft edges
 *  and a faint glow stay out, a solid card is far above it. */
export const CARD_ALPHA = 32;

/** A frame shows the card when it has at least this share of what a full one
 *  has. The full one is the 90th percentile: a short burst over the whole
 *  picture is not what the card is measured by. */
const FULL_SHARE = 1 / 2;
const FULL_PERCENTILE = 0.9;

/** A pixel belongs to the card when it shows in at least this share of the
 *  frames that show the card. */
const CARD_SHARE = 1 / 4;

/**
 * The visible card of a banner, from its alpha channel: `frames` is
 * consecutive gray frames of `w` x `h`, one byte a pixel.
 *
 * Only the frames that show the card are asked, and a pixel is the card's when
 * it is visible in a quarter of them. So the way a card slides in by, or a
 * burst of confetti, does not widen the box, and a card that comes for a moment
 * beside a logo that stays is not missed. When nothing stays that long
 * (something is always moving), the box is that of everything ever visible.
 * Null when nothing is visible at all.
 */
export function cardBoxOfAlpha(frames: Uint8Array, w: number, h: number): PictureBox | null {
  const size = w * h;
  const count = Math.floor(frames.length / size);
  const areas = Array.from({ length: count }, (_, f) => {
    let area = 0;
    for (let i = f * size; i < (f + 1) * size; i++) if (frames[i] >= CARD_ALPHA) area++;
    return area;
  });
  const shown = areas.filter((a) => a > 0).sort((a, b) => a - b);
  if (shown.length === 0) return null;
  const full = shown[Math.min(shown.length - 1, Math.floor(shown.length * FULL_PERCENTILE))];

  const inCard = new Uint32Array(size);
  const ever = new Uint32Array(size);
  let cards = 0;
  areas.forEach((area, f) => {
    const isCard = area >= full * FULL_SHARE;
    if (isCard) cards++;
    for (let i = 0, at = f * size; i < size; i++) {
      if (frames[at + i] < CARD_ALPHA) continue;
      ever[i]++;
      if (isCard) inCard[i]++;
    }
  });
  return boxOf(inCard, w, h, Math.ceil(cards * CARD_SHARE)) ?? boxOf(ever, w, h, 1);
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
