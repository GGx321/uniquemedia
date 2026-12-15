import { test, expect, beforeAll, afterAll } from "bun:test";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { FfmpegExecutor } from "./ffmpegExecutor";
import { FFMPEG } from "./ffmpegRun";

let dir = "";
let longSound = "";
const executor = new FfmpegExecutor();

function makeClip(path: string, pictureSec: number, soundSec: number) {
  const r = spawnSync(FFMPEG, [
    "-v", "error", "-y",
    "-f", "lavfi", "-i", `testsrc=s=160x120:d=${pictureSec}:r=10`,
    "-f", "lavfi", "-i", `sine=f=440:d=${soundSec}`,
    "-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "aac", path,
  ]);
  if (r.status !== 0) throw new Error(r.stderr.toString());
}

beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), "long-sound-"));
  longSound = join(dir, "long-sound.mp4");
  makeClip(longSound, 3, 4.2);
});
afterAll(() => rmSync(dir, { recursive: true, force: true }));

test("a picture shorter than its sound is sampled inside the picture", async () => {
  const info = await executor.probe(longSound);
  expect(info.durationSec).toBeGreaterThan(4);
  expect(info.pictureSec).toBeLessThan(3.2);
  const frames = await executor.extractGrayFrames(longSound, 4);
  expect(frames).toHaveLength(4);
});

test("a clip whose picture is as long as the container is sampled where it always was", async () => {
  const even = join(dir, "even.mp4");
  makeClip(even, 3, 3);
  const info = await executor.probe(even);
  expect("pictureSec" in info).toBe(false);
  const frames = await executor.extractGrayFrames(even, 3);
  expect(frames).toHaveLength(3);
});
