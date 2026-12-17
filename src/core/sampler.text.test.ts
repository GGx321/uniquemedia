import { describe, test, expect } from "bun:test";
import { sampleRecipe } from "./sampler";
import { plainRecipe } from "./passthrough";
import { recipeTimeline } from "./timeline";
import type { MediaInfo, ResolvedCopyOptions, TextLayer } from "./types";

const base: ResolvedCopyOptions = {
  strength: 1, exportFormat: "reels", keepTrendAudio: false, allowMirror: false, targetDistance: 38,
  identity: "engine", edgeMode: "auto", distortion: false, distortionAxis: "h", distortionStrength: 0,
  firstFrame: { mode: "off" },
};
const info: MediaInfo = { kind: "video", durationSec: 10, width: 1280, height: 720, hasAudio: true };
const texts: TextLayer[] = [
  { path: "/t/a.png", w: 1200, h: 400, at: { x: 0.5, y: 0.5 }, fromSec: 0, toSec: null },
  { path: "/t/b.png", w: 800, h: 200, at: { x: 0.5, y: 0.9 }, fromSec: 2, toSec: 5 },
];

test("the captions are carried into a drawn recipe in their order", () => {
  expect(sampleRecipe({ ...base, texts }, 3).texts).toEqual(texts);
});

test("no captions, or an empty list, leave the recipe without the field", () => {
  expect("texts" in sampleRecipe(base, 3)).toBe(false);
  expect("texts" in sampleRecipe({ ...base, texts: [] }, 3)).toBe(false);
  expect("texts" in plainRecipe({ ...base, texts: [] }, info, 3)).toBe(false);
});

test("the captions move no other draw", () => {
  const { texts: _texts, ...without } = sampleRecipe({ ...base, texts }, 3);
  expect(without).toEqual(sampleRecipe(base, 3));
});

describe("the drawn speeds make a copy a little shorter or longer than its source", () => {
  const long: MediaInfo = { ...info, durationSec: 30 };
  const caption = (fromSec: number, toSec: number | null): TextLayer => ({ ...texts[0], fromSec, toSec });
  /** The caption and the copy's length, over many draws. */
  const draws = (text: TextLayer) =>
    Array.from({ length: 300 }, (_, seed) => {
      const t = recipeTimeline(sampleRecipe({ ...base, texts: [text] }, seed, 1, 30), long);
      return { on: t.texts?.[0] ?? { startSec: 0, endSec: 0 }, total: t.totalSec };
    });

  test("a caption in the video's last moments is seen in every copy for as long as it was asked for", () => {
    for (const { on } of draws(caption(29.5, 30))) expect(on.endSec - on.startSec).toBeGreaterThan(0.45);
    for (const { on } of draws(caption(28, null))) expect(on.endSec - on.startSec).toBeGreaterThan(0.95);
  });

  test("a caption given the video's length as its end stays to the end of a longer copy", () => {
    const all = draws(caption(1, 30));
    expect(all.some((d) => d.total > 30.5)).toBe(true);
    for (const { on, total } of all) expect(on.endSec).toBe(total);
    // One that ends earlier ends where it was told to.
    for (const { on } of draws(caption(1, 20))) expect(on.endSec).toBe(20);
  });
});
