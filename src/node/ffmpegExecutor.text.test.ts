import { test, expect, beforeAll, afterAll } from "bun:test";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { FFMPEG } from "./ffmpegRun";
import { FfmpegExecutor } from "./ffmpegExecutor";
import { placeText } from "../core/textPlace";
import { plainRecipe } from "../core/passthrough";
import type { ResolvedCopyOptions, TextLayer } from "../core/types";

/**
 * Captions rendered for real. A caption is a transparent PNG; what the copy
 * shows must be its colour (the conversion to BT.709 is easy to get wrong),
 * where `placeText` puts it, only in its time, and, scaled down, with no dark
 * outline round it.
 */

const exec = new FfmpegExecutor({ platform: "linux" });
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

const W = 160;
const H = 284;
/** The picture is 1600x800 with the colour in the middle three quarters of it, both ways. */
const PIC = { w: 1600, h: 800 };
const RECT = { x: 0.125, y: 0.25, w: 0.75, h: 0.5 };

/** A caption PNG: a `colour` rectangle over transparency (the pixels outside it are 0,0,0,0). */
function makePng(file: string, colour: string): void {
  ff([
    "-f", "lavfi", "-i", `color=c=black@0:s=${PIC.w}x${PIC.h}:d=1,format=rgba,drawbox=x=${PIC.w * RECT.x}:y=${PIC.h * RECT.y}:w=${PIC.w * RECT.w}:h=${PIC.h * RECT.h}:color=${colour}@1:t=fill:replace=1`,
    "-frames:v", "1", file,
  ]);
}

/** One frame of `file` at `t`, as RGB the way a player reads a BT.709 file. */
function frameAt(file: string, t: number): Uint8Array {
  const r = spawnSync(FFMPEG, [
    "-v", "error", "-ss", String(t), "-i", file, "-frames:v", "1",
    "-vf", "scale=in_range=tv:in_color_matrix=bt709:out_range=pc,format=rgb24", "-f", "rawvideo", "-",
  ]);
  return new Uint8Array(r.stdout);
}

const pixel = (px: Uint8Array, x: number, y: number): [number, number, number] => {
  const o = (y * W + x) * 3;
  return [px[o], px[o + 1], px[o + 2]];
};

/** The box around the pixels `match` accepts. */
function boxOf(px: Uint8Array, match: (p: [number, number, number]) => boolean): { x: number; y: number; w: number; h: number } {
  let x0 = W, y0 = H, x1 = -1, y1 = -1;
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      if (match(pixel(px, x, y))) {
        x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y);
      }
    }
  }
  return { x: x0, y: y0, w: x1 + 1 - x0, h: y1 + 1 - y0 };
}

const caption = (file: string, at: { x: number; y: number }, fromSec = 0, toSec: number | null = null): TextLayer => ({
  path: path(file), w: PIC.w, h: PIC.h, at, fromSec, toSec,
});

async function render(input: string, out: string, texts: TextLayer[]): Promise<void> {
  const info = await exec.probe(path(input));
  await exec.render(path(input), info, plainRecipe({ ...baseOpts, texts }, info, 1), path(out));
}

const isRed = (p: [number, number, number]) => p[0] > 200 && p[1] < 110 && p[2] < 110;
const isBlue = (p: [number, number, number]) => p[2] > 200 && p[0] < 80;

let red: TextLayer;
let blue: TextLayer;

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "text-render-"));
  red = caption("red.png", { x: 0.5, y: 0.7 });
  blue = caption("blue.png", { x: 0.5, y: 0.2 }, 1, 2);
  const clip = (name: string, colour: string) =>
    ff(["-f", "lavfi", "-i", `color=c=${colour}:s=${W}x${H}:r=15:d=3,format=yuv420p`, "-an", "-c:v", "libx264", "-pix_fmt", "yuv420p", path(name)]);
  clip("grey.mp4", "0x606060");
  clip("white.mp4", "white");
  makePng(path("red.png"), "0xff3b30");
  makePng(path("blue.png"), "0x0a84ff");
  makePng(path("white.png"), "white");
  await render("grey.mp4", "grey-out.mp4", [red, blue]);
  await render("white.mp4", "white-out.mp4", [caption("white.png", { x: 0.5, y: 0.5 })]);
}, 120_000);
afterAll(() => rmSync(dir, { recursive: true, force: true }));

test("a caption's colour comes out as it was drawn", () => {
  const p = placeText({ w: W, h: H }, PIC, red.at);
  const [r, g, b] = pixel(frameAt(path("grey-out.mp4"), 0.5), p.card.x + p.card.w / 2, p.card.y + p.card.h / 2);
  expect(Math.abs(r - 255)).toBeLessThanOrEqual(6);
  expect(Math.abs(g - 0x3b)).toBeLessThanOrEqual(6);
  expect(Math.abs(b - 0x30)).toBeLessThanOrEqual(6);
}, 60_000);

test("a caption lands where placeText says", () => {
  const { card } = placeText({ w: W, h: H }, PIC, red.at);
  const got = boxOf(frameAt(path("grey-out.mp4"), 0.5), isRed);
  expect(Math.abs(got.x - (card.x + RECT.x * card.w))).toBeLessThanOrEqual(3);
  expect(Math.abs(got.y - (card.y + RECT.y * card.h))).toBeLessThanOrEqual(3);
  expect(Math.abs(got.w - RECT.w * card.w)).toBeLessThanOrEqual(3);
  expect(Math.abs(got.h - RECT.h * card.h)).toBeLessThanOrEqual(3);
}, 60_000);

test("a caption with a time is shown in it and not before or after", () => {
  const seen = (t: number) => boxOf(frameAt(path("grey-out.mp4"), t), isBlue).w > 0;
  expect([seen(0.5), seen(1.4), seen(2.5)]).toEqual([false, true, false]);
}, 60_000);

test("a caption with no time is there from the first frame to the last", () => {
  const seen = (t: number) => boxOf(frameAt(path("grey-out.mp4"), t), isRed).w > 0;
  expect([seen(0), seen(2.9)]).toEqual([true, true]);
}, 60_000);

test("white letters on white leave no dark outline when scaled down", () => {
  const { card } = placeText({ w: W, h: H }, PIC, { x: 0.5, y: 0.5 });
  const px = frameAt(path("white-out.mp4"), 1);
  const [br, bg, bb] = pixel(px, 2, 2);
  let darkest = 255;
  for (let y = card.y - 2; y < card.y + card.h + 2; y++) {
    for (let x = card.x - 2; x < card.x + card.w + 2; x++) darkest = Math.min(darkest, ...pixel(px, x, y));
  }
  expect(Math.min(br, bg, bb)).toBeGreaterThan(240);
  expect(darkest).toBeGreaterThanOrEqual(Math.min(br, bg, bb) - 6);
}, 60_000);
