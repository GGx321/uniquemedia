import { test, expect, beforeAll, afterAll } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { FfmpegExecutor } from "./ffmpegExecutor";
import { FFMPEG } from "./ffmpegRun";
import { passthroughRecipe } from "../core/passthrough";
import type { Recipe } from "../core/types";

/** Real clips whose tone starts at a known moment relative to the picture. */
let dir: string;
const exec = new FfmpegExecutor();
const path = (name: string): string => join(dir, name);

function ffmpeg(args: string[]): void {
  const r = spawnSync(FFMPEG, ["-v", "error", "-y", ...args], { encoding: "buffer" });
  if (r.status !== 0) throw new Error(r.stderr.toString());
}

/** A 5 s picture with a 1 kHz tone that starts `toneAtSec` after the picture. */
function clip(name: string, toneAtSec: number): string {
  const out = path(name);
  ffmpeg([
    "-f", "lavfi", "-i", "testsrc=d=5:s=320x240:r=30",
    ...(toneAtSec > 0 ? ["-itsoffset", String(toneAtSec)] : []),
    "-f", "lavfi", "-i", `sine=f=1000:d=${5 - toneAtSec}`,
    "-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "aac", out,
  ]);
  return out;
}

/** Seconds into the copy at which its sound first rises above silence. */
function toneOnsetSec(file: string): number {
  const r = spawnSync(FFMPEG, ["-v", "error", "-i", file, "-vn", "-ac", "1", "-ar", "8000", "-f", "s16le", "-"], {
    maxBuffer: 64 * 1024 * 1024,
  });
  const pcm = new Int16Array(r.stdout.buffer, r.stdout.byteOffset, Math.floor(r.stdout.length / 2));
  const first = pcm.findIndex((s) => Math.abs(s) > 3000);
  return first / 8000;
}

async function copyOnset(name: string, tweak: (r: Recipe) => Recipe = (r) => r): Promise<number> {
  const input = path(name);
  const info = await exec.probe(input);
  const out = path(`out-${name}-${Math.random().toString(36).slice(2)}.mp4`);
  await exec.render(input, info, tweak(passthroughRecipe(info, "clean", 1)), out);
  return toneOnsetSec(out);
}

beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), "uniq-lag-"));
  clip("together.mp4", 0);
  clip("late.mp4", 0.5);
});
afterAll(() => rmSync(dir, { recursive: true, force: true }));

test("a sound that starts with the picture still starts with the picture in the copy", async () => {
  expect(await copyOnset("together.mp4")).toBeLessThan(0.05);
});

test("a sound that starts 0.5 s after the picture starts there in the copy too", async () => {
  expect(await copyOnset("late.mp4")).toBeGreaterThan(0.44);
  expect(await copyOnset("late.mp4")).toBeLessThan(0.54);
});

test("the late start is kept through speed segments, scaled by the first one's speed", async () => {
  const onset = await copyOnset("late.mp4", (r) => ({
    ...r,
    segments: [{ fraction: 0.5, speed: 1.25 }, { fraction: 0.5, speed: 1 }],
  }));
  expect(onset).toBeGreaterThan(0.34);
  expect(onset).toBeLessThan(0.43);
});
