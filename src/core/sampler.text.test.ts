import { test, expect } from "bun:test";
import { sampleRecipe } from "./sampler";
import { plainRecipe } from "./passthrough";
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

test("the captions are carried into the recipe of a copy that is not uniquified", () => {
  expect(plainRecipe({ ...base, texts }, info, 3).texts).toEqual(texts);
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
