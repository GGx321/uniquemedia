import { expect, test } from "bun:test";
import { dragMiddle, dragSize, nudgeMiddle, nudgeSize } from "./bannerDrag";

const out = { w: 1080, h: 1920 };
const card = { w: 480, h: 200 };

test("a drag moves the middle by the pointer's way divided by the stage scale", () => {
  // Half scale: 50 screen pixels are 100 of the frame's.
  const r = dragMiddle({ out, card, startMid: { x: 300, y: 500 }, delta: { x: 50, y: -20 }, k: 0.5 });
  expect(r.at.x).toBeCloseTo(400 / 1080, 9);
  expect(r.at.y).toBeCloseTo(460 / 1920, 9);
  expect(r.guide).toEqual({ x: false, y: false });
});

test("the stored middle is the clamped one, so backing out follows the pointer at once", () => {
  const far = dragMiddle({ out, card, startMid: { x: 300, y: 500 }, delta: { x: 900, y: 0 }, k: 1 });
  expect(far.at.x).toBeCloseTo(840 / 1080, 9);
  const back = dragMiddle({ out, card, startMid: { x: 300, y: 500 }, delta: { x: 400, y: 0 }, k: 1 });
  expect(back.at.x).toBeCloseTo(700 / 1080, 9);
});

test("within 8 screen pixels of a middle line the card sticks to it, and shows the guide", () => {
  const near = dragMiddle({ out, card, startMid: { x: 530, y: 500 }, delta: { x: 5, y: 0 }, k: 1 });
  expect(near.at.x).toBe(0.5);
  expect(near.guide).toEqual({ x: true, y: false });
  // 8 screen pixels at half scale are 16 of the frame's: 20 away is free.
  const free = dragMiddle({ out, card, startMid: { x: 500, y: 500 }, delta: { x: 10, y: 0 }, k: 0.5 });
  expect(free.at.x).toBeCloseTo(520 / 1080, 9);
  expect(free.guide.x).toBe(false);
});

test("a corner scales the size by how far the pointer is from the middle now against the start", () => {
  const base = { startSize: 1, min: 0.2, max: 2, centre: { x: 0, y: 0 } };
  expect(dragSize({ ...base, from: { x: 3, y: 4 }, to: { x: 6, y: 8 } })).toBeCloseTo(2, 9);
  expect(dragSize({ ...base, startSize: 0.8, from: { x: 100, y: 0 }, to: { x: 150, y: 0 } })).toBeCloseTo(1.2, 9);
  expect(dragSize({ ...base, from: { x: 10, y: 0 }, to: { x: 500, y: 0 } })).toBe(2);
  expect(dragSize({ ...base, from: { x: 100, y: 0 }, to: { x: 1, y: 0 } })).toBe(0.2);
});

test("a pointer that started on the middle changes nothing", () => {
  expect(dragSize({ startSize: 1.3, min: 0.2, max: 2, centre: { x: 5, y: 5 }, from: { x: 5, y: 5 }, to: { x: 90, y: 5 } })).toBe(1.3);
});

test("an arrow step is a share of the frame and stops at the edge", () => {
  const moved = nudgeMiddle(out, card, { x: 540, y: 960 }, { x: 0.01, y: 0 });
  expect(moved.x).toBeCloseTo((540 + 10.8) / 1080, 9);
  expect(moved.y).toBeCloseTo(0.5, 9);
  expect(nudgeMiddle(out, card, { x: 840, y: 960 }, { x: 0.05, y: 0 }).x).toBeCloseTo(840 / 1080, 9);
});

test("plus and minus change the size by 5% within the limits", () => {
  expect(nudgeSize(1, 1, 0.2, 2)).toBeCloseTo(1.05, 9);
  expect(nudgeSize(1, -1, 0.2, 2)).toBeCloseTo(0.95, 9);
  expect(nudgeSize(1.98, 1, 0.2, 2)).toBe(2);
  expect(nudgeSize(0.22, -1, 0.2, 2)).toBe(0.2);
});
