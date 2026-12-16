import { test, expect, beforeAll, afterAll } from "bun:test";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import ffmpegPath from "ffmpeg-static";
import { FFPROBE } from "./ffmpegRun";
import { FfmpegExecutor } from "./ffmpegExecutor";
import { plainRecipe } from "../core/passthrough";
import { sampleDeviceProfile } from "../core/deviceProfile";
import type { MediaInfo, Recipe, ResolvedBanner, ResolvedCopyOptions } from "../core/types";

/**
 * A banner, a frame delay and a pause rendered for real, on small synthetic
 * clips. The footage is a flat grey that steps up every half second, so the
 * brightness of its centre says which moment of it is on screen; the banner is
 * a green backdrop with a small red square in its corner, so the rest of it is
 * keyed away and the footage can be read through it.
 */

const FFMPEG = (ffmpegPath as string).replace("app.asar", "app.asar.unpacked");
const exec = new FfmpegExecutor();

let dir: string;
const path = (name: string) => join(dir, name);

function ff(args: string[]): void {
  const r = spawnSync(FFMPEG, ["-y", "-v", "error", ...args]);
  if (r.status !== 0) throw new Error(`ffmpeg failed: ${r.stderr.toString()}`);
}

/** `seconds` of footage whose luma steps every half second. */
function makeFootage(name: string, seconds: number, withSound: boolean): string {
  const out = path(name);
  ff([
    "-f", "lavfi", "-i", `nullsrc=s=160x284:r=15:d=${seconds},geq=lum='40+25*floor(2*T)':cb=128:cr=128,format=yuv420p`,
    ...(withSound ? ["-f", "lavfi", "-i", `sine=frequency=440:duration=${seconds}`, "-c:a", "aac"] : ["-an"]),
    "-c:v", "libx264", "-pix_fmt", "yuv420p", out,
  ]);
  return out;
}

function makeBanner(name: string, seconds: number, withSound: boolean): string {
  const out = path(name);
  ff([
    "-f", "lavfi", "-i", `color=c=0x00FE00:s=108x192:r=15:d=${seconds},drawbox=x=0:y=0:w=20:h=20:color=red:t=fill`,
    ...(withSound ? ["-f", "lavfi", "-i", `sine=frequency=880:duration=${seconds}`, "-c:a", "aac"] : ["-an"]),
    "-c:v", "libx264", "-pix_fmt", "yuv420p", out,
  ]);
  return out;
}

interface Durations {
  format: number;
  video: number;
  audio: number | null;
}
function durations(file: string): Durations {
  const r = spawnSync(FFPROBE, [
    "-v", "error", "-print_format", "json", "-show_entries", "stream=codec_type,duration:format=duration", file,
  ]);
  const j = JSON.parse(r.stdout.toString()) as {
    streams: { codec_type: string; duration?: string }[];
    format: { duration: string };
  };
  const of = (type: string) => j.streams.find((s) => s.codec_type === type)?.duration;
  const audio = of("audio");
  return { format: Number(j.format.duration), video: Number(of("video")), audio: audio === undefined ? null : Number(audio) };
}

/** Luma of the centre of the frame at `t`. Only its ordering and equality are
 *  used, so the range the conversion lands in does not matter. */
function centreLuma(file: string, t: number, w: number, h: number): number {
  const r = spawnSync(FFMPEG, [
    "-v", "error", "-ss", String(t), "-i", file, "-frames:v", "1",
    "-vf", `crop=8:8:${w / 2 - 4}:${h / 2 - 4},scale=1:1,format=gray`, "-f", "rawvideo", "-",
  ]);
  expect(r.stdout.length).toBe(1);
  return r.stdout[0];
}

/** Loudest sample, in dB, of the audio between `from` and `from + len`. */
function peakDb(file: string, from: number, len: number): number {
  const r = spawnSync(FFMPEG, ["-ss", String(from), "-t", String(len), "-i", file, "-vn", "-af", "volumedetect", "-f", "null", "-"]);
  const m = /max_volume: (-?[\d.]+|-inf) dB/.exec(r.stderr.toString());
  if (!m) throw new Error("no volumedetect output: " + r.stderr.toString().slice(-300));
  return m[1] === "-inf" ? -Infinity : Number(m[1]);
}
const SILENT = -60;
const LOUD = -30;

const baseOpts: ResolvedCopyOptions = {
  strength: 1, exportFormat: "original", keepTrendAudio: true, allowMirror: false, targetDistance: 38,
  identity: "engine", edgeMode: "auto", distortion: false, distortionAxis: "h", distortionStrength: 0,
  firstFrame: { mode: "off" },
};

