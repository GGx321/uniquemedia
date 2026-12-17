import { expect, test } from "bun:test";
import { cardBoxOfAlpha } from "./bannerCard";

const W = 10;
const H = 8;

/** A frame with the given rectangles (x, y, w, h) fully visible. */
function frame(...rects: [number, number, number, number][]): Uint8Array {
  const f = new Uint8Array(W * H);
  for (const [x, y, w, h] of rects) for (let j = y; j < y + h; j++) for (let i = x; i < x + w; i++) f[j * W + i] = 255;
  return f;
}
const join = (frames: Uint8Array[]): Uint8Array => {
  const out = new Uint8Array(frames.length * W * H);
  frames.forEach((f, i) => out.set(f, i * W * H));
  return out;
};

const card: [number, number, number, number] = [3, 2, 4, 3];

test("a burst that shows for a moment does not widen the card", () => {
  const frames = Array.from({ length: 20 }, (_, i) => (i === 3 ? frame(card, [0, 0, 1, 1]) : frame(card)));
  expect(cardBoxOfAlpha(join(frames), W, H)).toEqual({ x: 0.3, y: 0.25, w: 0.4, h: 0.375 });
});

test("the way a card slides in and out by is not part of it", () => {
  // Two frames up from below the picture, sixteen in place, two down again.
  const at = (y: number) => frame([3, y, 4, Math.min(3, H - y)]);
  const slide = [at(6), at(4)];
  const frames = [...slide, ...Array.from({ length: 16 }, () => at(2)), ...[...slide].reverse()];
  expect(cardBoxOfAlpha(join(frames), W, H)).toEqual({ x: 0.3, y: 0.25, w: 0.4, h: 0.375 });
});

test("a card that comes for a fifth of the time beside a small thing that stays is the card, both included", () => {
  const frames = Array.from({ length: 20 }, (_, i) => (i < 4 ? frame(card, [0, 0, 1, 1]) : frame([0, 0, 1, 1])));
  expect(cardBoxOfAlpha(join(frames), W, H)).toEqual({ x: 0, y: 0, w: 0.7, h: 0.625 });
});

test("frames that show nothing do not count against a pixel", () => {
  const frames = [frame(), frame(), frame(card), frame(card), frame(), frame()];
  // 2 visible frames: a pixel in one of them (half) belongs.
  frames[3] = frame(card, [9, 7, 1, 1]);
  expect(cardBoxOfAlpha(join(frames), W, H)).toEqual({ x: 0.3, y: 0.25, w: 0.7, h: 0.75 });
});

test("when nothing stays long the box is everything that was ever visible", () => {
  // Forty frames, each with one other pixel: none is there for long.
  const frames = Array.from({ length: 40 }, (_, i) => frame([i % W, Math.floor(i / W), 1, 1]));
  expect(cardBoxOfAlpha(join(frames), W, H)).toEqual({ x: 0, y: 0, w: 1, h: 0.5 });
});

test("a banner that never shows anything has no card", () => {
  expect(cardBoxOfAlpha(join([frame(), frame()]), W, H)).toBeNull();
});
