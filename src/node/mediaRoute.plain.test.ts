import { afterAll, beforeAll, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as route from "./mediaRoute";
import { routeForKind, uniquifyRoute, type Backends, type MediaBackend, type PhotoBackend } from "./mediaRoute";
import { FFMPEG } from "./ffmpegRun";
import { bannerFit, recipeTimeline } from "../core/timeline";
import type { MediaInfo, Recipe, StartOptions } from "../core/types";
import type { PhotoRecipe } from "../core/photo/types";

const NOW = 1_780_000_000_000;
const videoInfo: MediaInfo = { kind: "video", durationSec: 5, width: 320, height: 240, hasAudio: true };
const photoInfo: MediaInfo = { kind: "photo", durationSec: 0, width: 640, height: 480, hasAudio: false };

/** Records what the pipeline asked of it; no ffmpeg. */
class Fake<R> implements MediaBackend<R> {
  recipes: R[] = [];
  grayCalls: Array<number[] | undefined> = [];
  constructor(private readonly info: MediaInfo) {}
  async probe(): Promise<MediaInfo> { return this.info; }
  async render(_i: string, _info: MediaInfo, recipe: R): Promise<void> { this.recipes.push(recipe); }
  async extractGrayFrames(_i: string, count: number, times?: number[]): Promise<Uint8Array[]> {
    this.grayCalls.push(times);
    return Array.from({ length: count }, () => new Uint8Array(64 * 64));
  }
  async extractThumbnail(): Promise<string> { return ""; }
  async sampleEdgeColor(): Promise<string> { return "0x000000"; }
  cancel(): void {}
  async warmup(): Promise<void> {}
  async replace(): Promise<void> {}
  async discard(): Promise<void> {}
}

function fakes(): { backends: Backends; video: Fake<Recipe>; photo: Fake<PhotoRecipe> & PhotoBackend } {
  const video = new Fake<Recipe>(videoInfo);
  const photo = new Fake<PhotoRecipe>(photoInfo);
  return { backends: { video, photo }, video, photo };
}

const base: StartOptions = {
  strength: 1, exportFormat: "original", allowMirror: false, targetDistance: 30, identity: "engine", edgeMode: "crop",
};

let dir = "";
let pack = "";
let bannerPath = "";
beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), "route-plain-"));
  pack = join(dir, "pack");
  mkdirSync(pack);
  writeFileSync(join(pack, "one.jpg"), "x");
  writeFileSync(join(pack, "CREDITS.json"), JSON.stringify([{ file: "one.jpg" }]));
  bannerPath = join(dir, "banner.mp4");
  const r = spawnSync(FFMPEG, [
    "-v", "error", "-y", "-f", "lavfi", "-i", "color=c=0x00ff00:s=160x120:d=1:r=10,drawbox=x=40:y=30:w=80:h=60:color=0xffe680:t=fill,format=yuv420p",
    "-c:v", "libx264", "-an", bannerPath,
  ]);
  if (r.status !== 0) throw new Error(r.stderr.toString());
});
afterAll(() => rmSync(dir, { recursive: true, force: true }));

const run = (b: Backends, o: StartOptions, count = 1, extra: Partial<route.RouteBatchConfig> = {}) =>
  uniquifyRoute(routeForKind("video", b), "SOURCE", o, count, { seedBase: 1, nowMs: NOW, outputPath: (i) => `out_${i}.mp4`, ...extra });

test("without «Уникализация» a video copy gets the 1:1 recipe and no distance check", async () => {
  const { backends, video } = fakes();
  const results = await run(backends, { ...base, uniquify: false }, 2);
  expect(video.recipes.map((r) => [r.segments, r.video.map((op) => op.id), r.audio])).toEqual([
    [[{ fraction: 1, speed: 1 }], ["encode"], []],
    [[{ fraction: 1, speed: 1 }], ["encode"], []],
  ]);
  expect(video.grayCalls).toEqual([]);
  expect(results.every((r) => r.verify === undefined)).toBe(true);
});

test("without «Уникализация» a still keeps the chosen format and has no operations", async () => {
  const { backends, photo } = fakes();
  await uniquifyRoute(routeForKind("photo", backends), "SOURCE", { ...base, uniquify: false, exportFormat: "square" }, 1, {
    seedBase: 1, nowMs: NOW, outputPath: () => "out.jpg",
  });
  expect(photo.recipes[0]).toMatchObject({ exportFormat: "square", ops: [] });
  expect(photo.grayCalls).toEqual([]);
});

