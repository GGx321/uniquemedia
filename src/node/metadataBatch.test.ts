import { test, expect } from "bun:test";
import { existsSync, mkdtempSync, readdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { rewriteMetadataBatch, type MetaBatchConfig } from "./metadataBatch";
import { routeForKind, type Backends, type MediaBackend, type MediaRoute, type PhotoBackend } from "./mediaRoute";
import type { DeviceProfile } from "../core/deviceProfile";
import type { IdentityMode, MediaInfo, MetaOptions } from "../core/types";

interface IdentityCall {
  output: string;
  identity: IdentityMode;
  profile: DeviceProfile;
  capcutMark: boolean;
}

/** A backend that writes nothing and records what the batch asked of it. */
class FakeBackend<R> implements MediaBackend<R> {
  rendered: string[] = [];
  identities: IdentityCall[] = [];
  discarded: string[] = [];
  constructor(private readonly info: MediaInfo, private readonly failOn: (input: string) => boolean = () => false) {}
  async probe(): Promise<MediaInfo> { return this.info; }
  /** Runs after a render succeeds; lets a test stop the batch at that moment. */
  afterRender: () => void = () => {};
  /** Really write the output, so a name collision shows up on disk. */
  writeFiles = false;
  async render(input: string, _info: MediaInfo, _recipe: R, output: string): Promise<void> {
    if (this.failOn(input)) throw new Error(`cannot read ${input}`);
    this.rendered.push(output);
    if (this.writeFiles) {
      await new Promise((r) => setTimeout(r, 1)); // a real turn of the loop, as ffmpeg takes
      writeFileSync(output, input);
    }
    this.afterRender();
  }
  async extractGrayFrames(): Promise<Uint8Array[]> { return []; }
  async extractThumbnail(): Promise<string> { return ""; }
  async sampleEdgeColor(): Promise<string> { return "0x000000"; }
  async applyIdentity(output: string, identity: IdentityMode, profile: DeviceProfile, capcutMark: boolean): Promise<void> {
    this.identities.push({ output, identity, profile, capcutMark });
  }
  cancel(): void {}
  async warmup(): Promise<void> {}
  async replace(): Promise<void> {}
  async discard(path: string): Promise<void> { this.discarded.push(path); }
}

const videoInfo: MediaInfo = { kind: "video", durationSec: 2, width: 320, height: 240, hasAudio: true };
const photoInfo: MediaInfo = { kind: "photo", durationSec: 0, width: 640, height: 480, hasAudio: false };

function fakes(failOn?: (input: string) => boolean) {
  const video = new FakeBackend<never>(videoInfo, failOn);
  const photo = new FakeBackend<never>(photoInfo, failOn);
  // The fakes stand in for both executors; the cast-free route is built by the
  // real `routeForKind`, so the union is the production one.
  const backends: Backends = { video, photo: photo };
  return { video, photo, backends };
}

/** `.png` and `.jpg` are stills, everything else footage — no file is read. */
const routeFor = (backends: Backends) => async (input: string): Promise<MediaRoute> =>
  routeForKind(/\.(png|jpe?g)$/i.test(input) ? "photo" : "video", backends);

const OPTS: MetaOptions = { identity: "iphone", capcutMark: true };
const OUT = "/out";
const base = (backends: Backends, over: Partial<MetaBatchConfig> = {}): MetaBatchConfig => ({
  outDir: OUT, seedBase: 1000, nowMs: 1_780_000_000_000, routeFor: routeFor(backends), ...over,
});

test("two inputs with one stem get distinct output names", async () => {
  const { backends } = fakes();
  const done = await rewriteMetadataBatch(["/a/clip.mov", "/b/clip.mov"], OPTS, backends, base(backends, { concurrency: 2 }));
  expect(done.map((d) => d.outputPath)).toEqual([join(OUT, "clip.mp4"), join(OUT, "clip_2.mp4")]);
});

test("every other input is reserved, so no output can land on a source not yet read", async () => {
  const { backends } = fakes();
  const done = await rewriteMetadataBatch(["/a/clip.mov", join(OUT, "CLIP.mp4")], OPTS, backends, base(backends));
  expect(done.map((d) => d.outputPath)).toEqual([join(OUT, "clip_2.mp4"), join(OUT, "CLIP_3.mp4")]);
});

test("an unrelated file already in the output folder is neither overwritten nor discarded", async () => {
  const outDir = mkdtempSync(join(tmpdir(), "uniq-meta-"));
  try {
    writeFileSync(join(outDir, "IMG_1.mp4"), "keep");
    const { backends } = fakes();
    const done = await rewriteMetadataBatch(["/a/IMG_1.mov"], OPTS, backends, base(backends, { outDir }));
    expect(done[0].outputPath).toBe(join(outDir, "IMG_1_2.mp4"));
  } finally {
    rmSync(outDir, { recursive: true, force: true });
  }
});

test("when that file fails, only the claimed name is discarded", async () => {
  const outDir = mkdtempSync(join(tmpdir(), "uniq-meta-"));
  try {
    writeFileSync(join(outDir, "IMG_1.mp4"), "keep");
    const { backends, video } = fakes(() => true);
    await rewriteMetadataBatch(["/a/IMG_1.mov"], OPTS, backends, base(backends, { outDir }));
    expect(video.discarded).toEqual([join(outDir, "IMG_1_2.mp4")]);
  } finally {
    rmSync(outDir, { recursive: true, force: true });
  }
});

test("an abort that lands during the probe renders nothing", async () => {
  const controller = new AbortController();
  const { backends, video } = fakes();
  const probe = video.probe.bind(video);
  video.probe = async () => {
    controller.abort();
    return probe();
  };
  const done = await rewriteMetadataBatch(["/a/one.mov"], OPTS, backends, base(backends, { signal: controller.signal }));
  expect(done).toEqual([]);
  expect(video.rendered).toEqual([]);
});

test("a still is written as a jpg and a clip as an mp4", async () => {
  const { backends } = fakes();
  const done = await rewriteMetadataBatch(["/a/pic.png", "/a/vid.mov"], OPTS, backends, base(backends));
  expect(done.map((d) => [d.kind, d.outputPath])).toEqual([
    ["photo", join(OUT, "pic.jpg")],
    ["video", join(OUT, "vid.mp4")],
  ]);
});

test("a failing file is reported, its output discarded, and the next file is still done", async () => {
  const { backends, video } = fakes((input) => input === "/a/bad.mov");
  const errors: Array<[number, string]> = [];
  const done = await rewriteMetadataBatch(["/a/bad.mov", "/a/good.mov"], OPTS, backends, base(backends, {
    onFileError: (index, message) => errors.push([index, message]),
  }));
  expect(errors.map(([i]) => i)).toEqual([0]);
  expect(errors[0][1]).toContain("bad.mov");
  expect(video.discarded).toEqual([join(OUT, "bad.mp4")]);
  expect(done.map((d) => d.index)).toEqual([1]);
});

test("every file is given its own device profile", async () => {
  const { backends, video } = fakes();
  await rewriteMetadataBatch(["/a/one.mov", "/a/two.mov"], OPTS, backends, base(backends));
  const [first, second] = video.identities;
  expect(first.profile.creationUtcMs).not.toBe(second.profile.creationUtcMs);
  expect(first.identity).toBe("iphone");
});

test("the CapCut mark reaches a clip and never a still", async () => {
  const { backends, video, photo } = fakes();
  await rewriteMetadataBatch(["/a/vid.mov", "/a/pic.jpg"], OPTS, backends, base(backends));
  expect(video.identities[0].capcutMark).toBe(true);
  expect(photo.identities[0].capcutMark).toBe(false);
});

test("an aborted batch starts no further file", async () => {
  const { backends, video } = fakes();
  const controller = new AbortController();
  const done = await rewriteMetadataBatch(["/a/one.mov", "/a/two.mov", "/a/three.mov"], OPTS, backends, base(backends, {
    signal: controller.signal,
    onFileDone: () => controller.abort(),
  }));
  expect(done.map((d) => d.index)).toEqual([0]);
  expect(video.rendered.length).toBe(1);
});

test("an abort during a render ends quietly: no error is reported", async () => {
  const controller = new AbortController();
  const { backends, video } = fakes((input) => {
    controller.abort(); // the executor was killed by Stop mid-render
    return input.length > 0;
  });
  const errors: string[] = [];
  const done = await rewriteMetadataBatch(["/a/one.mov"], OPTS, backends, base(backends, {
    signal: controller.signal,
    onFileError: (_i, message) => errors.push(message),
  }));
  expect(errors).toEqual([]);
  expect(done).toEqual([]);
  expect(video.identities).toEqual([]);
  expect(video.discarded).toEqual([join(OUT, "one.mp4")]);
});

test("a stop that lands right after a successful render ships nothing and removes the file", async () => {
  const controller = new AbortController();
  const { backends, video } = fakes();
  video.afterRender = () => controller.abort();
  const done = await rewriteMetadataBatch(["/a/one.mov"], OPTS, backends, base(backends, { signal: controller.signal }));
  expect(done).toEqual([]);
  expect(video.identities).toEqual([]);
  expect(video.discarded).toEqual([join(OUT, "one.mp4")]);
});

test("NFC and NFD spellings of one stem never share an output name", async () => {
  const outDir = mkdtempSync(join(tmpdir(), "uniq-meta-"));
  try {
    const { backends, video } = fakes();
    video.writeFiles = true;
    const done = await rewriteMetadataBatch(
      ["/a/\u0439.mov".normalize("NFC"), "/b/\u0439.mov".normalize("NFD")],
      OPTS, backends, base(backends, { outDir, concurrency: 2 })
    );
    expect(done.length).toBe(2);
    // Two files on disk, not one overwritten: APFS folds the spellings together.
    expect(readdirSync(outDir).length).toBe(2);
  } finally {
    rmSync(outDir, { recursive: true, force: true });
  }
});

test("a dangling symlink in the output folder counts as taken", async () => {
  const outDir = mkdtempSync(join(tmpdir(), "uniq-meta-"));
  try {
    symlinkSync(join(outDir, "nowhere"), join(outDir, "IMG_1.mp4"));
    const { backends } = fakes();
    const done = await rewriteMetadataBatch(["/a/IMG_1.mov"], OPTS, backends, base(backends, { outDir }));
    expect(done[0].outputPath).toBe(join(outDir, "IMG_1_2.mp4"));
    expect(existsSync(join(outDir, "nowhere"))).toBe(false);
  } finally {
    rmSync(outDir, { recursive: true, force: true });
  }
});
