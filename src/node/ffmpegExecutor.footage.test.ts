import { test, expect, beforeAll, afterAll, describe } from "bun:test";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { FFMPEG, FFPROBE } from "./ffmpegRun";
import { FfmpegExecutor } from "./ffmpegExecutor";
import { plainRecipe } from "../core/passthrough";
import { sampleRecipe } from "../core/sampler";
import { renderSourceProxy } from "./previewProxy";
import type { Recipe, ResolvedBanner, ResolvedCopyOptions } from "../core/types";

/**
 * What a copy does with footage whose picture is shorter than its container
 * (the sound runs on), and with a phone clip that carries a rotation, rendered
 * for real on tiny synthetic files.
 */

const exec = new FfmpegExecutor();
let dir: string;
const path = (name: string) => join(dir, name);

function ff(args: string[]): void {
  const r = spawnSync(FFMPEG, ["-y", "-v", "error", ...args]);
  if (r.status !== 0) throw new Error(`ffmpeg failed: ${r.stderr.toString()}`);
}

/** A picture `pictureSec` long at `fps`, with sound `soundSec` long. */
function makeClip(name: string, pictureSec: number, soundSec: number, fps = 30): string {
  const out = path(name);
  ff([
    "-f", "lavfi", "-i", `nullsrc=s=160x284:r=${fps}:d=${pictureSec},geq=lum='40+25*floor(2*T)':cb=128:cr=128,format=yuv420p`,
    "-f", "lavfi", "-i", `sine=frequency=440:duration=${soundSec}`,
    "-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "aac", out,
  ]);
  return out;
}

function makeBanner(name: string, seconds: number): string {
  const out = path(name);
  ff([
    "-f", "lavfi", "-i", `color=c=0x00FE00:s=108x192:r=15:d=${seconds},drawbox=x=0:y=0:w=20:h=20:color=red:t=fill`,
    "-an", "-c:v", "libx264", "-pix_fmt", "yuv420p", out,
  ]);
  return out;
}

function durations(file: string): { video: number; audio: number } {
  const r = spawnSync(FFPROBE, ["-v", "error", "-print_format", "json", "-show_entries", "stream=codec_type,duration", file]);
  const j = JSON.parse(r.stdout.toString()) as { streams: { codec_type: string; duration?: string }[] };
  const of = (type: string) => Number(j.streams.find((s) => s.codec_type === type)?.duration);
  return { video: of("video"), audio: of("audio") };
}

/** Red of the banner's corner square at `t`, in the 160x284 frame. */
function redAt(file: string, t: number): number {
  const r = spawnSync(FFMPEG, [
    "-v", "error", "-ss", String(t), "-i", file, "-frames:v", "1",
    "-vf", "crop=4:4:2:2,scale=1:1,format=rgb24", "-f", "rawvideo", "-",
  ]);
  return r.stdout[0] ?? 0;
}

const baseOpts: ResolvedCopyOptions = {
  strength: 1, exportFormat: "original", keepTrendAudio: true, allowMirror: false, targetDistance: 38,
  identity: "engine", edgeMode: "auto", distortion: false, distortionAxis: "h", distortionStrength: 0,
  firstFrame: { mode: "off" },
};

async function pausingBanner(file: string, atSec: number): Promise<ResolvedBanner> {
  return { path: file, atSec, volume: 1, pauseVideo: true, info: await exec.probe(file), key: { mode: "chroma", color: "0x00FE00" } };
}

async function renderWithPause(input: string, banner: string, atSec: number, name: string) {
  const info = await exec.probe(input);
  const recipe = plainRecipe({ ...baseOpts, banner: await pausingBanner(banner, atSec) }, info, 1);
  const out = path(name);
  await exec.render(input, info, recipe, out);
  return out;
}

/** The picture's size as a player shows it. */
function sizeOf(file: string): [number, number] {
  const r = spawnSync(FFMPEG, ["-v", "error", "-i", file, "-frames:v", "1", "-f", "image2pipe", "-vcodec", "bmp", "-"]);
  const bmp = Buffer.from(r.stdout);
  return [bmp.readInt32LE(18), Math.abs(bmp.readInt32LE(22))];
}

