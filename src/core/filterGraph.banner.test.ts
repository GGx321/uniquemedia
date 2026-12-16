import { test, expect } from "bun:test";
import { buildArgs } from "./filterGraph";
import type { MediaInfo, Recipe, ResolvedBanner } from "./types";

const info: MediaInfo = {
  kind: "video", durationSec: 10, width: 1280, height: 720, hasAudio: true, audioSampleRate: 48000,
};
const silentInfo: MediaInfo = { ...info, hasAudio: false };
const { audioSampleRate: _rate, ...noRateInfo } = info;

const bannerInfo: MediaInfo = {
  kind: "video", durationSec: 4, width: 1080, height: 1920, hasAudio: false, fps: 30,
};
const makeBanner = (over: Partial<ResolvedBanner> = {}): ResolvedBanner => ({
  path: "/b/banner.mov", atSec: 5, volume: 1, pauseVideo: false,
  info: bannerInfo, key: { mode: "chroma", color: "0x00FE00" },
  ...over,
});

const base: Recipe = {
  seed: 1, intensity: 1, exportFormat: "reels", keepTrendAudio: true, identity: "engine",
  firstFrame: { mode: "off" },
  segments: [{ fraction: 1, speed: 1 }],
  video: [{ id: "encode", params: { crf: 18, fps: 30, gop: 60, keyintMin: 30, preset: "medium", audioKbps: 192 } }],
  audio: [],
};
const frame = { background: "/pack/lake.jpg", w: 864, h: 1536, x: 100, y: 200, fit: false };

const complexOf = (args: string[]) => args[args.indexOf("-filter_complex") + 1];
const inputsOf = (args: string[]) => args.slice(0, args.indexOf("-filter_complex"));
const valueAfter = (args: string[], flag: string) => args[args.indexOf(flag) + 1];

test("a recipe with no new field renders with the arguments it always had", () => {
  const args = buildArgs({ ...base, frame }, info);
  expect(complexOf(args)).not.toMatch(/fade|loop=loop=\d|chromakey|volume|adelay/);
  expect(inputsOf(args)).toEqual(["-i", "/pack/lake.jpg"]);
});

test("video volume goes on the footage's sound and keeps the track when it is 0", () => {
  const args = buildArgs({ ...base, videoVolume: 0 }, info);
  expect(complexOf(args)).toContain("volume=0");
  expect(args).toContain("[outa]");
});

test("video volume of a clip with no sound changes nothing", () => {
  const args = buildArgs({ ...base, videoVolume: 0.5 }, silentInfo);
  expect(complexOf(args)).not.toContain("volume");
  expect(args).toContain("-an");
});

test("frame delay: the footage runs from the start and fades in on its alpha at the delay", () => {
  const fc = complexOf(buildArgs({ ...base, frame: { ...frame, delaySec: 2 } }, info));
  expect(fc).toContain("format=yuva420p,fade=t=in:st=2:d=0.8:alpha=1[vsm]");
  expect(fc).not.toContain("setpts=PTS+");
});

test("frame delay: the sound is not delayed or padded to a length", () => {
  const fc = complexOf(buildArgs({ ...base, frame: { ...frame, delaySec: 2 } }, info));
  expect(fc).not.toMatch(/adelay|apad/);
});

test("the delay adds nothing to the copy's length in the file-size cap", () => {
  const long = { ...info, durationSec: 100 };
  const capOf = (r: Recipe) => valueAfter(buildArgs(r, long), "-maxrate");
  expect(capOf({ ...base, frame: { ...frame, delaySec: 60 } })).toBe(capOf({ ...base, frame }));
});

test("a banner is the last input and its picture is keyed after it is scaled to the frame", () => {
  const args = buildArgs({ ...base, banner: makeBanner() }, info);
  expect(inputsOf(args)).toEqual(["-i", "/b/banner.mov"]);
  const fc = complexOf(args);
  const chain = fc.split(";").find((l) => l.startsWith("[1:v]")) ?? "";
  expect(chain.indexOf("scale=1080:1920:force_original_aspect_ratio=decrease")).toBeLessThan(
    chain.indexOf("chromakey=0x00FE00")
  );
  expect(chain).toContain("setpts=PTS-STARTPTS+5/TB");
  expect(fc).not.toContain("despill");
  expect(fc).toContain("overlay=x=(W-w)/2:y=(H-h)/2:eof_action=pass[outv]");
});

