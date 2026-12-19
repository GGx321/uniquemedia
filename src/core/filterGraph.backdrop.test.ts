import { test, expect } from "bun:test";
import { buildArgs } from "./filterGraph";
import { samplePhotoRecipe } from "./photo/sampler";
import type { MediaInfo, Recipe, ResolvedBanner } from "./types";

// Frame mode over the copy's own footage, blurred: no background input, the
// footage split once at the output rate, one branch the box, one the canvas.

const info: MediaInfo = { kind: "video", durationSec: 10, width: 1280, height: 720, hasAudio: true, audioSampleRate: 48000 };
const banner: ResolvedBanner = {
  path: "/b/banner.mov", atSec: 5, volume: 1, pauseVideo: false,
  info: { kind: "video", durationSec: 4, width: 1080, height: 1920, hasAudio: false, fps: 30 },
  key: { mode: "chroma", color: "0x00FE00" },
};
const base: Recipe = {
  seed: 1, intensity: 1, exportFormat: "reels", keepTrendAudio: true, identity: "engine",
  firstFrame: { mode: "off" },
  segments: [{ fraction: 1, speed: 1 }],
  video: [{ id: "encode", params: { crf: 18, fps: 30, gop: 60, keyintMin: 30, preset: "medium", audioKbps: 192 } }],
  audio: [],
  banner,
};
const box = { w: 864, h: 1536, x: 100, y: 200, fit: false };

const complexOf = (args: string[]) => args[args.indexOf("-filter_complex") + 1];
const inputsOf = (args: string[]) => args.slice(0, args.indexOf("-filter_complex"));
const DARKEN = "lutyuv=y=16+(val-16)*0.85:u=128+(val-128)*0.85:v=128+(val-128)*0.85";

test("blurred video under a delayed frame: the blur plays under the box, and the banner is the second input", () => {
  const args = buildArgs({ ...base, frame: { ...box, delaySec: 2, blur: { source: "video", sigma: 48 } } }, info);
  expect(inputsOf(args)).toEqual(["-i", "/b/banner.mov"]);
  const lines = complexOf(args).split(";");
  expect(lines.slice(2, 6)).toEqual([
    "[s0]concat=n=1:v=1:a=0,fps=30,split=2[vfg][vbd]",
    "[vfg]scale=864:1536,setsar=1,format=yuva420p,fade=t=in:st=2:d=0.8:alpha=1[vsm]",
    `[vbd]scale=136:240:force_original_aspect_ratio=increase:force_divisible_by=2,crop=136:240,gblur=sigma=6,${DARKEN},` +
      "scale=1080:1920,setsar=1,format=yuv420p[bg]",
    "[bg][vsm]overlay=x=100:y=200:shortest=1[vmain]",
  ]);
  expect(lines[6]).toStartWith("[1:v]");
});

test("blurred first frame with a cover, a banner and a caption: frame 0 is blurred once and held, inputs follow the cover", () => {
  const cover = samplePhotoRecipe(
    { strength: 1, exportFormat: "original", allowMirror: false, targetDistance: 38, identity: "engine", edge: { mode: "crop" } },
    1,
    1
  );
  const recipe: Recipe = {
    ...base,
    firstFrame: { mode: "photo", path: "/c/cover.jpg", info: { kind: "photo", durationSec: 0, width: 640, height: 480, hasAudio: false }, recipe: cover },
    frame: { ...box, blur: { source: "firstFrame", sigma: 44 } },
    texts: [{ path: "/t/a.png", w: 800, h: 200, at: { x: 0.5, y: 0.3 }, fromSec: 0, toSec: null }],
  };
  const args = buildArgs(recipe, info);
  expect(inputsOf(args)).toEqual(["-i", "/c/cover.jpg", "-i", "/b/banner.mov", "-i", "/t/a.png"]);
  const lines = complexOf(args).split(";");
  expect(lines.slice(3, 6)).toEqual([
    "[vfg]scale=864:1536,setsar=1[vsm]",
    `[vbd]trim=end_frame=1,scale=136:240:force_original_aspect_ratio=increase:force_divisible_by=2,crop=136:240,gblur=sigma=5.5,${DARKEN},` +
      "scale=1080:1920,setsar=1,format=yuv420p,loop=loop=-1:size=1,setpts=N/(30*TB),fps=30[bg]",
    "[bg][vsm]overlay=x=100:y=200:shortest=1[vmain]",
  ]);
  expect(lines.some((l) => l.startsWith("[2:v]"))).toBe(true);
  expect(lines.some((l) => l.startsWith("[3:v]format=gbrap"))).toBe(true);
});
