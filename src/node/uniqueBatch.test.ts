import { afterAll, beforeAll, beforeEach, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { uniquifyBatch, type BatchCopyDone } from "./uniqueBatch";
import { routeForKind, type Backends, type MediaBackend, type PhotoBackend } from "./mediaRoute";
import { FFMPEG } from "./ffmpegRun";
import type { MediaInfo, Recipe, StartOptions, TextLayer } from "../core/types";
import type { PhotoRecipe } from "../core/photo/types";

const NOW = 1_780_000_000_000;
const video = (durationSec: number): MediaInfo => ({ kind: "video", durationSec, width: 320, height: 240, hasAudio: true });
const photoInfo: MediaInfo = { kind: "photo", durationSec: 0, width: 640, height: 480, hasAudio: false };

/** Writes a placeholder where a real renderer would write a file, so what is
 *  left on disk can be looked at. No ffmpeg. */
class Fake<R> implements MediaBackend<R> {
  rendered: Array<{ input: string; output: string; recipe: R }> = [];
  discarded: string[] = [];
  running = 0;
  peak = 0;
  /** Resolves a render's wait; a test replaces it to block or fail renders. */
  hold: (input: string, output: string) => Promise<void> = () => new Promise((r) => setTimeout(r, 8));
  failOutput: (output: string) => boolean = () => false;
  infos = new Map<string, MediaInfo>();
  constructor(private readonly fallback: MediaInfo) {}
  async probe(path: string): Promise<MediaInfo> { return this.infos.get(path) ?? this.fallback; }
  async render(input: string, _info: MediaInfo, recipe: R, output: string): Promise<void> {
    this.rendered.push({ input, output, recipe });
    writeFileSync(output, "partial");
    this.running++;
    this.peak = Math.max(this.peak, this.running);
    try {
      await this.hold(input, output);
      if (this.failOutput(output)) throw new Error(`ffmpeg exited 1: ${basename(output)}`);
    } finally {
      this.running--;
    }
  }
  async extractGrayFrames(_i: string, count: number): Promise<Uint8Array[]> {
    return Array.from({ length: count }, () => new Uint8Array(64 * 64));
  }
  async extractThumbnail(): Promise<string> { return ""; }
  async sampleEdgeColor(): Promise<string> { return "0x000000"; }
  cancel(): void {}
  async warmup(): Promise<void> {}
  async replace(): Promise<void> {}
  async discard(path: string): Promise<void> { this.discarded.push(path); rmSync(path, { force: true }); }
}

let dir = "";
let outDir = "";
let bannerPath = "";
let v: Fake<Recipe>;
let p: Fake<PhotoRecipe> & PhotoBackend;
let backends: Backends;

beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), "unique-batch-"));
  bannerPath = join(dir, "banner.mp4");
  const r = spawnSync(FFMPEG, [
    "-v", "error", "-y", "-f", "lavfi", "-i", "color=c=0x00ff00:s=160x120:d=1:r=10,drawbox=x=40:y=30:w=80:h=60:color=0xffe680:t=fill,format=yuv420p",
    "-c:v", "libx264", "-an", bannerPath,
  ]);
  if (r.status !== 0) throw new Error(r.stderr.toString());
});
afterAll(() => rmSync(dir, { recursive: true, force: true }));
beforeEach(() => {
  outDir = mkdtempSync(join(dir, "out-"));
  v = new Fake<Recipe>(video(5));
  p = new Fake<PhotoRecipe>(photoInfo);
  v.infos.set(bannerPath, video(1));
  backends = { video: v, photo: p };
});

// Fake paths: the kind of a file is decided by its name through this seam, as the bytes do in production.
const routeFor = async (input: string) => routeForKind(input.endsWith(".jpg") ? "photo" : "video", backends);
const plain: StartOptions = { strength: 1, exportFormat: "original", allowMirror: false, targetDistance: 30, identity: "engine", edgeMode: "crop", uniquify: false };
const files = () => readdirSync(outDir).sort();
/** Names in the order they are claimed: k1, k2, ... */
const counted = () => { let n = 0; return () => `k${++n}`; };

