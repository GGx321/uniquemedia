import { test, expect } from "bun:test";
import { drawFrame, drawTilt, sampleRecipe } from "./sampler";
import { bannerFit, recipeTimeline, timelineMisfit } from "./timeline";
import type { MediaInfo, ResolvedBanner, ResolvedCopyOptions } from "./types";

const base: ResolvedCopyOptions = {
  strength: 1, exportFormat: "reels", keepTrendAudio: false, allowMirror: false, targetDistance: 38,
  identity: "engine", edgeMode: "auto", distortion: false, distortionAxis: "h", distortionStrength: 0,
  firstFrame: { mode: "off" },
};
const bannerInfo: MediaInfo = { kind: "video", durationSec: 5, width: 1080, height: 1920, hasAudio: false };
const banner = (over: Partial<ResolvedBanner> = {}): ResolvedBanner => ({
  path: "/b.mov", atSec: 5, volume: 1, pauseVideo: false, info: bannerInfo, key: { mode: "opaque" }, ...over,
});
const footage: MediaInfo = { kind: "video", durationSec: 10, width: 1280, height: 720, hasAudio: true };

test("a recipe from options without the new fields has none of them", () => {
  const r = sampleRecipe({ ...base, frame: { backgrounds: ["/a.jpg"] } }, 3);
  expect("banner" in r).toBe(false);
  expect("videoVolume" in r).toBe(false);
  expect(r.frame && "delaySec" in r.frame).toBe(false);
});

test("the banner and a volume other than 1 are carried into the recipe", () => {
  const r = sampleRecipe({ ...base, banner: banner(), videoVolume: 0.4 }, 3);
  expect(r.banner?.path).toBe("/b.mov");
  expect(r.videoVolume).toBe(0.4);
});

test("a volume of 1 is not written, so the recipe is the one it was", () => {
  expect("videoVolume" in sampleRecipe({ ...base, videoVolume: 1 }, 3)).toBe(false);
});

test("a volume of 0 is written: it is not the same as none", () => {
  expect(sampleRecipe({ ...base, videoVolume: 0 }, 3).videoVolume).toBe(0);
});

test("the frame delay is carried into the frame spec, and only when there is one", () => {
  const withDelay = sampleRecipe({ ...base, frame: { backgrounds: ["/a.jpg"], delaySec: 2.5 } }, 3);
  expect(withDelay.frame?.delaySec).toBe(2.5);
  const zero = sampleRecipe({ ...base, frame: { backgrounds: ["/a.jpg"], delaySec: 0 } }, 3);
  expect(zero.frame && "delaySec" in zero.frame).toBe(false);
});

test("the banner, the volume and the delay move no other draw", () => {
  const plain = sampleRecipe({ ...base, frame: { backgrounds: ["/a.jpg"] } }, 5);
  const loaded = sampleRecipe(
    { ...base, frame: { backgrounds: ["/a.jpg"], delaySec: 2 }, banner: banner({ atSec: 1 }), videoVolume: 0.5 },
    5,
    1,
    footage.durationSec
  );
  expect(loaded.segments).toEqual(plain.segments);
  expect(loaded.video).toEqual(plain.video);
  expect({ ...loaded.frame, delaySec: undefined }).toEqual({ ...plain.frame, delaySec: undefined });
});

/** The footage's length in the copy once its drawn speeds are applied. */
const mainOf = (opts: ResolvedCopyOptions, seed: number, durationSec: number, fitTo?: number) =>
  recipeTimeline(sampleRecipe(opts, seed, 1, fitTo), { ...footage, durationSec }).mainSec;

test("a banner that ends exactly at the footage's end still fits when the drawn speeds are faster", () => {
  const opts: ResolvedCopyOptions = { ...base, strength: 3, banner: banner({ atSec: 5, info: { ...bannerInfo, durationSec: 5 } }) };
  // Find a draw whose speeds shorten the footage, so the case is real.
  const seed = Array.from({ length: 200 }, (_, i) => i).find((s) => mainOf(opts, s, 10) < 9.9);
  expect(seed).toBeDefined();
  const r = sampleRecipe(opts, seed ?? 0, 1, 10);
  expect(bannerFit(recipeTimeline(r, footage)).fits).toBe(true);
  expect(recipeTimeline(r, footage).mainSec).toBeGreaterThanOrEqual(10 - 1e-6);
});

