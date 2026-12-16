import { afterAll, beforeAll, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { FFMPEG } from "./ffmpegRun";
import { inspectBanner } from "./banner";
import { findBannerBox } from "./bannerBox";
import { FfmpegExecutor } from "./ffmpegExecutor";
import { WHOLE_PICTURE } from "../core/bannerPlace";

let dir = "";
const probe = (path: string) => new FfmpegExecutor().probe(path);

function ffmpeg(args: string[]): void {
  const r = spawnSync(FFMPEG, ["-v", "error", "-y", ...args], { encoding: "buffer" });
  if (r.status !== 0) throw new Error("ffmpeg failed: " + r.stderr.toString());
}

beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), "banner-box-"));
  // A green screen with a gold card in its middle: x 100..220, y 80..160 of 320x240.
  ffmpeg([
    "-f", "lavfi", "-i", "color=c=0x00b140:s=320x240:d=1:r=10,drawbox=x=100:y=80:w=120:h=80:color=gold:t=fill,format=yuv420p",
    "-c:v", "libx264", join(dir, "card.mp4"),
  ]);
  ffmpeg(["-f", "lavfi", "-i", "testsrc=s=320x240:d=1:r=10,format=yuv420p", "-c:v", "libx264", join(dir, "opaque.mp4")]);
});
afterAll(() => rmSync(dir, { recursive: true, force: true }));

test("the card of a green screen banner is where the gold box is, not the whole canvas", async () => {
  const file = join(dir, "card.mp4");
  const { info, key } = await inspectBanner(file, probe);
  const box = await findBannerBox(file, info, key);
  expect(box.x).toBeCloseTo(100 / 320, 1);
  expect(box.y).toBeCloseTo(80 / 240, 1);
  expect(box.w).toBeCloseTo(120 / 320, 1);
  expect(box.h).toBeCloseTo(80 / 240, 1);
});

test("a banner with no backdrop to key is its whole picture", async () => {
  const file = join(dir, "opaque.mp4");
  const { info, key } = await inspectBanner(file, probe);
  expect(await findBannerBox(file, info, key)).toEqual(WHOLE_PICTURE);
});