function run(inputs: string[], opts: StartOptions, copies: number, extra: Partial<Parameters<typeof uniquifyBatch>[4]> = {}) {
  const done: BatchCopyDone[] = [];
  const errors: Array<[number, string]> = [];
  const result = uniquifyBatch(inputs, opts, copies, backends, {
    outDir, seedBase: 1000, nowMs: NOW, routeFor, newKey: counted(), onCopyDone: (d) => done.push(d), onCopyError: (i, m) => errors.push([i, m]), ...extra,
  });
  return { result, done, errors };
}

test("every file gets its copies, numbered flat by file and copy, under names of its own", async () => {
  const { result, errors } = run(["/a/clip.mp4", "/b/clip.mp4", "/c/shot.jpg"], plain, 2);
  const results = await result;
  expect(errors).toEqual([]);
  expect(results.map((r) => [r.index, r.inputPath, r.kind])).toEqual([
    [0, "/a/clip.mp4", "video"], [1, "/a/clip.mp4", "video"],
    [2, "/b/clip.mp4", "video"], [3, "/b/clip.mp4", "video"],
    [4, "/c/shot.jpg", "photo"], [5, "/c/shot.jpg", "photo"],
  ]);
  expect(files()).toEqual(["k1.mp4", "k2.mp4", "k3.mp4", "k4.mp4", "k5.jpg", "k6.jpg"]);
});

test("a video the banner does not fit is skipped without a render, its card says why, the others go on", async () => {
  v.infos.set("/a/long.mp4", video(5));
  v.infos.set("/a/short.mp4", video(0.5));
  const banner = { path: bannerPath, atSec: 0, volume: 1, pauseVideo: false };
  const { result, done, errors } = run(["/a/long.mp4", "/a/short.mp4"], { ...plain, banner }, 2);
  await result;
  expect(v.rendered.map((r) => r.input)).toEqual(["/a/long.mp4", "/a/long.mp4"]);
  expect(done.map((d) => d.index).sort()).toEqual([0, 1]);
  expect(errors.map(([i]) => i).sort()).toEqual([2, 3]);
  expect(errors[0][1]).toMatch(/The banner does not fit: it needs 1 s, but the video is only 0\.5 s long/);
  expect(files()).toEqual(["k1.mp4", "k2.mp4"]);
});

test("a banner past the picture's end is a misfit although the container runs on", async () => {
  v.infos.set("/a/tail.mp4", { ...video(5), pictureSec: 3 });
  const banner = { path: bannerPath, atSec: 3, volume: 1, pauseVideo: true };
  const { result, errors } = run(["/a/tail.mp4"], { ...plain, banner }, 1);
  await result;
  expect(v.rendered).toEqual([]);
  expect(errors[0][1]).toMatch(/The banner must start before the video ends/);
});

test("a video the frame delay leaves no time to show in is skipped without a render, with no banner, and a boundary one is made", async () => {
  const pack = join(dir, "pack");
  mkdirSync(pack, { recursive: true });
  writeFileSync(join(pack, "one.jpg"), "x");
  writeFileSync(join(pack, "CREDITS.json"), JSON.stringify([{ file: "one.jpg" }]));
  v.infos.set("/a/edge.mp4", video(5)); // 4 s of delay and the second after it
  v.infos.set("/a/short.mp4", video(4.5));
  const { result, errors } = run(["/a/edge.mp4", "/a/short.mp4"], { ...plain, frame: true, frameDelaySec: 4 }, 1, { framePackDir: pack });
  await result;
  expect(v.rendered.map((r) => r.input)).toEqual(["/a/edge.mp4"]);
  expect(errors).toEqual([[1, "At least 1 s must be left after the 4 s delay, but the video is only 4.5 s long."]]);
});

test("a photo in the same batch ignores the banner and is rendered", async () => {
  const banner = { path: bannerPath, atSec: 0, volume: 1, pauseVideo: false };
  const { result, errors } = run(["/a/shot.jpg"], { ...plain, banner }, 1);
  await result;
  expect(errors).toEqual([]);
  expect(files()).toEqual(["k1.jpg"]);
});