test("fitting scales every segment's speed by one factor and shifts nothing else", () => {
  const opts: ResolvedCopyOptions = { ...base, strength: 3, banner: banner({ atSec: 5, info: { ...bannerInfo, durationSec: 5 } }) };
  const seed = Array.from({ length: 200 }, (_, i) => i).find((s) => mainOf(opts, s, 10) < 9.9) ?? 0;
  const drawn = sampleRecipe(opts, seed, 1);
  const fitted = sampleRecipe(opts, seed, 1, 10);
  const ratios = fitted.segments.map((s, i) => s.speed / drawn.segments[i].speed);
  for (const ratio of ratios) expect(ratio).toBeCloseTo(ratios[0], 3);
  expect(fitted.segments.map((s) => s.fraction)).toEqual(drawn.segments.map((s) => s.fraction));
  expect(fitted.video).toEqual(drawn.video);
});

test("speeds that already fit are left as they were drawn", () => {
  const opts: ResolvedCopyOptions = { ...base, banner: banner({ atSec: 1, info: { ...bannerInfo, durationSec: 2 } }) };
  expect(sampleRecipe(opts, 4, 1, 10).segments).toEqual(sampleRecipe(opts, 4, 1).segments);
});

test("a banner that pauses the footage only has to start inside it", () => {
  const opts: ResolvedCopyOptions = { ...base, strength: 3, banner: banner({ atSec: 9.9, pauseVideo: true }) };
  const seed = Array.from({ length: 200 }, (_, i) => i).find((s) => mainOf(opts, s, 10) < 9.9) ?? 0;
  const r = sampleRecipe(opts, seed, 1, 10);
  expect(bannerFit(recipeTimeline(r, footage)).fits).toBe(true);
});

test("a delay that fits the footage still fits after the drawn speeds, with no banner", () => {
  const opts: ResolvedCopyOptions = { ...base, strength: 3, frame: { backgrounds: ["/a.jpg"], delaySec: 9 } };
  const seed = Array.from({ length: 200 }, (_, i) => i).find((s) => mainOf(opts, s, 10) < 9.9);
  expect(seed).toBeDefined();
  const r = sampleRecipe(opts, seed ?? 0, 1, 10);
  expect(timelineMisfit(recipeTimeline(r, footage))).toBeNull();
});

test("a delay that does not fit the footage leaves the speeds as drawn: the file is skipped, not adjusted", () => {
  const opts: ResolvedCopyOptions = { ...base, strength: 3, frame: { backgrounds: ["/a.jpg"], delaySec: 9.5 } };
  expect(sampleRecipe(opts, 4, 1, 10).segments).toEqual(sampleRecipe(opts, 4, 1).segments);
});

test("a banner's time is the footage's own, the delay does not move it", () => {
  const opts: ResolvedCopyOptions = {
    ...base, strength: 3, frame: { backgrounds: ["/a.jpg"], delaySec: 2 },
    banner: banner({ atSec: 5, info: { ...bannerInfo, durationSec: 5 } }),
  };
  const seed = Array.from({ length: 200 }, (_, i) => i).find((s) => mainOf(opts, s, 10) < 9.9) ?? 0;
  expect(recipeTimeline(sampleRecipe(opts, seed, 1, 10), footage).mainSec).toBeGreaterThanOrEqual(10 - 1e-6);
});

test("drawFrame reproduces the frame the sampler draws for a seed", () => {
  const opts: ResolvedCopyOptions = { ...base, frame: { backgrounds: ["/a.jpg", "/b.jpg", "/c.jpg"] } };
  expect(drawFrame(opts, "reels", 9)).toEqual(sampleRecipe(opts, 9).frame);
});

test("drawTilt reproduces the tilt operation the sampler draws for a seed", () => {
  const opts: ResolvedCopyOptions = { ...base, distortion: true, distortionAxis: "both", distortionStrength: 0.6 };
  expect(drawTilt(opts, 9)).toEqual(sampleRecipe(opts, 9).video.find((o) => o.id === "tilt"));
  expect(drawTilt({ ...opts, distortion: false }, 9)).toBeUndefined();
});