async function bannerOf(file: string, over: Partial<ResolvedBanner>): Promise<ResolvedBanner> {
  return { path: file, atSec: 1, volume: 1, pauseVideo: false, info: await exec.probe(file), key: { mode: "chroma", color: "0x00FE00" }, ...over };
}

/** Renders a plain copy of `input` with `opts` and returns its path. */
async function renderPlain(input: string, name: string, opts: ResolvedCopyOptions): Promise<{ out: string; info: MediaInfo; recipe: Recipe }> {
  const info = await exec.probe(input);
  const recipe = plainRecipe(opts, info, 1);
  const out = path(name);
  await exec.render(input, info, recipe, out);
  return { out, info, recipe };
}

let delayedPause: string;
let delayedPauseTotal: number;
let longFootage: string;
let delayOnly: string;
let soundOnBanner: string;
let silentFootage: string;
let mixed: string;
let noSoundAtAll: string;
let iphone: string;

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "uniq-banner-"));
  const bg = path("bg.jpg");
  ff(["-f", "lavfi", "-i", "color=c=0x20a040:s=1080x1920", "-frames:v", "1", "-q:v", "2", bg]);

  const footage = makeFootage("footage.mp4", 3, true);
  const quiet = makeFootage("quiet.mp4", 3, false);
  const silentBanner = makeBanner("banner.mp4", 2, false);
  const loudBanner = makeBanner("banner-sound.mp4", 1, true);

  // Footage of 5 s, hidden under the background for 2 s, with a 2 s banner that holds it at 3.5 s.
  longFootage = makeFootage("footage-5.mp4", 5, true);
  const r1 = await renderPlain(longFootage, "delayed-pause.mp4", {
    ...baseOpts,
    frame: { backgrounds: [bg], delaySec: 2 },
    banner: await bannerOf(silentBanner, { atSec: 3.5, pauseVideo: true }),
  });
  delayedPause = r1.out;
  delayedPauseTotal = 7;

  delayOnly = (await renderPlain(footage, "delay-only.mp4", { ...baseOpts, frame: { backgrounds: [bg], delaySec: 1.5 } })).out;

  // Banner sound over footage that has none, with a pause: the sound is the banner's alone.
  silentFootage = (await renderPlain(quiet, "banner-sound-only.mp4", {
    ...baseOpts, banner: await bannerOf(loudBanner, { atSec: 1, pauseVideo: true }),
  })).out;

  soundOnBanner = (await renderPlain(footage, "silent-banner.mp4", {
    ...baseOpts, banner: await bannerOf(silentBanner, { atSec: 1 }),
  })).out;

  mixed = (await renderPlain(footage, "mixed.mp4", {
    ...baseOpts, banner: await bannerOf(loudBanner, { atSec: 1 }),
  })).out;

  noSoundAtAll = (await renderPlain(quiet, "no-sound.mp4", {
    ...baseOpts, banner: await bannerOf(silentBanner, { atSec: 1 }),
  })).out;

  const withIphone = await renderPlain(footage, "iphone.mp4", {
    ...baseOpts, identity: "iphone", banner: await bannerOf(silentBanner, { atSec: 1 }),
  });
  await exec.applyIdentity(withIphone.out, "iphone", sampleDeviceProfile(7, 1_748_000_000_000), false);
  iphone = withIphone.out;
}, 240_000);

afterAll(() => rmSync(dir, { recursive: true, force: true }));

test("a delay adds nothing to the copy's length, and picture and sound end together", () => {
  const d = durations(delayOnly);
  expect(d.format).toBeCloseTo(3, 0);
  expect(Math.abs(d.video - 3)).toBeLessThan(0.2);
  expect(Math.abs((d.audio ?? 0) - d.video)).toBeLessThan(0.1);
});

test("a delay and a pausing banner make the copy longer by the banner alone, and picture and sound end together", () => {
  const d = durations(delayedPause);
  expect(d.format).toBeCloseTo(delayedPauseTotal, 0);
  expect(Math.abs(d.video - delayedPauseTotal)).toBeLessThan(0.2);
  expect(d.audio).not.toBeNull();
  expect(Math.abs((d.audio ?? 0) - d.video)).toBeLessThan(0.1);
});