test("a banner with frame mode and a cover is the input after the background", () => {
  const withCover: Recipe = {
    ...base, frame,
    firstFrame: {
      mode: "photo", path: "/c/cover.jpg",
      info: { kind: "photo", durationSec: 0, width: 640, height: 480, hasAudio: false },
      recipe: { seed: 1, intensity: 1, exportFormat: "original", ops: [], encode: { quality: 2, subsampling: "420" } },
    },
    banner: makeBanner(),
  };
  const args = buildArgs(withCover, info);
  expect(inputsOf(args)).toEqual(["-i", "/c/cover.jpg", "-i", "/pack/lake.jpg", "-i", "/b/banner.mov"]);
  expect(complexOf(args)).toContain("[3:v]");
});

test("an alpha banner names its decoder before its input and is not keyed", () => {
  const banner = makeBanner({ key: { mode: "alpha", decoder: "libvpx-vp9" } });
  const args = buildArgs({ ...base, banner }, info);
  expect(inputsOf(args)).toEqual(["-c:v", "libvpx-vp9", "-i", "/b/banner.mov"]);
  expect(complexOf(args)).not.toContain("chromakey");
});

test("an opaque banner is laid as it is", () => {
  const fc = complexOf(buildArgs({ ...base, banner: makeBanner({ key: { mode: "opaque" } }) }, info));
  expect(fc).not.toContain("chromakey");
  expect(fc).toContain("overlay=x=(W-w)/2");
});

test("the banner is fitted inside the frame mode canvas, not the footage box", () => {
  const fc = complexOf(buildArgs({ ...base, frame, banner: makeBanner() }, info));
  expect(fc).toContain("scale=1080:1920:force_original_aspect_ratio=decrease");
});

test("with the original format the banner is fitted inside the source's even size", () => {
  const fc = complexOf(buildArgs({ ...base, exportFormat: "original", banner: makeBanner() }, { ...info, width: 1281, height: 721 }));
  expect(fc).toContain("scale=1280:720:force_original_aspect_ratio=decrease");
});

test("a pausing banner holds the picture at its start frame for its length, on frame-snapped numbers", () => {
  const fc = complexOf(buildArgs({ ...base, banner: makeBanner({ pauseVideo: true }) }, info));
  expect(fc).toContain("loop=loop=120:size=1:start=151,setpts=N/(30*TB)");
});

test("a pausing banner holds the footage's sound as silence for the same time", () => {
  const fc = complexOf(buildArgs({ ...base, banner: makeBanner({ pauseVideo: true }) }, info));
  expect(fc).toContain("atrim=0:5,apad=whole_dur=9");
  expect(fc).toContain("atrim=start=5");
});

test("the pause comes before the banner and the first frame comes last", () => {
  const fc = complexOf(
    buildArgs({ ...base, firstFrame: { mode: "black" }, banner: makeBanner({ pauseVideo: true }) }, info)
  );
  expect(fc.indexOf("loop=loop=120")).toBeLessThan(fc.indexOf("eof_action=pass"));
  expect(fc.indexOf("eof_action=pass")).toBeLessThan(fc.indexOf("drawbox"));
});

test("a pausing banner makes the copy longer in the size cap", () => {
  const long = { ...info, durationSec: 100 };
  const capOf = (r: Recipe) => Number(valueAfter(buildArgs(r, long), "-maxrate").replace("k", ""));
  expect(capOf({ ...base, banner: makeBanner({ atSec: 5, pauseVideo: true, info: { ...bannerInfo, durationSec: 80 } }) }))
    .toBeLessThan(capOf({ ...base, banner: makeBanner() }));
});

test("footage sound and banner sound are mixed with a limiter, the banner at its own volume and start", () => {
  const banner = makeBanner({ volume: 0.5, info: { ...bannerInfo, hasAudio: true, audioSampleRate: 44100 } });
  const args = buildArgs({ ...base, banner }, info);
  const fc = complexOf(args);
  expect(fc).toContain("[1:a]aresample=48000");
  expect(fc).toContain("volume=0.5");
  expect(fc).toContain("adelay=5000:all=1");
  expect(fc).toContain("amix=inputs=2");
  expect(fc).toContain("normalize=0");
  expect(fc).toContain("alimiter");
  expect(args).toContain("[outa]");
});