/** A 320x180 file whose display matrix turns it upright as 180x320, the way a phone writes a portrait clip. */
function makeRotated(name: string): string {
  const flat = makeClip(`${name}-flat.mp4`, 2, 2);
  ff(["-i", flat, "-vf", "scale=320:180,setsar=1", "-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "copy", path(`${name}-small.mp4`)]);
  const out = path(name);
  ff(["-display_rotation", "90", "-i", path(`${name}-small.mp4`), "-c", "copy", out]);
  return out;
}

/** Mean level, in dB, of the sound between `from` and `from + len`. */
function meanDb(file: string, from: number, len: number): number {
  const r = spawnSync(FFMPEG, ["-ss", String(from), "-t", String(len), "-i", file, "-vn", "-af", "volumedetect", "-f", "null", "-"]);
  const m = /mean_volume: (-?[\d.]+) dB/.exec(r.stderr.toString());
  if (!m) throw new Error("no volumedetect output: " + r.stderr.toString().slice(-300));
  return Number(m[1]);
}

let banner: string;
beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), "uniq-footage-"));
  banner = makeBanner("banner.mp4", 1);
});
afterAll(() => rmSync(dir, { recursive: true, force: true }));

test("control: a pausing banner well inside the picture shows", async () => {
  const clip = makeClip("control.mp4", 3, 3.1);
  const out = await renderWithPause(clip, banner, 1, "control-out.mp4");
  expect(redAt(out, 1.5)).toBeGreaterThan(150);
  expect(redAt(out, 0.5)).toBeLessThan(150);
});

describe("a pausing banner near the end of footage whose sound outlasts its picture", () => {
  test("shows when the pause point is the picture's end and the container is longer", async () => {
    const clip = makeClip("long-sound.mp4", 3, 3.1);
    const out = await renderWithPause(clip, banner, 3, "long-sound-out.mp4");
    expect(redAt(out, 3.4)).toBeGreaterThan(150);
  });

  test("ends picture and sound together, a banner's length after the source", async () => {
    const clip = makeClip("long-sound2.mp4", 3, 3.1);
    const out = await renderWithPause(clip, banner, 3, "long-sound2-out.mp4");
    const d = durations(out);
    expect(Math.abs(d.video - 4)).toBeLessThan(0.15);
    expect(Math.abs(d.audio - d.video)).toBeLessThan(0.1);
  });

  test("shows when the pause point is a frame before the end of a 30 fps picture", async () => {
    const clip = makeClip("exact.mp4", 3, 3, 30);
    const out = await renderWithPause(clip, banner, 2.99, "exact-out.mp4");
    expect(redAt(out, 3.4)).toBeGreaterThan(150);
  });

  test("shows on a 24 fps source paused just before its last frame", async () => {
    const clip = makeClip("f24.mp4", 2, 2, 24);
    const out = await renderWithPause(clip, banner, 1.99, "f24-out.mp4");
    expect(redAt(out, 2.4)).toBeGreaterThan(150);
  });

  test("shows on a 25 fps source paused just before its last frame", async () => {
    const clip = makeClip("f25.mp4", 2, 2, 25);
    const out = await renderWithPause(clip, banner, 1.99, "f25-out.mp4");
    expect(redAt(out, 2.4)).toBeGreaterThan(150);
  });

  test("shows when the speeds of two segments leave the picture a hair over the pause point", async () => {
    const clip = makeClip("speeds.mp4", 3, 3.1);
    const info = await exec.probe(clip);
    const base = plainRecipe({ ...baseOpts, banner: await pausingBanner(banner, 3) }, info, 1);
    const recipe: Recipe = { ...base, segments: [{ fraction: 0.5, speed: 1.04 }, { fraction: 0.5, speed: 0.96 }] };
    const out = path("speeds-out.mp4");
    await exec.render(clip, info, recipe, out);
    expect(redAt(out, 3.4)).toBeGreaterThan(150);
  });
});

test("a plain banner over footage whose sound is 0.4 s longer ends picture and sound together", async () => {
  const clip = makeClip("tail.mp4", 3, 3.4);
  const info = await exec.probe(clip);
  const plain: ResolvedBanner = { ...(await pausingBanner(banner, 1)), pauseVideo: false };
  const out = path("tail-out.mp4");
  await exec.render(clip, info, plainRecipe({ ...baseOpts, banner: plain }, info, 1), out);
  const d = durations(out);
  expect(Math.abs(d.video - 3)).toBeLessThan(0.15);
  expect(Math.abs(d.audio - d.video)).toBeLessThan(0.1);
});