test("in the delay the picture is the background alone although the footage runs under it", () => {
  const luma = (t: number) => centreLuma(delayedPause, t, 1080, 1920);
  // The footage steps three levels between these two moments; the picture does not move.
  expect(Math.abs(luma(0.3) - luma(1.7))).toBeLessThan(3);
});

test("after the reveal the footage shows its own moment at the copy's time, not its first frame", () => {
  const luma = (t: number) => centreLuma(delayedPause, t, 1080, 1920);
  const source = (t: number) => centreLuma(longFootage, t, 160, 284);
  expect(source(3.2)).toBeGreaterThan(source(0) + 100);
  expect(Math.abs(luma(3.2) - source(3.2))).toBeLessThan(4);
});

test("the footage is held for the whole pause, then goes on from where it stopped", () => {
  const luma = (t: number) => centreLuma(delayedPause, t, 1080, 1920);
  const source = (t: number) => centreLuma(longFootage, t, 160, 284);
  const held = [luma(3.7), luma(4.5), luma(5.3)];
  for (const h of held) expect(Math.abs(h - held[0])).toBeLessThan(3);
  expect(Math.abs(held[0] - source(3.5))).toBeLessThan(30); // the frame at the pause point (the one before it is held)
  expect(Math.abs(luma(6.2) - source(4.2))).toBeLessThan(4); // 0.7 s into the pause's end: footage 4.2 s
});

test("the footage's sound runs in the delay, is silent during the pause and sounds after it", () => {
  expect(peakDb(delayedPause, 0.1, 1.8)).toBeGreaterThan(LOUD);
  expect(peakDb(delayedPause, 2.1, 1.2)).toBeGreaterThan(LOUD);
  expect(peakDb(delayedPause, 3.7, 1.6)).toBeLessThan(SILENT);
  expect(peakDb(delayedPause, 5.6, 1.2)).toBeGreaterThan(LOUD);
});

test("a banner's sound over footage with none is the copy's sound, only while the banner is shown", () => {
  expect(peakDb(silentFootage, 0, 0.9)).toBeLessThan(SILENT);
  expect(peakDb(silentFootage, 1.1, 0.8)).toBeGreaterThan(LOUD);
  expect(peakDb(silentFootage, 2.1, 1.8)).toBeLessThan(SILENT);
  const d = durations(silentFootage);
  expect(Math.abs((d.audio ?? 0) - d.video)).toBeLessThan(0.1);
  expect(d.video).toBeCloseTo(4, 0);
});

test("a banner without sound leaves the footage's sound as it was", () => {
  expect(peakDb(soundOnBanner, 1.1, 1.8)).toBeGreaterThan(LOUD);
  expect(peakDb(soundOnBanner, 0.1, 0.8)).toBeGreaterThan(LOUD);
});

test("a banner with sound over footage with sound mixes both and does not clip", () => {
  expect(peakDb(mixed, 0.1, 0.8)).toBeGreaterThan(LOUD);
  expect(peakDb(mixed, 1.1, 0.8)).toBeGreaterThan(LOUD);
  expect(peakDb(mixed, 0, 3)).toBeLessThan(-0.2);
  const d = durations(mixed);
  expect(Math.abs((d.audio ?? 0) - d.video)).toBeLessThan(0.1);
});

test("a banner without sound over footage without sound gives a file with no audio track", () => {
  expect(durations(noSoundAtAll).audio).toBeNull();
});

test("the banner shows where it is laid and not before", () => {
  // The red corner square of the banner, at the top-left of the 160x284 frame.
  const corner = (file: string, t: number) => {
    const r = spawnSync(FFMPEG, [
      "-v", "error", "-ss", String(t), "-i", file, "-frames:v", "1",
      "-vf", "crop=4:4:2:2,scale=1:1,format=rgb24", "-f", "rawvideo", "-",
    ]);
    return [r.stdout[0], r.stdout[1], r.stdout[2]];
  };
  const [rBefore] = corner(soundOnBanner, 0.5);
  const [rDuring, gDuring] = corner(soundOnBanner, 1.5);
  expect(rDuring).toBeGreaterThan(150);
  expect(gDuring).toBeLessThan(80);
  expect(rBefore).toBeLessThan(150);
});

test("an iphone copy with a banner is still the QuickTime file the identity makes, with Apple's handler names", () => {
  const bytes = readFileSync(iphone);
  expect(bytes.subarray(4, 12).toString("latin1")).toBe("ftypqt  ");
  expect(bytes.includes(Buffer.from("Core Media Video"))).toBe(true);
  expect(bytes.includes(Buffer.from("Lavf"))).toBe(false);
});
