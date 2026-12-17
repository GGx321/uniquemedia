import { expect, test } from "bun:test";
import { layoutCaption, layoutText, unitFrameWidth, type Measure } from "./drawText";
import { MAX_TEXT_SIZE, MIN_TEXT_SIZE } from "./textLayer";

// Every letter is half an em wide, 0.7 em above the baseline and 0.2 em below it.
const measure: Measure = (line, px) => ({
  width: line.length * 0.5 * px,
  left: 0,
  right: line.length * 0.5 * px,
  ascent: 0.7 * px,
  descent: 0.2 * px,
});
// Size 1 is 162 px (7.5% of 2160); in a portrait frame 88% of 2160 is 1900.8, which holds 23 letters.
const lay = (text: string, backing: "none" | "outline" | "plate" = "none", size = 1) =>
  layoutText({ text, size, frameW: unitFrameWidth(9 / 16), backing, measure });
const texts = (l: ReturnType<typeof lay>) => l.lines.map((x) => x.text);

test("the frame's width follows the shape of the video, the shorter side staying 2160", () => {
  expect(unitFrameWidth(9 / 16)).toBe(2160);
  expect(unitFrameWidth(16 / 9)).toBeCloseTo(3840, 6);
});

test("a line wider than 88% of the frame wraps at a space", () => {
  expect(texts(lay("aaaaaaaaaa bbbbbbbbbb cccccccccc"))).toEqual(["aaaaaaaaaa bbbbbbbbbb", "cccccccccc"]);
  expect(texts(lay("aaaaaaaaaa bbbbbbbbbb"))).toEqual(["aaaaaaaaaa bbbbbbbbbb"]);
});

test("the user's line breaks are kept, a blank line included", () => {
  expect(texts(lay("one\ntwo three"))).toEqual(["one", "two three"]);
  expect(texts(lay("one\n\ntwo"))).toEqual(["one", "", "two"]);
});

test("a word wider than the frame stays whole on its own line", () => {
  const l = lay(`ab ${"x".repeat(40)} cd`);
  expect(texts(l)).toEqual(["ab", "x".repeat(40), "cd"]);
  expect(l.w).toBeGreaterThan(40 * 81);
});

test("the size scales the letters, and wraps sooner for it", () => {
  expect(lay("abcd").fontPx).toBe(162);
  expect(lay("abcd", "none", 2).fontPx).toBe(324);
  expect(texts(lay("aaaaaaaaaa bbbbbbbbbb", "none", 2))).toEqual(["aaaaaaaaaa", "bbbbbbbbbb"]);
});

test("the picture is cut to what is drawn: the ink, the outline's reach or the plate", () => {
  // "abcd" is 324 wide and 0.9 em tall; two pixels of margin on every side.
  const bare = lay("abcd");
  expect([bare.w, bare.h]).toEqual([328, 151]);
  // A stroke of 0.16 em reaches 0.08 em (12.96 px) beyond the ink.
  const outlined = lay("abcd", "outline");
  expect(outlined.stroke).toBeCloseTo(25.92, 6);
  expect([outlined.w, outlined.h]).toEqual([354, 177]);
  // A plate is 0.32 em wider on each side and a whole line high (194.4 px).
  const plated = lay("abcd", "plate");
  expect([plated.w, plated.h]).toEqual([432, 199]);
});

test("the plates of two lines touch, and every line sits inside the picture", () => {
  const l = lay("ab\ncd", "plate");
  expect(l.plates.length).toBe(2);
  expect(l.plates[0].y + l.plates[0].h).toBeCloseTo(l.plates[1].y, 9);
  for (const p of l.plates) {
    expect(p.x).toBeGreaterThanOrEqual(0);
    expect(p.x + p.w).toBeLessThanOrEqual(l.w);
    expect(p.y + p.h).toBeLessThanOrEqual(l.h);
  }
});

test("letters that hang over their advance widen the picture: nothing is clipped", () => {
  const hanging: Measure = (line, px) => ({ width: line.length * 0.5 * px, left: 0.3 * px, right: line.length * 0.5 * px + 0.2 * px, ascent: 1.1 * px, descent: 0.5 * px });
  const l = layoutText({ text: "abcd", size: 1, frameW: 2160, backing: "none", measure: hanging });
  const first = l.lines[0];
  expect(first.x - 0.3 * 162).toBeGreaterThanOrEqual(0);
  expect(first.x + 324 + 0.2 * 162).toBeLessThanOrEqual(l.w);
  expect(first.y - 1.1 * 162).toBeGreaterThanOrEqual(0);
  expect(first.y + 0.5 * 162).toBeLessThanOrEqual(l.h);
});

test("the largest size is the one at which a long word still fits the frame, and a bigger one changes nothing", () => {
  const word = "x".repeat(20);
  const at = (size: number) => layoutCaption({ text: word, size, aspect: 9 / 16, backing: "plate", measure });
  const { maxSize, layout } = at(3);
  expect(maxSize).toBeGreaterThan(1);
  expect(maxSize).toBeLessThan(MAX_TEXT_SIZE);
  expect(layout.w).toBeLessThanOrEqual(0.96 * 2160);
  expect(at(maxSize).layout).toEqual(layout);
  expect(at(maxSize - 0.05).layout.w).toBeLessThan(layout.w);
});

test("words that can be wrapped are held back by the frame's height alone, and a hopeless word by the smallest size", () => {
  const max = (text: string, aspect: number) => layoutCaption({ text, size: 1, aspect, backing: "outline", measure }).maxSize;
  expect(max("one two three", 9 / 16)).toBe(MAX_TEXT_SIZE);
  expect(max("a b c d e f g h\n".repeat(6), 16 / 9)).toBeLessThan(2);
  expect(max("x".repeat(200), 9 / 16)).toBe(MIN_TEXT_SIZE);
});

test("a plate reaches above a letter with a high mark", () => {
  const tall: Measure = (line, px) => ({ ...measure(line, px), ascent: 0.95 * px });
  const l = layoutText({ text: "Й", size: 1, frameW: 2160, backing: "plate", measure: tall });
  expect(l.lines[0].y - 0.95 * 162 - l.plates[0].y).toBeGreaterThan(0.05 * 162);
});
