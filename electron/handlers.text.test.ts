import { test, expect, beforeAll, afterAll } from "bun:test";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runBatchForHost, type BatchHost } from "./handlers";
import { CH } from "./ipc";
import { MAX_TEXT_PNG_BYTES } from "../src/core/limits";
import { makeTestClip, makeTestPhoto } from "../src/node/testClip";
import type { Backends, MediaBackend } from "../src/node/mediaRoute";
import type { MediaInfo, Recipe, StartOptions } from "../src/core/types";

/**
 * The captions of a request at the host's boundary: refused as words when the
 * picture or the time is wrong, written for the batch's own length only, and
 * on their way to the recipe whether or not the copy is uniquified.
 */

const videoInfo: MediaInfo = { kind: "video", durationSec: 2, width: 320, height: 240, hasAudio: true };
const photoInfo: MediaInfo = { kind: "photo", durationSec: 0, width: 640, height: 480, hasAudio: false };

/** The first 33 bytes of a PNG: its signature and a header of `w`x`h`. That is all the host reads. */
function pngHeader(w: number, h: number): Uint8Array {
  const b = new Uint8Array(33);
  b.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]);
  const v = new DataView(b.buffer);
  v.setUint32(16, w);
  v.setUint32(20, h);
  b[24] = 8;
  b[25] = 6;
  return b;
}

/** What a recipe saw of its captions while it was rendered: the files must exist then. */
interface Seen { recipe: Recipe; present: boolean[]; bytes: Uint8Array[]; root: string[] }

class Recorder implements MediaBackend<Recipe> {
  seen: Seen[] = [];
  /** Waits here during a render; a test replaces it to fail or to wait for Stop. */
  during: () => Promise<void> = async () => {};
  constructor(private readonly info: MediaInfo, private readonly root: () => string) {}
  async probe(): Promise<MediaInfo> { return this.info; }
  async render(_input: string, _info: MediaInfo, recipe: Recipe, _output: string): Promise<void> {
    this.seen.push({
      recipe,
      present: (recipe.texts ?? []).map((t) => existsSync(t.path)),
      bytes: (recipe.texts ?? []).filter((t) => existsSync(t.path)).map((t) => new Uint8Array(readFileSync(t.path))),
      root: readdirSync(this.root()),
    });
    await this.during();
  }
  async extractGrayFrames(input: string, count: number): Promise<Uint8Array[]> {
    // The source is flat and a copy is far from it, so the check passes.
    const frame = new Uint8Array(64 * 64);
    if (!input.endsWith("text-in.mp4")) for (let i = 0; i < 150; i++) frame[i] = 255;
    return Array.from({ length: count }, () => frame);
  }
  async extractThumbnail(): Promise<string> { return ""; }
  async sampleEdgeColor(): Promise<string> { return "0x000000"; }
  cancel(): void {}
  async warmup(): Promise<void> {}
  async replace(): Promise<void> {}
  async discard(): Promise<void> {}
}

let dir: string;
let root: string;
let clip: string;
let still: string;
beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), "text-host-"));
  clip = join(dir, "text-in.mp4");
  still = join(dir, "text-in.jpg");
  makeTestClip(clip);
  makeTestPhoto(still);
});
afterAll(() => rmSync(dir, { recursive: true, force: true }));

const startOpts: StartOptions = {
  strength: 1, exportFormat: "original", allowMirror: false, targetDistance: 30, identity: "engine", edgeMode: "crop",
};
const text = (over: Record<string, unknown> = {}) => ({ png: pngHeader(1600, 800), at: { x: 0.5, y: 0.5 }, fromSec: 0, toSec: null, ...over });

async function run(
  inputs: string[], texts: unknown, over: { uniquify?: boolean; signal?: AbortSignal; tempDir?: string; video?: Recorder } = {}
): Promise<{ events: { channel: string; payload: unknown }[]; video: Recorder }> {
  root = mkdtempSync(join(dir, "root-"));
  const video = over.video ?? new Recorder(videoInfo, () => root);
  const backends: Backends = { video, photo: new Recorder(photoInfo, () => root) as unknown as Backends["photo"] };
  const events: { channel: string; payload: unknown }[] = [];
  const host: BatchHost = {
    backends,
    send: (channel, payload) => events.push({ channel, payload }),
    signal: over.signal ?? new AbortController().signal,
    nowMs: () => 1_780_000_000_000,
    concurrency: 1,
    tempDir: over.tempDir ?? root,
  };
  await runBatchForHost({ inputs, opts: { ...startOpts, uniquify: over.uniquify ?? false }, copies: 1, outDir: join(dir, "out"), texts }, host);
  return { events, video };
}

