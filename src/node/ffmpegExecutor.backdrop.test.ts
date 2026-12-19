import { test, expect, beforeAll, afterAll } from "bun:test";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { FFMPEG } from "./ffmpegRun";
import { FfmpegExecutor } from "./ffmpegExecutor";
import { plainRecipe } from "../core/passthrough";
import { sampleRecipe } from "../core/sampler";
import type { MediaInfo, ResolvedCopyOptions } from "../core/types";

/**
 * The blurred backdrops rendered for real: a 4:3 clip that is red for its
 * first 1.5 s and blue after goes into the 9:16 canvas in the `original`
 * format, so the footage leaves wide bands above and below it that only the
 * backdrop fills. The canvas corners are read early and late.
 */

const W = 1080;
const H = 1920;
const exec = new FfmpegExecutor();
let dir: string;
let input: string;
let info: MediaInfo;

const opts = (backdrop: "firstFrame" | "video", delaySec?: number): ResolvedCopyOptions => ({
  strength: 1,
  exportFormat: "original",
  keepTrendAudio: false,
  allowMirror: false,
  targetDistance: 38,
  identity: "engine",
  edgeMode: "auto",
  distortion: false,
  distortionAxis: "h",
  distortionStrength: 0,
  firstFrame: { mode: "off" },
  frame: { backgrounds: [], backdrop, ...(delaySec ? { delaySec } : {}) },
});

/** The RGB of the four canvas corners of the frame at `sec`, read as BT.709 limited range. */
function cornersAt(file: string, sec: number): number[][] {
  const r = spawnSync(
    FFMPEG,
    [
      "-v", "error", "-ss", String(sec), "-i", file, "-frames:v", "1",
      "-vf", "scale=in_range=tv:in_color_matrix=bt709:out_range=pc,format=rgb24",
      "-f", "rawvideo", "-",
    ],
    { maxBuffer: W * H * 3 + 1024 }
  );
  expect(r.status).toBe(0);
  return ([[4, 4], [W - 5, 4], [4, H - 5], [W - 5, H - 5]] as const).map(([x, y]) => {
    const at = (y * W + x) * 3;
    return [r.stdout[at], r.stdout[at + 1], r.stdout[at + 2]];
  });
}

const reddish = ([r, g, b]: number[]) => r > b + 40 && r + g + b > 90;
const bluish = ([r, g, b]: number[]) => b > r + 40 && r + g + b > 90;

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "uniq-backdrop-"));
  input = join(dir, "in.mp4");
  const made = spawnSync(FFMPEG, [
    "-y", "-v", "error",
    "-f", "lavfi", "-i", "color=c=0xc03020:s=320x240:r=15:d=1.5",
    "-f", "lavfi", "-i", "color=c=0x2050c0:s=320x240:r=15:d=1.5",
    "-f", "lavfi", "-i", "sine=frequency=440:duration=3",
    "-filter_complex", "[0:v][1:v]concat=n=2:v=1:a=0[v]", "-map", "[v]", "-map", "2:a",
    "-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "aac", "-shortest", input,
  ]);
  expect(made.status).toBe(0);
  info = await exec.probe(input);
}, 60_000);

afterAll(() => rmSync(dir, { recursive: true, force: true }));

test("blurred first frame, uniquifying off: the bands carry the footage's first colour and keep it", async () => {
  const out = join(dir, "first.mp4");
  const recipe = plainRecipe(opts("firstFrame"), info, 7);
  await exec.render(input, info, recipe, out);
  const early = cornersAt(out, 0.3);
  const late = cornersAt(out, 2.5);
  for (const px of early) expect(reddish(px)).toBe(true);
  late.forEach((px, i) => px.forEach((v, c) => expect(Math.abs(v - early[i][c])).toBeLessThan(5)));
}, 120_000);

test("blurred video behind a delayed frame: the bands carry the footage's colour as it changes", async () => {
  const out = join(dir, "video.mp4");
  const recipe = sampleRecipe(opts("video", 1), 7, 1, 3);
  await exec.render(input, info, recipe, out);
  for (const px of cornersAt(out, 0.3)) expect(reddish(px)).toBe(true);
  for (const px of cornersAt(out, 2.5)) expect(bluish(px)).toBe(true);
}, 120_000);