test("banner sound over footage with no sound becomes the copy's sound, with no mixer and no limiter", () => {
  const banner = makeBanner({ info: { ...bannerInfo, hasAudio: true, audioSampleRate: 44100 } });
  const args = buildArgs({ ...base, banner }, silentInfo);
  const fc = complexOf(args);
  expect(fc).not.toContain("amix");
  expect(fc).not.toContain("alimiter");
  expect(fc).toContain("[1:a]aresample=44100");
  expect(fc).toContain("adelay=5000:all=1");
  expect(args).toContain("[outa]");
  expect(args).not.toContain("-an");
});

test("a silent banner over footage with sound leaves the footage's sound alone", () => {
  const fc = complexOf(buildArgs({ ...base, banner: makeBanner() }, info));
  expect(fc).not.toContain("amix");
  expect(fc).not.toContain("[1:a]");
});

test("a silent banner over silent footage gives no audio track", () => {
  const args = buildArgs({ ...base, banner: makeBanner() }, silentInfo);
  expect(args).toContain("-an");
  expect(args).not.toContain("[outa]");
});

test("the iphone movie timescale follows the rate the mixed sound is written at", () => {
  const banner = makeBanner({ info: { ...bannerInfo, hasAudio: true, audioSampleRate: 44100 } });
  const iphone = (i: MediaInfo) => valueAfter(buildArgs({ ...base, identity: "iphone", banner }, i), "-movie_timescale");
  expect(iphone(info)).toBe("48000");
  expect(iphone(silentInfo)).toBe("44100");
});

test("a mix over footage of unknown rate is resampled to a stated one and the timescale says so", () => {
  const banner = makeBanner({ info: { ...bannerInfo, hasAudio: true, audioSampleRate: 22050 } });
  const args = buildArgs({ ...base, identity: "iphone", banner }, noRateInfo);
  expect(valueAfter(args, "-movie_timescale")).toBe("44100");
});

test("an alpha banner that needs the colour conversion has its alpha taken off first and put back after", () => {
  const small: MediaInfo = { kind: "video", durationSec: 4, width: 640, height: 360, hasAudio: false, fps: 30,
    color: { pixFmt: "yuva420p", space: "", transfer: "", primaries: "", range: "" } };
  const banner = makeBanner({ info: small, key: { mode: "alpha", decoder: "libvpx-vp9" } });
  const fc = complexOf(buildArgs({ ...base, banner }, info));
  expect(fc).toContain("alphaextract");
  expect(fc.indexOf("alphaextract")).toBeLessThan(fc.indexOf("alphamerge"));
  expect(fc).toMatch(/alphamerge,fps=30,scale=[^;]*format=yuva420p/);
});

const card = { x: 0.2, y: 0.4, w: 0.6, h: 0.2 };

test("a banner with size 1 and no place gets the very same arguments as one without the fields", () => {
  const plain = buildArgs({ ...base, banner: makeBanner() }, info);
  const same = buildArgs({ ...base, banner: makeBanner({ size: 1, at: null }) }, info);
  expect(same).toEqual(plain);
});

test("a moved banner is scaled once to its size and laid at an offset from the centre", () => {
  const banner = makeBanner({ size: 0.5, at: { x: 0.5, y: 0.8 }, box: card });
  const fc = complexOf(buildArgs({ ...base, banner }, info));
  const chain = fc.split(";").find((l) => l.startsWith("[1:v]")) ?? "";
  expect(chain).toContain("scale=540:960:flags=lanczos");
  expect(chain).not.toContain("force_original_aspect_ratio");
  expect(chain.indexOf("scale=540:960")).toBeLessThan(chain.indexOf("chromakey=0x00FE00"));
  // The card's middle goes to 80% of the height, so the picture moves down.
  expect(fc).toMatch(/overlay=x=\(W-w\)\/2[+-]\d+:y=\(H-h\)\/2\+576:eof_action=pass\[outv\]/);
});

test("a moved banner without its card is placed as if the card were the whole picture", () => {
  const fc = complexOf(buildArgs({ ...base, banner: makeBanner({ size: 0.5 }) }, info));
  expect(fc).toContain("scale=540:960:flags=lanczos");
  expect(fc).toContain("overlay=x=(W-w)/2+0:y=(H-h)/2+0:eof_action=pass");
});
