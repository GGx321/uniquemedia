import { test, expect, beforeAll, afterAll } from "bun:test";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import ffmpegPath from "ffmpeg-static";
import { FfmpegExecutor } from "./ffmpegExecutor";

/** A 4 s clip whose grey steps up every second, so a frame says when it is from. */
const FFMPEG = (ffmpegPath as string).replace("app.asar", "app.asar.unpacked");
const exec = new FfmpegExecutor();
let dir: string;
let clip: string;

beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), "uniq-times-"));
  clip = join(dir, "steps.mp4");
  const r = spawnSync(FFMPEG, [
    "-y", "-v", "error", "-f", "lavfi",
    "-i", "nullsrc=s=160x120:r=10:d=4,geq=lum='40+40*floor(T)':cb=128:cr=128,format=yuv420p",
    "-c:v", "libx264", "-pix_fmt", "yuv420p", clip,
  ]);
  expect(r.status).toBe(0);
});
afterAll(() => rmSync(dir, { recursive: true, force: true }));

const mean = (f: Uint8Array) => f.reduce((a, b) => a + b, 0) / f.length;

test("frames are read at the seconds given, one per entry", async () => {
  const frames = await exec.extractGrayFrames(clip, 2, [0.5, 3.5]);
  expect(frames).toHaveLength(2);
  expect(mean(frames[1])).toBeGreaterThan(mean(frames[0]) + 50);
});

test("a moment past the end is read from the last frame instead of failing", async () => {
  const frames = await exec.extractGrayFrames(clip, 1, [99]);
  expect(frames).toHaveLength(1);
  expect(frames[0].length).toBe(4096);
});

test("without moments the frames are the evenly spaced ones", async () => {
  const [first, last] = await exec.extractGrayFrames(clip, 2);
  const [explicitFirst, explicitLast] = await exec.extractGrayFrames(clip, 2, [1, 3]);
  expect(mean(first)).toBeCloseTo(mean(explicitFirst), 5);
  expect(mean(last)).toBeCloseTo(mean(explicitLast), 5);
});

test("the thumbnail is taken at half a second unless told otherwise", async () => {
  const early = await exec.extractThumbnail(clip);
  expect(await exec.extractThumbnail(clip, 0.5)).toBe(early);
  expect(await exec.extractThumbnail(clip, 3.5)).not.toBe(early);
});
