import { test, expect } from "bun:test";
import { buildArgs } from "./filterGraph";
import type { MediaInfo, Recipe, ResolvedBanner, TextLayer } from "./types";

const info: MediaInfo = {
  kind: "video", durationSec: 10, width: 1280, height: 720, hasAudio: true, audioSampleRate: 48000,
};
const banner: ResolvedBanner = {
  path: "/b/banner.mov", atSec: 5, volume: 1, pauseVideo: false,
  info: { kind: "video", durationSec: 4, width: 1080, height: 1920, hasAudio: false, fps: 30 },
  key: { mode: "chroma", color: "0x00FE00" },
};
const base: Recipe = {
  seed: 1, intensity: 1, exportFormat: "reels", keepTrendAudio: true, identity: "engine",
  firstFrame: { mode: "black" },
  segments: [{ fraction: 1, speed: 1 }],
  video: [{ id: "encode", params: { crf: 18, fps: 30, gop: 60, keyintMin: 30, preset: "medium", audioKbps: 192 } }],
  audio: [],
};
const whole: TextLayer = { path: "/t/a.png", w: 1200, h: 400, at: { x: 0.5, y: 0.5 }, fromSec: 0, toSec: null };
const timed: TextLayer = { path: "/t/b.png", w: 800, h: 200, at: { x: 0.5, y: 0.9 }, fromSec: 2, toSec: 5 };

const complexOf = (args: string[]) => args[args.indexOf("-filter_complex") + 1];
const inputsOf = (args: string[]) => args.slice(0, args.indexOf("-filter_complex"));
/** The picture half of the graph: everything before the sound's. */
const pictureOf = (args: string[]) => complexOf(args).split(";[0:a]")[0];

/** The caption chain for a picture of `w`x`h` drawn into `[n:v]`, as the graph has it. */
const chain = (n: number, w: number, h: number, label: string) =>
  `[${n}:v]format=gbrap,premultiply=inplace=1,scale=${w}:${h}:flags=lanczos,unpremultiply=inplace=1,` +
  `scale=out_color_matrix=bt709:out_range=tv,format=yuva420p[${label}]`;

test("a recipe with no captions renders with the arguments it always had", () => {
  expect(complexOf(buildArgs({ ...base, banner }, info))).toBe(
    "[0:v]scale=1080:1920:force_original_aspect_ratio=increase,crop=1080:1920,setsar=1,split=1[v0];" +
      "[v0]trim=start=0.000:end=10.000,setpts=(PTS-STARTPTS)/1[s0];[s0]concat=n=1:v=1:a=0,fps=30[vmain];" +
      "[1:v]fps=30,scale=1080:1920:force_original_aspect_ratio=decrease:force_divisible_by=2:flags=lanczos,chromakey=0x00FE00:0.25:0.08,setpts=PTS-STARTPTS+5/TB[bn];" +
      "[vmain][bn]overlay=x=(W-w)/2:y=(H-h)/2:eof_action=pass[vfr];" +
      "[vfr]fps=30,drawbox=x=0:y=0:w=iw:h=ih:color=black:t=fill:enable='eq(n,0)'[outv];" +
      "[0:a]asplit=1[a0];[a0]atrim=start=0.000:end=10.000,asetpts=PTS-STARTPTS,atempo=1[b0];" +
      "[b0]concat=n=1:v=0:a=1,apad=whole_dur=10,atrim=end=10[outa]"
  );
});

test("an empty list of captions is no captions", () => {
  expect(buildArgs({ ...base, texts: [] }, info)).toEqual(buildArgs(base, info));
});

test("two captions are laid in their order, one with its time and one for the whole video", () => {
  const args = buildArgs({ ...base, texts: [whole, timed] }, info);
  expect(inputsOf(args)).toEqual(["-i", "/t/a.png", "-i", "/t/b.png"]);
  expect(pictureOf(args)).toBe(
    "[0:v]scale=1080:1920:force_original_aspect_ratio=increase,crop=1080:1920,setsar=1,split=1[v0];" +
      "[v0]trim=start=0.000:end=10.000,setpts=(PTS-STARTPTS)/1[s0];[s0]concat=n=1:v=1:a=0,fps=30[vt0];" +
      `${chain(1, 600, 200, "tp0")};` +
      "[vt0][tp0]overlay=x=(W-w)/2+0:y=(H-h)/2+0:eof_action=repeat[vt1];" +
      `${chain(2, 400, 100, "tp1")};` +
      "[vt1][tp1]overlay=x=(W-w)/2+0:y=(H-h)/2+768:eof_action=repeat:enable='gte(t,2)*lt(t,5)'[vfr];" +
      "[vfr]fps=30,drawbox=x=0:y=0:w=iw:h=ih:color=black:t=fill:enable='eq(n,0)'[outv]"
  );
});

test("the captions come after the banner and the first frame is painted over them last", () => {
  const fc = pictureOf(buildArgs({ ...base, banner, texts: [timed] }, info));
  const overlayAt = (s: string) => fc.indexOf(s);
  expect(overlayAt("[vmain][bn]overlay")).toBeLessThan(overlayAt("[tp0]overlay"));
  expect(overlayAt("[tp0]overlay")).toBeLessThan(overlayAt("drawbox"));
});

test("a caption's input follows the cover, the background and the banner", () => {
  const recipe: Recipe = {
    ...base,
    firstFrame: { mode: "photo", path: "/c/cover.jpg", info: { kind: "photo", durationSec: 0, width: 100, height: 100, hasAudio: false }, recipe: {
      seed: 1, intensity: 1, exportFormat: "original", ops: [], encode: { quality: 2, subsampling: "420" },
    } },
    frame: { background: "/pack/lake.jpg", w: 864, h: 1536, x: 100, y: 200, fit: false },
    banner,
    texts: [whole],
  };
  const args = buildArgs(recipe, info);
  expect(inputsOf(args).filter((a) => a === "-i")).toHaveLength(4);
  expect(inputsOf(args).at(-1)).toBe("/t/a.png");
  expect(pictureOf(args)).toContain(chain(4, 600, 200, "tp0"));
});

test("the caption's input is the same with Apple's encoder and for a video with no sound", () => {
  const iphone: Recipe = { ...base, identity: "iphone", texts: [whole] };
  const silent: MediaInfo = { ...info, hasAudio: false };
  for (const args of [buildArgs(iphone, info, true, "apple"), buildArgs(iphone, silent, true, "x264"), buildArgs({ ...base, texts: [whole] }, silent)]) {
    expect(inputsOf(args)).toEqual(["-i", "/t/a.png"]);
    expect(complexOf(args)).toContain(chain(1, 600, 200, "tp0"));
  }
});