describe("a phone clip that is coded sideways and shown upright", () => {
  test("the fixture carries a rotation ffprobe can see and decodes upright", () => {
    const clip = makeRotated("rot-check.mp4");
    expect(sizeOf(clip)).toEqual([180, 320]);
    const r = spawnSync(FFPROBE, ["-v", "error", "-show_streams", "-select_streams", "v", clip]);
    expect(r.stdout.toString()).toContain("Display Matrix");
  });

  test("the probe reports the upright size", async () => {
    const info = await exec.probe(makeRotated("rot-probe.mp4"));
    expect([info.width, info.height]).toEqual([180, 320]);
  });

  test("a uniquified copy renders at the upright size instead of failing", async () => {
    const clip = makeRotated("rot-uniq.mp4");
    const info = await exec.probe(clip);
    const out = path("rot-uniq-out.mp4");
    await exec.render(clip, info, sampleRecipe(baseOpts, 1), out);
    const [w, h] = sizeOf(out);
    expect(h).toBeGreaterThan(w);
  });

  test("a plain copy with a banner in the original format keeps the upright frame", async () => {
    const clip = makeRotated("rot-plain.mp4");
    const info = await exec.probe(clip);
    const withBanner = { ...baseOpts, banner: { ...(await pausingBanner(banner, 0.5)), pauseVideo: false } };
    const out = path("rot-plain-out.mp4");
    await exec.render(clip, info, plainRecipe(withBanner, info, 1), out);
    expect(sizeOf(out)).toEqual([180, 320]);
    expect(redAt(out, 1)).toBeGreaterThan(150);
  });

  test("the preview proxy is the upright picture, not a squashed one", async () => {
    const clip = makeRotated("rot-proxy.mp4");
    const info = await exec.probe(clip);
    const proxy = await renderSourceProxy(clip, info);
    expect([proxy.width, proxy.height]).toEqual([180, 320]);
    writeFileSync(path("rot-proxy.mp4"), proxy.bytes);
    expect(sizeOf(path("rot-proxy.mp4"))).toEqual([180, 320]);
  });
});

describe("two mono sounds mixed together keep their full level", () => {
  let monoFootage: string;
  let monoBanner: string;

  beforeAll(() => {
    monoFootage = path("mono-footage.mp4");
    ff([
      "-f", "lavfi", "-i", "nullsrc=s=160x284:r=30:d=3,format=yuv420p",
      "-f", "lavfi", "-i", "sine=frequency=440:duration=3", "-ac", "1",
      "-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "aac", monoFootage,
    ]);
    monoBanner = path("mono-banner.mp4");
    ff([
      "-f", "lavfi", "-i", "color=c=0x00FE00:s=108x192:r=15:d=1,drawbox=x=0:y=0:w=20:h=20:color=red:t=fill",
      "-f", "lavfi", "-i", "sine=frequency=880:duration=1", "-ac", "1",
      "-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "aac", monoBanner,
    ]);
  });

  async function mix(over: Partial<ResolvedCopyOptions>, name: string): Promise<string> {
    const info = await exec.probe(monoFootage);
    const b = { ...(await pausingBanner(monoBanner, 0.5)), pauseVideo: false };
    const out = path(name);
    await exec.render(monoFootage, info, plainRecipe({ ...baseOpts, banner: b, ...over }, info, 1), out);
    return out;
  }

  test("the footage's sound is as loud as in the source while a banner's sound is mixed in", async () => {
    const out = await mix({}, "mono-mix-footage.mp4");
    // After the banner (0.5 s .. 1.5 s) only the footage is left.
    expect(Math.abs(meanDb(out, 2, 0.8) - meanDb(monoFootage, 2, 0.8))).toBeLessThan(0.7);
  });

  test("the banner's sound is as loud as in its file while footage sound is mixed in", async () => {
    const out = await mix({ videoVolume: 0 }, "mono-mix-banner.mp4");
    expect(Math.abs(meanDb(out, 0.6, 0.8) - meanDb(monoBanner, 0.1, 0.8))).toBeLessThan(0.7);
  });
});
