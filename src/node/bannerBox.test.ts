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
  // The same card on transparency instead of green.
  ffmpeg([
    "-f", "lavfi", "-i", "color=c=black@0:s=320x240:d=1:r=10,format=yuva420p,drawbox=x=100:y=80:w=120:h=80:color=gold@1:t=fill:replace=1",
    "-c:v", "libvpx-vp9", "-pix_fmt", "yuva420p", "-auto-alt-ref", "0", join(dir, "alpha.webm"),
  ]);
});
afterAll(() => rmSync(dir, { recursive: true, force: true }));

test.each(["card.mp4", "alpha.webm"])("the card of %s is where the gold box is, not the whole canvas", async (name) => {
  const file = join(dir, name);
  const { info, key } = await inspectBanner(file, probe);
  const box = await findBannerBox(file, info, key);
  // Within three pixels of the file: a lossy edge and the colour's half resolution.
  const near = (got: number, want: number, side: number) => expect(Math.abs(got * side - want)).toBeLessThanOrEqual(3);
  near(box.x, 100, 320);
  near(box.y, 80, 240);
  near(box.w, 120, 320);
  near(box.h, 80, 240);
});

test("a card that comes after the first seconds of a long banner is still found", async () => {
  const file = join(dir, "late.mp4");
  ffmpeg([
    "-f", "lavfi", "-i", "color=c=0x00b140:s=160x120:d=23:r=5,drawbox=x=40:y=40:w=80:h=40:color=gold:t=fill:enable='gte(t,21)',format=yuv420p",
    "-c:v", "libx264", file,
  ]);
  const { info, key } = await inspectBanner(file, probe);
  expect((await findBannerBox(file, info, key)).w).toBeCloseTo(0.5, 1);
});

test("a banner with no backdrop to key is its whole picture", async () => {
  const file = join(dir, "opaque.mp4");
  const { info, key } = await inspectBanner(file, probe);
  expect(await findBannerBox(file, info, key)).toEqual(WHOLE_PICTURE);
});
