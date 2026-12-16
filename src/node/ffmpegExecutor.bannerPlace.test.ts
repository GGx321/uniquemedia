import { test, expect, beforeAll, afterAll } from "bun:test";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { FFMPEG } from "./ffmpegRun";
import { FfmpegExecutor } from "./ffmpegExecutor";
import { resolveBanner } from "./banner";
import { placeBanner } from "../core/bannerPlace";
import { outputSize } from "../core/videoGraph";
import { plainRecipe } from "../core/passthrough";
import type { ResolvedCopyOptions } from "../core/types";

/**
 * A resized and moved banner rendered for real: the red card of a green
 * screen clip must land in the frame where `placeBanner` says, and not where
 * the unmoved banner puts it.
 */

const exec = new FfmpegExecutor();
let dir: string;
const path = (name: string) => join(dir, name);

function ff(args: string[]): void {
  const r = spawnSync(FFMPEG, ["-y", "-v", "error", ...args]);
  if (r.status !== 0) throw new Error(`ffmpeg failed: ${r.stderr.toString()}`);
}

const baseOpts: ResolvedCopyOptions = {
  strength: 1, exportFormat: "original", keepTrendAudio: true, allowMirror: false, targetDistance: 38,
  identity: "engine", edgeMode: "auto", distortion: false, distortionAxis: "h", distortionStrength: 0,
  firstFrame: { mode: "off" },
};

/** The box around the red pixels of the frame at `t`, in pixels. */
function redBox(file: string, t: number, w: number, h: number): { x: number; y: number; w: number; h: number } {
  const r = spawnSync(FFMPEG, ["-v", "error", "-ss", String(t), "-i", file, "-frames:v", "1", "-vf", "format=rgb24", "-f", "rawvideo", "-"]);
  const px = r.stdout;
  let x0 = w, y0 = h, x1 = -1, y1 = -1;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const o = (y * w + x) * 3;
      if (px[o] > 170 && px[o + 1] < 90 && px[o + 2] < 90) {
        x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y);
      }
    }
  }
  return { x: x0, y: y0, w: x1 + 1 - x0, h: y1 + 1 - y0 };
}

beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), "banner-place-"));
  ff(["-f", "lavfi", "-i", "nullsrc=s=160x284:r=15:d=3,geq=lum=90:cb=128:cr=128,format=yuv420p", "-an", "-c:v", "libx264", "-pix_fmt", "yuv420p", path("in.mp4")]);
  // A card in the middle of a green 9:16 picture, as the owner's banners are.
  ff([
    "-f", "lavfi", "-i", "color=c=0x00FE00:s=108x192:r=15:d=3,drawbox=x=24:y=76:w=60:h=40:color=red:t=fill",
    "-an", "-c:v", "libx264", "-pix_fmt", "yuv420p", path("banner.mp4"),
  ]);
});
afterAll(() => rmSync(dir, { recursive: true, force: true }));

async function renderWith(size: number | undefined, at: { x: number; y: number } | null | undefined) {
  const info = await exec.probe(path("in.mp4"));
  const banner = await resolveBanner(
    { path: path("banner.mp4"), atSec: 0, volume: 1, pauseVideo: false, ...(size !== undefined ? { size } : {}), ...(at !== undefined ? { at } : {}) },
    (p) => exec.probe(p)
  );
  const recipe = plainRecipe({ ...baseOpts, banner }, info, 1);
  const out = path(`out-${size}-${at ? `${at.x}-${at.y}` : "none"}.mp4`);
  await exec.render(path("in.mp4"), info, recipe, out);
  return { out, banner, frame: outputSize(recipe, info) };
}

test("a card moved to a corner and shrunk lands where placeBanner says, far from the old place", async () => {
  const { out, banner, frame } = await renderWith(0.6, { x: 0.8, y: 0.2 });
  const want = placeBanner(frame, { w: banner.info.width, h: banner.info.height }, banner.box!, banner).card;
  const got = redBox(out, 1, frame.w, frame.h);
  expect(Math.abs(got.x - want.x)).toBeLessThanOrEqual(3);
  expect(Math.abs(got.y - want.y)).toBeLessThanOrEqual(3);
  expect(Math.abs(got.w - want.w)).toBeLessThanOrEqual(3);
  expect(Math.abs(got.h - want.h)).toBeLessThanOrEqual(3);
  // The unmoved banner has it in the middle of the frame: well below this one.
  expect(got.y + got.h / 2).toBeLessThan(frame.h * 0.35);
}, 60_000);

test("a banner that is not moved keeps its card where the file has it", async () => {
  const { out, frame } = await renderWith(undefined, undefined);
  const got = redBox(out, 1, frame.w, frame.h);
  expect(Math.abs(got.y + got.h / 2 - frame.h / 2)).toBeLessThanOrEqual(4);
}, 60_000);