const errorOf = (events: { channel: string; payload: unknown }[]): string =>
  JSON.stringify(events.find((e) => e.channel === CH.evtError)?.payload ?? "");

test.each([
  ["a picture that is not a PNG", [text({ png: new Uint8Array(40) })], /png/i],
  ["a picture that is not bytes", [text({ png: "x" })], /png/i],
  ["a picture wider than the limit", [text({ png: pngHeader(8193, 10) })], /8192/],
  ["a picture with no height", [text({ png: pngHeader(10, 0) })], /8192/],
  ["a picture with too many pixels", [text({ png: pngHeader(8000, 6000) })], /megapixel/i],
  ["a picture over the size limit", [text({ png: new Uint8Array(MAX_TEXT_PNG_BYTES + 1) })], /png/i],
  ["eleven captions", Array.from({ length: 11 }, () => text()), /10/],
  ["a place outside the frame", [text({ at: { x: 1.2, y: 0.5 } })], /position/i],
  ["a start below zero", [text({ fromSec: -1 })], /start/i],
  ["an end that is not after the start", [text({ fromSec: 3, toSec: 3 })], /end/i],
  ["an end that is not a number", [text({ toSec: Number.NaN })], /end/i],
])("a request with %s is refused in words as one error, with nothing written and nothing rendered", async (_name, texts, words) => {
  const { events, video } = await run([clip], texts);
  expect(events.map((e) => e.channel)).toEqual([CH.evtError]);
  expect(errorOf(events)).toMatch(words);
  expect(video.seen).toEqual([]);
  expect(readdirSync(root)).toEqual([]);
});

test.each([[false], [true]])("the captions reach the recipe with their own size and time, uniquifying %p", async (uniquify) => {
  const { events, video } = await run([clip], [text({ png: pngHeader(1600, 800) }), text({ png: pngHeader(900, 300), fromSec: 1, toSec: 2.5, at: { x: 0.2, y: 0.8 } })], { uniquify });
  expect(events.at(-1)?.channel).toBe(CH.evtBatchDone);
  const texts = video.seen[0].recipe.texts ?? [];
  expect(texts.map((t) => [t.w, t.h, t.at, t.fromSec, t.toSec])).toEqual([
    [1600, 800, { x: 0.5, y: 0.5 }, 0, null],
    [900, 300, { x: 0.2, y: 0.8 }, 1, 2.5],
  ]);
  expect(video.seen[0].present).toEqual([true, true]);
});

test("the pictures are written under the folder of the batch, with their own bytes", async () => {
  const bytes = pngHeader(1600, 800);
  const { video } = await run([clip], [text({ png: bytes })]);
  const only = video.seen[0].recipe.texts?.[0];
  expect(video.seen[0].root).toHaveLength(1);
  expect(only?.path.startsWith(root)).toBe(true);
  expect(video.seen[0].bytes[0]).toEqual(bytes);
});

test("the folder of the pictures is gone when the batch has finished", async () => {
  const { video } = await run([clip], [text()]);
  expect(video.seen[0].root).toHaveLength(1);
  expect(readdirSync(root)).toEqual([]);
});

test("the folder of the pictures is gone when the render has failed", async () => {
  const video = new Recorder(videoInfo, () => root);
  video.during = async () => { throw new Error("ffmpeg exited 1"); };
  const { events } = await run([clip], [text()], { video });
  expect(events.some((e) => e.channel === CH.evtCopyError)).toBe(true);
  expect(video.seen[0].root).toHaveLength(1);
  expect(readdirSync(root)).toEqual([]);
});

test("the folder of the pictures is gone when the batch has been stopped", async () => {
  const stop = new AbortController();
  const video = new Recorder(videoInfo, () => root);
  video.during = async () => {
    stop.abort();
    throw new Error("killed");
  };
  await run([clip], [text()], { video, signal: stop.signal });
  expect(video.seen[0].root).toHaveLength(1);
  expect(readdirSync(root)).toEqual([]);
});

test("nothing is written for a batch that has no video", async () => {
  // The folder the batch would write into does not exist: an attempt to write there is an error.
  const { events } = await run([still], [text()], { tempDir: join(dir, "does-not-exist") });
  expect(events.map((e) => e.channel)).not.toContain(CH.evtError);
  expect(events.at(-1)?.channel).toBe(CH.evtBatchDone);
});

test("nothing is written when the request has no captions", async () => {
  const { events } = await run([clip], [], { tempDir: join(dir, "does-not-exist") });
  expect(events.at(-1)?.channel).toBe(CH.evtBatchDone);
});