test("the video volume reaches the recipe", async () => {
  const { backends, video } = fakes();
  await run(backends, { ...base, uniquify: false, videoVolume: 0.4 });
  expect(video.recipes[0].videoVolume).toBe(0.4);
});

test("a volume outside 0..1 is refused in words, before any render", async () => {
  for (const bad of [-0.1, 1.01, Number.NaN]) {
    const { backends, video } = fakes();
    await expect(run(backends, { ...base, videoVolume: bad })).rejects.toThrow(/Громкость видео/);
    expect(video.recipes).toEqual([]);
  }
});

test("the frame delay reaches the recipe, and is refused when negative, not a number or past a minute", async () => {
  const { backends, video } = fakes();
  await run(backends, { ...base, uniquify: false, frame: true, frameDelaySec: 3 }, 1, { framePackDir: pack });
  expect(video.recipes[0].frame?.delaySec).toBe(3);
  for (const bad of [-1, Number.NaN, 60.5]) {
    await expect(run(fakes().backends, { ...base, frame: true, frameDelaySec: bad }, 1, { framePackDir: pack })).rejects.toThrow(/Задержка/);
  }
});

test("a uniquified copy with a delay is read at the footage's own moments", async () => {
  const { backends, video } = fakes();
  await run(backends, { ...base, frame: true, frameDelaySec: 2 }, 1, { framePackDir: pack });
  const times = video.grayCalls.find((t) => t !== undefined);
  expect(times).toHaveLength(4);
  expect(Math.min(...(times ?? [0]))).toBeGreaterThan(2);
});

test("a distortion axis the type does not know is refused", async () => {
  const bogus: unknown = "diagonal";
  const axisOpts = { ...base, distortion: true, distortionStrength: 0.5, distortionAxis: typeof bogus === "string" ? bogus : "h" };
  // Typed `string` here on purpose: this is what an IPC payload looks like.
  await expect(run(fakes().backends, axisOpts as StartOptions)).rejects.toThrow(/distort-axis/);
});

test("a banner is resolved and laid into every copy", async () => {
  const { backends, video } = fakes();
  await run(backends, { ...base, uniquify: false, banner: { path: bannerPath, atSec: 1, volume: 0.5, pauseVideo: false } }, 2);
  expect(video.recipes).toHaveLength(2);
  for (const r of video.recipes) expect(r.banner).toMatchObject({ path: bannerPath, atSec: 1, volume: 0.5, key: { mode: "chroma" } });
});

test("a banner the drawn speeds would leave hanging is brought back to fit", async () => {
  const { backends, video } = fakes();
  // The fake probes every file as 5 s, so this banner ends exactly at the footage's end at speed 1:
  // any slower-than-nominal draw must be undone.
  await run(backends, { ...base, banner: { path: bannerPath, atSec: 0, volume: 1, pauseVideo: false } }, 3);
  expect(video.recipes.length).toBeGreaterThanOrEqual(3);
  for (const r of video.recipes) {
    expect(r.banner).toBeDefined();
    expect(bannerFit(recipeTimeline(r, videoInfo)).fits).toBe(true);
  }
});

test("a still drops every video-only option and does not validate them", async () => {
  const { backends, photo } = fakes();
  const o: StartOptions = {
    ...base, uniquify: false, videoVolume: 9, frame: true, frameDelaySec: -4, keepTrendAudio: true,
    banner: { path: "/no/such/banner.webm", atSec: -1, volume: 7, pauseVideo: true },
  };
  await uniquifyRoute(routeForKind("photo", backends), "SOURCE", o, 1, { seedBase: 1, nowMs: NOW, outputPath: () => "out.jpg" });
  expect(photo.recipes).toHaveLength(1);
});

test("what belongs to the batch is resolved once and reused by every file", async () => {
  const { backends, video } = fakes();
  const o: StartOptions = { ...base, uniquify: false, frame: true, frameDelaySec: 1, banner: { path: bannerPath, atSec: 0, volume: 1, pauseVideo: false } };
  const shared = await route.resolveBatchShared(o, backends, pack);
  // The banner and the pack are gone by the time the files run: only `shared` can supply them.
  const gone: StartOptions = { ...o, banner: { path: "/no/such.webm", atSec: 0, volume: 1, pauseVideo: false } };
  await run(backends, gone, 1, { shared, framePackDir: "/no/such/pack" });
  await run(backends, gone, 1, { shared, framePackDir: "/no/such/pack" });
  expect(video.recipes.map((r) => [r.banner?.path, r.frame?.background])).toEqual([
    [bannerPath, join(pack, "one.jpg")],
    [bannerPath, join(pack, "one.jpg")],
  ]);
});
