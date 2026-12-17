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

test("a size above the maximum stops where the card meets the frame", () => {
  const max = maxBannerSize(reels, picture, card);
  expect(max).toBeCloseTo(1 / 0.6, 2);
  const p = placeBanner(reels, picture, card, { size: MAX_BANNER_SIZE });
  expect(p.card.w).toBeLessThanOrEqual(reels.w + 2);
  expect(inside(p.card, reels)).toBe(true);
});

test("a banner that fills the frame cannot grow", () => {
  expect(maxBannerSize(reels, picture, WHOLE_PICTURE)).toBe(1);
});

test("the maximum never passes the limit for a tiny card", () => {
  expect(maxBannerSize(reels, picture, { x: 0.45, y: 0.45, w: 0.01, h: 0.01 })).toBe(MAX_BANNER_SIZE);
});

const clampOut = { w: 1080, h: 1920 };
const clampCard = { w: 480, h: 200 };

test("clampCardMiddle keeps the whole card inside, and lets an inside middle alone", () => {
  expect(clampCardMiddle(clampOut, clampCard, { x: 540, y: 960 })).toEqual({ x: 540, y: 960 });
  expect(clampCardMiddle(clampOut, clampCard, { x: -50, y: 5000 })).toEqual({ x: 240, y: 1820 });
  // The limit itself is kept, one step past it is pulled back.
  expect(clampCardMiddle(clampOut, clampCard, { x: 240, y: 100 })).toEqual({ x: 240, y: 100 });
  expect(clampCardMiddle(clampOut, clampCard, { x: 239, y: 99 })).toEqual({ x: 240, y: 100 });
});

test("clampCardMiddle puts a card as wide as the frame in the frame's middle", () => {
  expect(clampCardMiddle(clampOut, { w: 1080, h: 200 }, { x: 100, y: 960 }).x).toBe(540);
});