const caption = (fromSec: number): TextLayer => ({ path: "/t/a.png", w: 1200, h: 400, at: { x: 0.5, y: 0.5 }, fromSec, toSec: null });

test("the captions of the batch are in the recipe of every video copy", async () => {
  const { result } = run(["/a/one.mp4", "/a/two.mp4"], { ...plain, texts: [caption(0), caption(1)] }, 1);
  await result;
  expect(v.rendered).toHaveLength(2);
  v.rendered.forEach((r) => expect(r.recipe.texts).toEqual([caption(0), caption(1)]));
});

test("a video that ends before a caption starts is skipped without a render, and the card says why", async () => {
  v.infos.set("/a/short.mp4", video(2));
  const { result, done, errors } = run(["/a/short.mp4", "/a/long.mp4"], { ...plain, texts: [caption(3)] }, 1);
  await result;
  expect(v.rendered.map((r) => r.input)).toEqual(["/a/long.mp4"]);
  expect(done.map((d) => d.index)).toEqual([1]);
  expect(errors).toEqual([[0, "The text appears at 3 s, but the video is only 2 s long."]]);
});

test("a photo in the same batch ignores the captions and is rendered without them", async () => {
  const { result, errors } = run(["/a/shot.jpg"], { ...plain, texts: [caption(0)] }, 1);
  await result;
  expect(errors).toEqual([]);
  expect(files()).toEqual(["k1.jpg"]);
  expect("texts" in p.rendered[0].recipe).toBe(false);
});

test("a banner that cannot be read fails the whole batch before any render", async () => {
  const banner = { path: join(dir, "absent.webm"), atSec: 0, volume: 1, pauseVideo: false };
  await expect(run(["/a/clip.mp4", "/a/two.mp4"], { ...plain, banner }, 1).result).rejects.toThrow(/banner/i);
  expect(v.rendered).toEqual([]);
  expect(files()).toEqual([]);
});

test("a file that fails reports each copy it did not deliver, drops its half-written outputs and lets the rest go on", async () => {
  v.failOutput = (o) => o.endsWith("k2.mp4");
  const { result, done, errors } = run(["/a/bad.mp4", "/a/good.mp4"], plain, 2, { concurrency: 1 });
  await result;
  expect(done.map((d) => d.index).sort()).toEqual([0, 2, 3]);
  expect(errors.map(([i]) => i)).toEqual([1]);
  expect(errors[0][1]).toContain("ffmpeg exited 1");
  expect(files()).toEqual(["k1.mp4", "k3.mp4", "k4.mp4"]);
});

test("a file longer than the limit fails alone, with the limit's own sentence", async () => {
  v.infos.set("/a/huge.mp4", video(601));
  const { result, errors } = run(["/a/huge.mp4", "/a/ok.mp4"], plain, 1);
  await result;
  expect(errors).toEqual([[0, expect.stringMatching(/10 minutes/)]]);
  expect(files()).toEqual(["k1.mp4"]);
});

test("Stop at any moment leaves only the copies that were finished", async () => {
  const controller = new AbortController();
  let started = 0;
  v.hold = async (_input, output) => {
    const n = ++started;
    if (n <= 2) return; // finished and delivered before Stop
    // Finished its render after Stop: the file is whole but was never delivered.
    if (n === 3) return void (await new Promise((r) => setTimeout(r, 60)));
    // Killed mid-render, with a partial file on disk.
    await new Promise((_, reject) => {
      controller.signal.addEventListener("abort", () => reject(new Error(`killed ${basename(output)}`)));
    });
  };
  setTimeout(() => controller.abort(), 25);
  const { result, done, errors } = run(["/a/a.mp4", "/a/b.mp4", "/a/c.mp4", "/a/d.mp4"], plain, 1, { concurrency: 4, signal: controller.signal });
  await result;
  expect(errors).toEqual([]);
  expect(done).toHaveLength(2);
  expect(files()).toEqual(done.map((d) => basename(d.outputPath)).sort());
  expect(v.discarded).toHaveLength(2);
});

