import { test, expect } from "bun:test";
import { TEXT_REF_SIDE, placeText } from "./textPlace";

const reels = { w: 1080, h: 1920 };

test("a caption is drawn at the size of the frame's shorter side over the reference side", () => {
  const p = placeText(reels, { w: 1200, h: 400 }, { x: 0.5, y: 0.5 });
  expect(1080 / TEXT_REF_SIDE).toBe(0.5);
  expect([p.w, p.h]).toEqual([600, 200]);
  expect(p.card).toEqual({ x: 240, y: 860, w: 600, h: 200 });
});

test("the middle asked for is where the caption lands, as an even offset from the centred one", () => {
  const p = placeText(reels, { w: 1200, h: 400 }, { x: 0.5, y: 0.25 });
  expect(p.dx).toBe(0);
  expect(p.dy).toBe(-480);
  expect(p.card.y + p.card.h / 2).toBe(480);
});

test("a caption asked for at a corner is kept wholly inside the frame, on even numbers", () => {
  for (const at of [{ x: 0, y: 0 }, { x: 1, y: 1 }, { x: 1, y: 0 }]) {
    const p = placeText(reels, { w: 1201, h: 401 }, at);
    expect(p.w).toBeGreaterThan(0);
    expect(p.card.x).toBeGreaterThanOrEqual(0);
    expect(p.card.y).toBeGreaterThanOrEqual(0);
    expect(p.card.x + p.card.w).toBeLessThanOrEqual(reels.w);
    expect(p.card.y + p.card.h).toBeLessThanOrEqual(reels.h);
    expect([p.w, p.h, p.dx, p.dy].every((n) => n % 2 === 0)).toBe(true);
  }
});

test("a picture wider than the frame is made smaller to fit it, keeping its shape", () => {
  const p = placeText(reels, { w: 4000, h: 300 }, { x: 0.5, y: 0.5 });
  expect(p.w).toBeLessThanOrEqual(reels.w);
  expect(p.w).toBe(1080);
  expect(Math.abs(p.h / p.w - 300 / 4000)).toBeLessThan(0.002);
});

test("a picture taller than a wide frame is made smaller on that axis", () => {
  const p = placeText({ w: 1920, h: 1080 }, { w: 300, h: 4000 }, { x: 0.5, y: 0.5 });
  expect(p.h).toBeLessThanOrEqual(1080);
  expect(p.h).toBe(1080);
});
