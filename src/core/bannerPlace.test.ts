import { expect, test } from "bun:test";
import { clampCardMiddle, isBannerMoved, maxBannerSize, placeBanner, WHOLE_PICTURE } from "./bannerPlace";
import { MAX_BANNER_SIZE } from "./limits";
import type { PictureBox } from "./types";

// The owner's banners: 9:16 with a card that takes the middle of the picture.
const picture = { w: 2160, h: 3840 };
const card: PictureBox = { x: 0.2, y: 0.4, w: 0.6, h: 0.2 };
const reels = { w: 1080, h: 1920 };
const square = { w: 1080, h: 1080 };

const inside = (c: { x: number; y: number; w: number; h: number }, out: { w: number; h: number }) =>
  c.x >= -2 && c.y >= -2 && c.x + c.w <= out.w + 2 && c.y + c.h <= out.h + 2;

test("size 1 with no place is the banner fitted and centred, as before", () => {
  const p = placeBanner(reels, picture, card, { size: 1, at: null });
  expect([p.w, p.h, p.dx, p.dy]).toEqual([1080, 1920, 0, 0]);
});

test("a banner that is not changed is not moved, and size 1 with a place is", () => {
  expect(isBannerMoved({})).toBe(false);
  expect(isBannerMoved({ size: 1, at: null })).toBe(false);
  expect(isBannerMoved({ size: 1, at: { x: 0.5, y: 0.5 } })).toBe(true);
  expect(isBannerMoved({ size: 1.5 })).toBe(true);
});

test("changing only the size grows the card about its own middle, not the canvas's", () => {
  // A card low in its picture, so the two middles are far apart.
  const low: PictureBox = { x: 0.2, y: 0.75, w: 0.6, h: 0.1 };
  const before = placeBanner(reels, picture, low, { size: 1 }).card;
  for (const size of [0.5, 1.5]) {
    const after = placeBanner(reels, picture, low, { size }).card;
    expect(after.w).toBeCloseTo(before.w * size, -1);
    expect(Math.abs(after.x + after.w / 2 - (before.x + before.w / 2))).toBeLessThanOrEqual(2);
    expect(Math.abs(after.y + after.h / 2 - (before.y + before.h / 2))).toBeLessThanOrEqual(2);
  }
});

test("a corner position keeps the card inside a frame of another shape", () => {
  for (const out of [reels, square]) {
    const p = placeBanner(out, picture, card, { size: 1, at: { x: 0, y: 1 } });
    expect(inside(p.card, out)).toBe(true);
    expect(p.card.x).toBeLessThanOrEqual(2);
    expect(p.card.y + p.card.h).toBeGreaterThanOrEqual(out.h - 2);
  }
});

test("offsets and the size of the picture are even", () => {
  const p = placeBanner({ w: 1080, h: 1350 }, { w: 1001, h: 1777 }, card, { size: 1.37, at: { x: 0.31, y: 0.77 } });
  expect([p.w, p.h, p.dx, p.dy].every((n) => Number.isInteger(n / 2))).toBe(true);
});

test("at the largest size the card fills the frame's width and is not cut, wherever it was put", () => {
  // The owner's real card: its sides do not divide evenly into the frame's.
  const real: PictureBox = { x: 0.2074, y: 0.4479, w: 0.5889, h: 0.1875 };
  expect(maxBannerSize(reels, picture, real)).toBeCloseTo(1 / 0.5889, 2);
  for (const x of [0, 0.3, 1]) {
    const p = placeBanner(reels, picture, real, { size: MAX_BANNER_SIZE, at: { x, y: 0.15 } });
    expect(inside(p.card, reels)).toBe(true);
    expect(p.card.w).toBeGreaterThan(reels.w - 4);
  }
});

test("a banner that fills the frame cannot grow", () => {
  expect(maxBannerSize(reels, picture, WHOLE_PICTURE)).toBe(1);
});
