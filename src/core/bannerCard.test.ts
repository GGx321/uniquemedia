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

test("a burst that shows in a few frames does not widen the card", () => {
  const card: [number, number, number, number] = [3, 2, 4, 3];
  const frames = Array.from({ length: 8 }, () => frame(card));
  frames[3] = frame(card, [0, 0, 1, 1]);
  expect(cardBoxOfAlpha(join(frames), W, H)).toEqual({ x: 0.3, y: 0.25, w: 0.4, h: 0.375 });
});

test("a pixel visible in exactly a quarter of the visible frames is part of the card", () => {
  const card: [number, number, number, number] = [3, 2, 4, 3];
  const frames = Array.from({ length: 8 }, () => frame(card));
  frames[0] = frame(card, [0, 0, 1, 1]);
  frames[1] = frame(card, [0, 0, 1, 1]);
  expect(cardBoxOfAlpha(join(frames), W, H)?.x).toBe(0);
});

test("frames that show nothing do not count against a pixel", () => {
  const card: [number, number, number, number] = [3, 2, 4, 3];
  const frames = [frame(), frame(), frame(card), frame(card), frame(), frame()];
  // 2 visible frames: a pixel in one of them (half) belongs.
  frames[3] = frame(card, [9, 7, 1, 1]);
  expect(cardBoxOfAlpha(join(frames), W, H)).toEqual({ x: 0.3, y: 0.25, w: 0.7, h: 0.75 });
});

test("when nothing stays long the box is everything that was ever visible", () => {
  const frames = Array.from({ length: 8 }, (_, i) => frame([i, i % H, 1, 1]));
  expect(cardBoxOfAlpha(join(frames), W, H)).toEqual({ x: 0, y: 0, w: 0.8, h: 1 });
});

test("a banner that never shows anything has no card", () => {
  expect(cardBoxOfAlpha(join([frame(), frame()]), W, H)).toBeNull();
});