test.each([
  ["one file of ten copies", 1, 10],
  ["twenty files of one copy", 20, 1],
  ["three files of five copies", 3, 5],
])("%s keep the simultaneous renders at the concurrency", async (_name, nFiles, copies) => {
  const inputs = Array.from({ length: nFiles }, (_, i) => `/a/f${i}.mp4`);
  await run(inputs, plain, copies, { concurrency: 6 }).result;
  expect(v.peak).toBeLessThanOrEqual(6);
  expect(v.peak).toBeGreaterThanOrEqual(5);
});

test("no seed repeats between files, regenerations included", async () => {
  // Every copy looks the same to the checker, so the post-pass regenerates over and over.
  const same = new Uint8Array(64 * 64).fill(200);
  v.extractGrayFrames = async (input, count) => Array.from({ length: count }, () => (input === "/a/one.mp4" || input === "/a/two.mp4" ? new Uint8Array(64 * 64) : same));
  const { result } = run(["/a/one.mp4", "/a/two.mp4"], { ...plain, uniquify: true, targetDistance: 0 }, 3);
  await result;
  const seeds = v.rendered.map((r) => r.recipe.seed);
  expect(seeds.length).toBeGreaterThan(6);
  expect(new Set(seeds).size).toBe(seeds.length);
});

test("copies must be a whole number of at least one", async () => {
  await expect(run(["/a/clip.mp4"], plain, 0).result).rejects.toThrow();
  await expect(run(["/a/clip.mp4"], plain, 1.5).result).rejects.toThrow();
  expect(v.rendered).toEqual([]);
});

test("Stop while the files are still being read stops the reading and renders nothing", async () => {
  const controller = new AbortController();
  let reads = 0;
  const reading = async (input: string) => {
    if (++reads === 2) controller.abort();
    return routeFor(input);
  };
  const inputs = Array.from({ length: 12 }, (_, i) => `/a/f${i}.mp4`);
  const { result } = run(inputs, plain, 1, { concurrency: 1, signal: controller.signal, routeFor: reading });
  expect(await result).toEqual([]);
  expect(reads).toBe(2);
  expect(v.rendered).toEqual([]);
});

test("Stop while the banner is being read is a stop, not an unreadable banner", async () => {
  const stop = new AbortController();
  const probe = v.probe.bind(v);
  v.probe = async (path) => {
    if (path !== bannerPath) return probe(path);
    stop.abort();
    throw new Error("killed");
  };
  const banner = { path: bannerPath, atSec: 1, volume: 1, pauseVideo: false };
  const { result } = run(["/in/a.mp4"], { ...plain, banner }, 1, { signal: stop.signal });
  expect(await result).toEqual([]);
  expect(stop.signal.aborted).toBe(true);
  expect(v.rendered).toEqual([]);
});

test("a failed inter-copy check after every copy was delivered keeps the files and is reported as one warning", async () => {
  const zeros = (count: number) => Array.from({ length: count }, () => new Uint8Array(64 * 64));
  let delivered = 0;
  let broken = false;
  v.extractGrayFrames = async (_input, count) => {
    if (broken) throw new Error("ffmpeg exited 1");
    return zeros(count);
  };
  const warnings: string[] = [];
  const errors: Array<[number, string]> = [];
  const result = await uniquifyBatch(["/a/clip.mp4"], { ...plain, uniquify: true, targetDistance: 0 }, 2, backends, {
    outDir, seedBase: 1000, nowMs: NOW, routeFor, newKey: counted(),
    onCopyDone: () => { if (++delivered === 2) broken = true; },
    onCopyError: (i, m) => errors.push([i, m]),
    onWarning: (m) => warnings.push(m),
  });
  expect(result).toHaveLength(2);
  expect(errors).toEqual([]);
  expect(files()).toEqual(["k1.mp4", "k2.mp4"]);
  expect(warnings).toHaveLength(1);
  expect(warnings[0]).toMatch(/compared/);
});

test("a copy that was not delivered is an error on its card and no warning", async () => {
  v.failOutput = (o) => o.endsWith("k2.mp4");
  const warnings: string[] = [];
  const { result } = run(["/a/bad.mp4"], plain, 2, { onWarning: (m) => warnings.push(m) });
  await result;
  expect(warnings).toEqual([]);
});
