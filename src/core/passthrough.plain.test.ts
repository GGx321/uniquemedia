import { test, expect } from "bun:test";
import { plainPhotoRecipe, plainRecipe } from "./passthrough";
import { sampleRecipe } from "./sampler";
import type { MediaInfo, ResolvedBanner, ResolvedCopyOptions } from "./types";

const info: MediaInfo = { kind: "video", durationSec: 8, width: 1280, height: 720, hasAudio: true, fps: 29.97 };
const coverInfo: MediaInfo = { kind: "photo", durationSec: 0, width: 640, height: 480, hasAudio: false };
const bannerInfo: MediaInfo = { kind: "video", durationSec: 3, width: 1080, height: 1920, hasAudio: false };
const banner: ResolvedBanner = {
  path: "/b.mov", atSec: 2, volume: 0.7, pauseVideo: true, info: bannerInfo, key: { mode: "chroma", color: "0x00FE00" },
};

const opts: ResolvedCopyOptions = {
  strength: 1.4, exportFormat: "original", keepTrendAudio: false, allowMirror: true, targetDistance: 38,
  identity: "engine", edgeMode: "auto", distortion: false, distortionAxis: "h", distortionStrength: 0,
  firstFrame: { mode: "off" },
};
const withFrame: ResolvedCopyOptions = { ...opts, frame: { backgrounds: ["/a.jpg", "/b.jpg", "/c.jpg"], delaySec: 2 } };

test("nothing is drawn to make the copy differ: one segment at speed 1, no filter, no EQ, no mirror", () => {
  const r = plainRecipe(opts, info, 5);
  expect(r.segments).toEqual([{ fraction: 1, speed: 1 }]);
  expect(r.video.map((o) => o.id)).toEqual(["encode"]);
  expect(r.audio).toEqual([]);
});

test("the encode is the source's frame rate at crf 18", () => {
  const encode = plainRecipe(opts, info, 5).video.find((o) => o.id === "encode")?.params;
  expect(encode?.fps).toBe(30);
  expect(encode?.crf).toBe(18);
});

test("the chosen format and identity are kept", () => {
  const r = plainRecipe({ ...opts, exportFormat: "feed", identity: "iphone" }, info, 5);
  expect(r.exportFormat).toBe("feed");
  expect(r.identity).toBe("iphone");
});

test("the frame is the one the sampler draws for the seed, with its delay", () => {
  const plain = plainRecipe(withFrame, info, 9);
  expect(plain.frame).toEqual(sampleRecipe(withFrame, 9).frame);
  expect(plain.frame?.delaySec).toBe(2);
});

test("frame mode over the original format becomes reels, as the sampler does", () => {
  expect(plainRecipe(withFrame, info, 9).exportFormat).toBe("reels");
  expect(plainRecipe(withFrame, info, 9).exportFormat).toBe(sampleRecipe(withFrame, 9).exportFormat);
});

test("distortion is the tilt the sampler draws for the seed, and the only added operation", () => {
  const tilted: ResolvedCopyOptions = { ...opts, distortion: true, distortionAxis: "both", distortionStrength: 0.5 };
  const plain = plainRecipe(tilted, info, 9);
  expect(plain.video.map((o) => o.id)).toEqual(["tilt", "encode"]);
  expect(plain.video[0]).toEqual(sampleRecipe(tilted, 9).video.find((o) => o.id === "tilt") ?? { id: "none", params: {} });
});

test("the banner and the volume are carried, the volume only when it is not 1", () => {
  const r = plainRecipe({ ...opts, banner, videoVolume: 0.3 }, info, 5);
  expect(r.banner).toEqual(banner);
  expect(r.videoVolume).toBe(0.3);
  expect("videoVolume" in plainRecipe({ ...opts, videoVolume: 1 }, info, 5)).toBe(false);
});

test("a black first frame is kept", () => {
  expect(plainRecipe({ ...opts, firstFrame: { mode: "black" } }, info, 5).firstFrame).toEqual({ mode: "black" });
});

test("a cover is laid as it is: its recipe has no operation and keeps its framing", () => {
  const cover = { path: "/c.jpg", edge: { mode: "crop" as const }, info: coverInfo };
  const ff = plainRecipe({ ...opts, firstFrame: { mode: "photo", cover } }, info, 5).firstFrame;
  expect(ff.mode).toBe("photo");
  if (ff.mode !== "photo") return;
  expect(ff.path).toBe("/c.jpg");
  expect(ff.info).toBe(coverInfo);
  expect(ff.recipe.ops).toEqual([]);
  expect(ff.recipe.exportFormat).toBe("original");
});

test("a still keeps the chosen format and has no operation", () => {
  const r = plainPhotoRecipe({ exportFormat: "reels" }, 3);
  expect(r.exportFormat).toBe("reels");
  expect(r.ops).toEqual([]);
});
