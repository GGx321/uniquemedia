import { test, expect, beforeAll, afterAll } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { FfmpegExecutor } from "./ffmpegExecutor";
import { PhotoExecutor } from "./photoExecutor";
import { makeTestClip, makeTestPhoto } from "./testClip";
import { passthroughPhotoRecipe, passthroughRecipe } from "../core/passthrough";
import type { MediaInfo } from "../core/types";

let dir: string;
beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), "uniq-pass-"));
});
afterAll(() => rmSync(dir, { recursive: true, force: true }));

const info = (fps?: number): MediaInfo => ({
  kind: "video", durationSec: 2, width: 320, height: 240, hasAudio: true, ...(fps === undefined ? {} : { fps }),
});
const fpsOf = (fps?: number): unknown =>
  passthroughRecipe(info(fps), "engine", 1).video.find((o) => o.id === "encode")?.params.fps;

test("a video recipe keeps the source frame rate, rounded", () => {
  expect(fpsOf(29.97)).toBe(30);
  expect(fpsOf(15)).toBe(15);
});

test("a video recipe falls back to 30 fps when the source states none or a bad one", () => {
  expect(fpsOf(undefined)).toBe(30);
  expect(fpsOf(0)).toBe(30);
  expect(fpsOf(Number.NaN)).toBe(30);
});

test("a video recipe caps the frame rate at 60", () => {
  expect(fpsOf(120)).toBe(60);
  expect(fpsOf(60)).toBe(60);
});

test("a video recipe carries the identity and does no visual or audio work", () => {
  const recipe = passthroughRecipe(info(30), "iphone", 7);
  expect(recipe.identity).toBe("iphone");
  expect(recipe.exportFormat).toBe("original");
  expect(recipe.segments).toEqual([{ fraction: 1, speed: 1 }]);
  expect(recipe.video.map((o) => o.id)).toEqual(["encode"]);
  expect(recipe.audio).toEqual([]);
  expect(recipe.keepTrendAudio).toBe(true);
  expect(recipe.firstFrame).toEqual({ mode: "off" });
  expect(recipe.frame).toBeUndefined();
});

test("a photo recipe has no ops, keeps the framing and encodes at the best quality", () => {
  const recipe = passthroughPhotoRecipe(3);
  expect(recipe.ops).toEqual([]);
  expect(recipe.exportFormat).toBe("original");
  expect(recipe.encode).toEqual({ quality: 3, subsampling: "420" });
});

test("a real render keeps the size, duration and frame rate of the source", async () => {
  const exec = new FfmpegExecutor();
  const input = join(dir, "in.mp4");
  const output = join(dir, "out.mp4");
  makeTestClip(input); // 320x240, 15 fps, 2 s
  const src = await exec.probe(input);
  await exec.render(input, src, passthroughRecipe(src, "engine", 5), output);
  const out = await exec.probe(output);
  expect([out.width, out.height]).toEqual([320, 240]);
  expect(Math.abs(out.durationSec - src.durationSec)).toBeLessThan(0.1);
  expect(out.fps).toBe(15);
});

test("a real photo render keeps the size of the source", async () => {
  const exec = new PhotoExecutor();
  const input = join(dir, "in.jpg");
  const output = join(dir, "out.jpg");
  makeTestPhoto(input, 640, 480);
  const src = await exec.probe(input);
  await exec.render(input, src, passthroughPhotoRecipe(5), output);
  const out = await exec.probe(output);
  expect([out.width, out.height]).toEqual([640, 480]);
});
