import { test, expect, beforeAll, afterAll, afterEach } from "bun:test";
import { setLang } from "../src/i18n";
import { spawnSync } from "node:child_process";
import { mkdirSync, writeFileSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  coverFilters,
  IMAGE_EXTENSIONS,
  bannerFilters,
  INSPECT_CONCURRENCY,
  pickerFilters,
  VIDEO_EXTENSIONS,
  backgroundNamesForHost,
  createPreviews,
  inspectFilesForHost,
  pickBannerForHost,
  pickCoverForHost,
  posterFrameForHost,
  runBatchForHost,
  runMetadataBatchForHost,
  setLangForHost,
  type BatchHost,
} from "./handlers";
import { WHOLE_PICTURE } from "../src/core/bannerPlace";
import { CH } from "./ipc";
import { parseUniqueRequest } from "./requests";
import { FFMPEG } from "../src/node/ffmpegRun";
import { makeTestClip, makeTestHeif, makeTestPhoto } from "../src/node/testClip";
import type { Backends, MediaBackend } from "../src/node/mediaRoute";
import type { MediaInfo, StartOptions } from "../src/core/types";

const photoInfo: MediaInfo = {
  kind: "photo",
  durationSec: 0,
  width: 640,
  height: 480,
  hasAudio: false,
};

const videoInfo: MediaInfo = {
  kind: "video",
  durationSec: 2,
  width: 320,
  height: 240,
  hasAudio: true,
};

/** Stands in for a real executor: these tests are about what the host does with
 *  a probe, not about ffprobe, which has its own coverage. */
class StubBackend<R> implements MediaBackend<R> {
  constructor(private readonly info: MediaInfo) {}
  async probe(): Promise<MediaInfo> {
    return this.info;
  }
  async render(_input: string, _info: MediaInfo, _recipe: R, _output: string): Promise<void> {}
  async extractGrayFrames(_input: string, _count: number): Promise<Uint8Array[]> {
    return [new Uint8Array(64 * 64)];
  }
  async extractThumbnail(): Promise<string> {
    return "";
  }
  /** Part of the photo backend only; this stub serves both halves. */
  async sampleEdgeColor(): Promise<string> {
    return "0x000000";
  }
  cancel(): void {}
  async warmup(): Promise<void> {}
  async replace(): Promise<void> {}
  async discard(): Promise<void> {}
}

function stubBackends(): Backends {
  return {
    video: new StubBackend(videoInfo),
    photo: new StubBackend(photoInfo),
  };
}

let dir: string;
beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), "uniq-host-"));
});
afterEach(() => setLang("en"));

afterAll(() => {
  rmSync(dir, { recursive: true, force: true });
});

test("the picker offers HEIC and HEIF, so such a file can be chosen at all", () => {
  // Drag-and-drop and the CLI both surface the "convert this file" message.
  // Leaving the extension out of the dialog greys the file out instead, which
  // tells the user nothing about why their photo is not selectable.
  expect(IMAGE_EXTENSIONS).toContain("heic");
  expect(IMAGE_EXTENSIONS).toContain("heif");
});

test("every picker filter offers only lowercase, dot-less extensions", () => {
  // Electron matches the extension case-sensitively and rejects a leading dot.
  for (const filter of pickerFilters()) {
    expect(filter.extensions.length).toBeGreaterThan(0);
    for (const ext of filter.extensions) {
      expect(ext).toBe(ext.toLowerCase());
      expect(ext.startsWith(".")).toBe(false);
    }
  }
});

test("the combined filter offers exactly the video and image extensions", () => {
  // The combined entry comes first so the dialog opens showing everything the
  // app can take; it must not drift from the two lists behind it.
  expect(pickerFilters()[0].extensions).toEqual([...VIDEO_EXTENSIONS, ...IMAGE_EXTENSIONS]);
});

// ── the batch handler, with a fake `send` ───────────────────────────────────

/** More set bytes => larger PDQ distance from an all-zero frame. */
function frameOfDistance(d: number): Uint8Array {
  const f = new Uint8Array(64 * 64);
  for (let i = 0; i < d * 30; i++) f[i] = 255;
  return f;
}

/** Every rendered copy is far from the source and — unless told otherwise —
 *  identical to every other copy, so a 2-copy batch trips the post-pass. The
 *  thumbnail takes a real turn of the event loop, the way ffmpeg does. */
class BatchStub extends StubBackend<unknown> {
  thumbnails = 0;
  /** The second each thumbnail was asked at (undefined: the backend's own default). */
  thumbAts: Array<number | undefined> = [];
  constructor(
    info: MediaInfo,
    private readonly frameFor: (path: string) => Uint8Array,
    private readonly behaviour: {
      failRenderOf?: (input: string, output: string) => boolean;
      /** How long the n-th thumbnail (1-based) takes. */
      thumbDelayMs?: (n: number) => number;
    } = {}
  ) {
    super(info);
  }
  async render(input: string, _info: MediaInfo, _recipe: unknown, output: string, onProgress?: (fraction: number) => void): Promise<void> {
    onProgress?.(0.5);
    if (this.behaviour.failRenderOf?.(input, output)) throw new Error(`ffmpeg exited 1: ${output}`);
  }
  async extractGrayFrames(input: string, count: number): Promise<Uint8Array[]> {
    // The source, never a copy: a copy's random key has no dash or slash in it.
    const frame = /[-/\\]in\.jpg$/.test(input) ? new Uint8Array(64 * 64) : this.frameFor(input);
    return Array.from({ length: count }, () => frame);
  }
  async extractThumbnail(_input?: string, atSec?: number): Promise<string> {
    this.thumbAts.push(atSec);
    const n = ++this.thumbnails;
    await new Promise((r) => setTimeout(r, this.behaviour.thumbDelayMs?.(n) ?? 5));
    return `thumb-${n}`;
  }
}

const startOpts: StartOptions = {
  strength: 1.0,
  exportFormat: "original",
  allowMirror: false,
  targetDistance: 30,
  identity: "engine",
  edgeMode: "crop",
};

interface Sent {
  channel: string;
  payload: unknown;
}

async function runStubbedBatch(
  count: number,
  frameFor: (path: string) => Uint8Array,
  behaviour: ConstructorParameters<typeof BatchStub>[2] = {},
  outDir = join(dir, "out")
): Promise<Sent[]> {
  const input = join(dir, "in.jpg");
  makeTestPhoto(input);
  const sent: Sent[] = [];
  const host: BatchHost = {
    backends: {
      video: new BatchStub(videoInfo, frameFor, behaviour),
      photo: new BatchStub(photoInfo, frameFor, behaviour),
    },
    send: (channel, payload) => sent.push({ channel, payload }),
    signal: new AbortController().signal,
    nowMs: () => 1_780_000_000_000,
    concurrency: 1,
  };
  await runBatchForHost({ inputs: [input], opts: startOpts, copies: count, outDir }, host);
  return sent;
}

const thumbOf = (payload: unknown): string =>
  typeof payload === "object" && payload !== null && "thumb" in payload && typeof payload.thumb === "string"
    ? payload.thumb
    : "";
const pathOf = (payload: unknown): string =>
  typeof payload === "object" && payload !== null && "path" in payload && typeof payload.path === "string"
    ? payload.path
    : "";
const indexOf = (payload: unknown): number =>
  typeof payload === "object" && payload !== null && "index" in payload && typeof payload.index === "number"
    ? payload.index
    : -1;

/** Every progress event names the file its copy is being written to, and that is
 *  the one the copy is then done under. */
const progressNamesMatchDone = (sent: Sent[]): boolean => {
  const progress = sent.filter((s) => s.channel === CH.evtProgress).map((s) => s.payload);
  const done = new Map(sent.filter((s) => s.channel === CH.evtCopyDone).map((s) => [indexOf(s.payload), pathOf(s.payload)]));
  return progress.length > 0 && progress.every((p) => pathOf(p) !== "" && (done.get(indexOf(p)) ?? pathOf(p)) === pathOf(p));
};

test("the batch-done event follows the last copy-done event, thumbnail and all", async () => {
  // `onCopyDone` awaits a thumbnail and the pipeline does not await the
  // callback, so with a single copy the batch-done event used to beat the
  // card it was summing up.
  const sent = await runStubbedBatch(1, () => frameOfDistance(5));
  const channels = sent.map((s) => s.channel);
  expect(channels).toContain(CH.evtCopyDone);
  expect(channels.lastIndexOf(CH.evtCopyDone)).toBeLessThan(channels.indexOf(CH.evtBatchDone));
  expect(channels[channels.length - 1]).toBe(CH.evtBatchDone);
});

test("reports the inter-copy check to the renderer as its own event", async () => {
  // Two identical copies: the post-pass fires and regenerates copy 2. Without
  // this event the renderer shows every card done and a Stop button, for as
  // long as the regenerations take — 3 min 40 s on a real 50-copy run.
  const sent = await runStubbedBatch(2, () => frameOfDistance(5));
  const phases = sent.filter((s) => s.channel === CH.evtPostPass).map((s) => s.payload);
  expect(phases[0]).toEqual({ done: 0, total: 2 });
  expect(phases.length).toBeGreaterThan(1);
  // And the regenerated copy is reported done again, after the phase began.
  const channels = sent.map((s) => s.channel);
  const phaseStart = channels.indexOf(CH.evtPostPass);
  expect(channels.slice(phaseStart)).toContain(CH.evtCopyDone);
  expect(channels[channels.length - 1]).toBe(CH.evtBatchDone);
});

test("a copy that fails is reported on its own while the batch carries on, and the card reports settle first", async () => {
  // Copy 1 is done and its thumbnail is in flight when copy 2's render fails.
  // The batch is then summed up after both: nothing is thrown, nothing overtakes.
  const outputs = new Set<string>();
  const sent = await runStubbedBatch(2, () => frameOfDistance(5), {
    failRenderOf: (_input, output) => [...outputs.add(output)].indexOf(output) === 1,
  });
  const channels = sent.map((s) => s.channel);
  expect(channels).not.toContain(CH.evtError);
  expect(sent.filter((s) => s.channel === CH.evtCopyError).map((s) => indexOf(s.payload))).toEqual([1]);
  expect(channels.lastIndexOf(CH.evtCopyDone)).toBeLessThan(channels.indexOf(CH.evtBatchDone));
  expect(sent[sent.length - 1]).toEqual({ channel: CH.evtBatchDone, payload: { passed: 1, total: 2 } });
});

test("an output directory that cannot be created is reported, not thrown across IPC", async () => {
  // Thrown, this reaches the renderer as an unhandled rejection of `start`,
  // with the Run button stuck on Stop. `/dev/null` is a file, so nothing can
  // be created beneath it.
  const sent = await runStubbedBatch(1, () => frameOfDistance(5), {}, join("/dev/null", "out"));
  const channels = sent.map((s) => s.channel);
  expect(channels).toEqual([CH.evtError]);
});

test("two reports for one copy arrive in the order the copy was done, whatever the thumbnails take", async () => {
  // Copy 2's first thumbnail is slow; the regenerated copy's thumbnails are
  // fast. Independent promises would let the regeneration's report — and its
  // thumbnail — reach the card first, and the slow original overwrite it.
  const sent = await runStubbedBatch(2, () => frameOfDistance(5), {
    thumbDelayMs: (n) => (n <= 2 ? 20 : 1),
  });
  const forCopy2 = sent.filter((s) => s.channel === CH.evtCopyDone && indexOf(s.payload) === 1);
  expect(forCopy2.length).toBeGreaterThan(1);
  const thumbs = forCopy2.map((s) => Number(thumbOf(s.payload).replace("thumb-", "")));
  expect(thumbs).toEqual([...thumbs].sort((a, b) => a - b));
});

// ── the cover picker, and photo mode at the batch boundary ─────────────────

test("the cover picker filter offers exactly the image extensions", () => {
  // The dialog behind the cover button takes stills only; a video chosen there
  // would be refused at Run with a message, but greying it out is kinder.
  expect(coverFilters().length).toBe(1);
  expect(coverFilters()[0].extensions).toEqual(IMAGE_EXTENSIONS);
});

test("picking a still as the cover returns its path and a thumbnail to show beside it", async () => {
  const still = join(dir, "cover.jpg");
  makeTestPhoto(still, 320, 240);
  const backends: Backends = {
    video: new BatchStub(videoInfo, () => frameOfDistance(5)),
    photo: new BatchStub(photoInfo, () => frameOfDistance(5)),
  };
  const reported: string[] = [];

  const picked = await pickCoverForHost(still, backends, (m) => reported.push(m));

  expect(picked).toEqual({ path: still, thumb: "thumb-1" });
  expect(reported).toEqual([]);
});

test("picking a HEIC as the cover reports the convert-it advice and returns null", async () => {
  const heif = join(dir, "cover.heic");
  makeTestHeif(heif);
  const reported: string[] = [];

  const picked = await pickCoverForHost(heif, stubBackends(), (m) => reported.push(m));

  expect(picked).toBeNull();
  expect(reported.length).toBe(1);
  expect(reported[0]).toContain("HEIC");
  expect(reported[0]).not.toContain("invoking remote method");
});

test("picking footage as the cover reports that the first frame takes a still, and returns null", async () => {
  const clip = join(dir, "cover.mp4");
  makeTestClip(clip);
  const reported: string[] = [];

  const picked = await pickCoverForHost(clip, stubBackends(), (m) => reported.push(m));

  expect(picked).toBeNull();
  expect(reported.length).toBe(1);
  expect(reported[0]).toBe("The first frame needs a photo, but cover.mp4 is a video.");
});

test("a photo first frame with no cover is reported as an error event, and no copy is done", async () => {
  // The renderer disables Run until a cover is chosen, but the request is
  // the boundary: a payload that slipped through must be refused with the
  // same sentence, as an event — thrown, it would arrive wrapped in IPC.
  const input = join(dir, "clip-in.mp4");
  makeTestClip(input);
  const sent: Sent[] = [];
  const host: BatchHost = {
    backends: {
      video: new BatchStub(videoInfo, () => frameOfDistance(5)),
      photo: new BatchStub(photoInfo, () => frameOfDistance(5)),
    },
    send: (channel, payload) => sent.push({ channel, payload }),
    signal: new AbortController().signal,
    nowMs: () => 1_780_000_000_000,
    concurrency: 1,
  };
  await runBatchForHost(
    { inputs: [input], opts: { ...startOpts, firstFrame: "photo", coverPath: null }, copies: 1, outDir: join(dir, "out-nocover") },
    host
  );
  const channels = sent.map((s) => s.channel);
  expect(channels).toEqual([CH.evtError]);
  const message = sent[0].payload;
  expect(typeof message === "object" && message !== null && "message" in message ? String(message.message) : "")
    .toContain("cover");
});

// ── frame mode ──────────────────────────────────────────────────────────────

class RecipeRecorder extends BatchStub {
  recipes: unknown[] = [];
  async render(input: string, info: MediaInfo, recipe: unknown, output: string): Promise<void> {
    this.recipes.push(recipe);
    await super.render(input, info, recipe, output);
  }
}

async function runFramedBatch(framePackDir: string): Promise<{ sent: Sent[]; recipes: unknown[] }> {
  const input = join(dir, "frame-in.mp4");
  makeTestClip(input);
  const video = new RecipeRecorder(videoInfo, () => frameOfDistance(5));
  const sent: Sent[] = [];
  const host: BatchHost = {
    backends: { video, photo: new BatchStub(photoInfo, () => frameOfDistance(5)) },
    send: (channel, payload) => sent.push({ channel, payload }),
    signal: new AbortController().signal,
    nowMs: () => 1_780_000_000_000,
    concurrency: 1,
    framePackDir,
  };
  await runBatchForHost(
    { inputs: [input], opts: { ...startOpts, frame: true }, copies: 1, outDir: join(dir, "frame-out") },
    host
  );
  return { sent, recipes: video.recipes };
}

test("a framed batch draws its backgrounds from the pack folder the host names", async () => {
  const pack = join(dir, "pack");
  mkdirSync(pack, { recursive: true });
  writeFileSync(join(pack, "one.jpg"), "x");
  writeFileSync(join(pack, "two.jpg"), "x");
  writeFileSync(join(pack, "CREDITS.json"), JSON.stringify([{ file: "one.jpg" }, { file: "two.jpg" }]));

  const { recipes } = await runFramedBatch(pack);

  expect(recipes.length).toBeGreaterThan(0);
  const first = recipes[0];
  const background =
    typeof first === "object" && first !== null && "frame" in first &&
    typeof first.frame === "object" && first.frame !== null && "background" in first.frame
      ? first.frame.background
      : undefined;
  expect([join(pack, "one.jpg"), join(pack, "two.jpg")]).toContain(background as string);
});

test("a framed batch with no pack reports the folder instead of rendering", async () => {
  const missing = join(dir, "no-such-pack");

  const { sent, recipes } = await runFramedBatch(missing);

  expect(recipes).toEqual([]);
  const error = sent.find((s) => s.channel === CH.evtError);
  expect(JSON.stringify(error?.payload)).toContain(missing);
});

test("a batch over a blurred backdrop never asks for the pack, and its copies get the blur", async () => {
  const asked: string[] = [];
  const lazy = async (): Promise<string | undefined> => (asked.push("pack"), join(dir, "no-such-pack"));
  const clip = join(dir, "blur-in.mp4");
  makeTestClip(clip);
  const video = new RecipeRecorder(videoInfo, () => frameOfDistance(5));
  const sent = await runRequest(
    { inputs: [clip], opts: { ...startOpts, frame: true, frameBackdrop: "video" }, copies: 1, outDir: join(dir, "blur-out") },
    video,
    { framePackDir: lazy }
  );
  expect(asked).toEqual([]);
  expect(sent.some((s) => s.channel === CH.evtError)).toBe(false);
  expect(video.recipes.length).toBeGreaterThan(0);
  for (const recipe of video.recipes) expect(JSON.stringify(recipe)).toContain('"blur":{"source":"video"');
});

// ── the poster frame behind the distortion preview ─────────────────────────

test("a video's poster frame is the thumbnail its own backend extracts", async () => {
  const clip = join(dir, "poster.mp4");
  makeTestClip(clip);
  const backends: Backends = {
    video: new BatchStub(videoInfo, () => frameOfDistance(5)),
    photo: new BatchStub(photoInfo, () => frameOfDistance(5)),
  };

  expect(await posterFrameForHost(clip, backends)).toBe("thumb-1");
});

test("a still has no poster frame", async () => {
  const still = join(dir, "poster.jpg");
  makeTestPhoto(still);

  expect(await posterFrameForHost(still, stubBackends())).toBeNull();
});

test("a backend failure yields null instead of throwing", async () => {
  const clip = join(dir, "poster-fail.mp4");
  makeTestClip(clip);
  class Failing extends StubBackend<unknown> {
    async extractThumbnail(): Promise<string> {
      throw new Error("ffmpeg exited 1");
    }
  }
  const backends: Backends = {
    video: new Failing(videoInfo),
    photo: new StubBackend(photoInfo),
  };

  expect(await posterFrameForHost(clip, backends)).toBeNull();
});

test("an unreadable file yields a null poster frame", async () => {
  const heif = join(dir, "poster.heic");
  makeTestHeif(heif);

  expect(await posterFrameForHost(heif, stubBackends())).toBeNull();
});

// ── the metadata-only batch handler ─────────────────────────────────────────

async function runStubbedMetaBatch(req: unknown, behaviour: ConstructorParameters<typeof BatchStub>[2] = {}): Promise<Sent[]> {
  const sent: Sent[] = [];
  const host: BatchHost = {
    backends: {
      video: new BatchStub(videoInfo, () => new Uint8Array(64 * 64), behaviour),
      photo: new BatchStub(photoInfo, () => new Uint8Array(64 * 64), behaviour),
    },
    send: (channel, payload) => sent.push({ channel, payload }),
    signal: new AbortController().signal,
    nowMs: () => 1_780_000_000_000,
    concurrency: 1,
  };
  await runMetadataBatchForHost(req, host);
  return sent;
}

test("a metadata batch where file 2 fails reports its card, the failure, and a count of one", async () => {
  const a = join(dir, "meta-a.jpg");
  const b = join(dir, "meta-b.jpg");
  makeTestPhoto(a);
  makeTestPhoto(b);
  const outDir = join(dir, "meta-out");
  const sent = await runStubbedMetaBatch(
    { inputs: [a, b], opts: { identity: "iphone", capcutMark: false }, outDir },
    { failRenderOf: (input) => input === b }
  );
  const done = sent.filter((s) => s.channel === CH.evtCopyDone);
  const failed = sent.filter((s) => s.channel === CH.evtCopyError);
  expect(done.map((s) => s.payload)).toEqual([{ index: 0, path: expect.stringMatching(/\/meta-out\/[A-Za-z]{16}\.jpg$/), thumb: "thumb-1" }]);
  expect(progressNamesMatchDone(sent)).toBe(true);
  expect(failed.map((s) => indexOf(s.payload))).toEqual([1]);
  expect(sent[sent.length - 1]).toEqual({ channel: CH.evtBatchDone, payload: { passed: 1, total: 2 } });
});

test("a metadata batch with a bad payload sends one error and renders nothing", async () => {
  const bad: unknown[] = [
    { inputs: [], opts: { identity: "iphone", capcutMark: false }, outDir: join(dir, "x") },
    { inputs: [""], opts: { identity: "iphone", capcutMark: false }, outDir: join(dir, "x") },
    { inputs: [join(dir, "meta-a.jpg")], opts: { identity: undefined, capcutMark: false }, outDir: join(dir, "x") },
    { inputs: [join(dir, "meta-a.jpg")], opts: { identity: "bogus", capcutMark: false }, outDir: join(dir, "x") },
    { inputs: [join(dir, "meta-a.jpg")], opts: { identity: "engine", capcutMark: false }, outDir: join(dir, "x") },
    { inputs: [join(dir, "meta-a.jpg")], opts: { identity: "iphone", capcutMark: "yes" }, outDir: join(dir, "x") },
    { inputs: [join(dir, "meta-a.jpg")], opts: { identity: "iphone", capcutMark: false }, outDir: "" },
  ];
  for (const req of bad) {
    const sent = await runStubbedMetaBatch(req);
    expect(sent.map((s) => s.channel)).toEqual([CH.evtError]);
  }
});

test("an absent capcutMark reads as off and the batch goes ahead", async () => {
  const a = join(dir, "meta-c.jpg");
  makeTestPhoto(a);
  const sent = await runStubbedMetaBatch({ inputs: [a], opts: { identity: "clean" }, outDir: join(dir, "meta-out2") });
  expect(sent[sent.length - 1].channel).toBe(CH.evtBatchDone);
});

// ── the main mode's request, at the boundary ───────────────────────────────

async function runRequest(req: unknown, video: BatchStub = new BatchStub(videoInfo, () => frameOfDistance(5)), extra: Partial<BatchHost> = {}): Promise<Sent[]> {
  const sent: Sent[] = [];
  const host: BatchHost = {
    backends: { video, photo: new BatchStub(photoInfo, () => frameOfDistance(5)) },
    send: (channel, payload) => sent.push({ channel, payload }),
    signal: new AbortController().signal,
    nowMs: () => 1_780_000_000_000,
    concurrency: 1,
    ...extra,
  };
  await runBatchForHost(req, host);
  return sent;
}

const stillIn = (name: string): string => {
  const path = join(dir, name);
  makeTestPhoto(path);
  return path;
};

test("a request hands on the size and the place of its banner, and nothing the window adds to them", () => {
  const banner = { path: "/x.webm", atSec: 1, volume: 1, pauseVideo: false, size: 1.4, at: { x: 0.3, y: 0.1 } };
  const parsed = parseUniqueRequest({
    inputs: ["/a.mp4"], outDir: "/out", copies: 1,
    opts: {
      strength: 1, exportFormat: "reels", allowMirror: false, targetDistance: 38, identity: "iphone", edgeMode: "auto",
      banner: { ...banner, box: { x: 0, y: 0, w: 9, h: 9 } },
    },
  });
  expect(parsed.opts.banner).toEqual(banner);
});

test.each([
  ["the request is not an object", () => "x", /request/i],
  ["no files", (b: Req) => ({ ...b, inputs: [] }), /file/i],
  ["a file path that is not text", (b: Req) => ({ ...b, inputs: [7] }), /path/i],
  ["no output folder", (b: Req) => ({ ...b, outDir: "" }), /folder/i],
  ["zero copies", (b: Req) => ({ ...b, copies: 0 }), /copies/i],
  ["a fractional number of copies", (b: Req) => ({ ...b, copies: 1.5 }), /copies/i],
  ["more copies in all than a queue holds", (b: Req) => ({ ...b, inputs: [b.inputs[0], b.inputs[0], b.inputs[0]], copies: 1000 }), /too many/i],
  ["a banner time past the longest copy", (b: Req) => ({ ...b, opts: { ...b.opts, banner: { path: "/x.webm", atSec: 99999, volume: 1, pauseVideo: false } } }), /banner|start/i],
  ["no options", (b: Req) => ({ ...b, opts: undefined }), /settings/i],
  ["an export format it does not know", (b: Req) => ({ ...b, opts: { ...b.opts, exportFormat: "wide" } }), /format/i],
  ["a strength that is text", (b: Req) => ({ ...b, opts: { ...b.opts, strength: "1" } }), /strength/i],
  ["a target distance that is not a number", (b: Req) => ({ ...b, opts: { ...b.opts, targetDistance: Number.NaN } }), /distance/i],
  ["a volume above 100%", (b: Req) => ({ ...b, opts: { ...b.opts, videoVolume: 1.5 } }), /video volume/i],
  ["a frame delay of minus one", (b: Req) => ({ ...b, opts: { ...b.opts, frameDelaySec: -1 } }), /delay/i],
  ["a frame background it does not know", (b: Req) => ({ ...b, opts: { ...b.opts, frame: true, frameBackdrop: "sepia" } }), /background/i],
  ["a banner time below zero", (b: Req) => ({ ...b, opts: { ...b.opts, banner: { path: "/x.webm", atSec: -2, volume: 1, pauseVideo: false } } }), /banner|start/i],
  ["a banner volume above 100%", (b: Req) => ({ ...b, opts: { ...b.opts, banner: { path: "/x.webm", atSec: 0, volume: 3, pauseVideo: false } } }), /banner volume/i],
  ["a banner pause flag that is text", (b: Req) => ({ ...b, opts: { ...b.opts, banner: { path: "/x.webm", atSec: 0, volume: 1, pauseVideo: "yes" } } }), /pause/i],
  ["a banner size past the limit", (b: Req) => ({ ...b, opts: { ...b.opts, banner: { path: "/x.webm", atSec: 0, volume: 1, pauseVideo: false, size: 9 } } }), /banner size/i],
  ["a banner position outside the frame", (b: Req) => ({ ...b, opts: { ...b.opts, banner: { path: "/x.webm", atSec: 0, volume: 1, pauseVideo: false, at: { x: 1.5, y: 0.5 } } } }), /banner position/i],
  ["a banner position that is one number", (b: Req) => ({ ...b, opts: { ...b.opts, banner: { path: "/x.webm", atSec: 0, volume: 1, pauseVideo: false, at: { x: 0.5 } } } }), /banner position/i],
  ["a distortion axis it does not know", (b: Req) => ({ ...b, opts: { ...b.opts, distortionAxis: "diagonal" } }), /axis/i],
  ["a uniquify flag that is text", (b: Req) => ({ ...b, opts: { ...b.opts, uniquify: "no" } }), /uniquify/i],
])("a request with %s is refused in words as one error event, and nothing is rendered", async (_name, make, words) => {
  const input = stillIn("req-in.jpg");
  const video = new RecipeRecorder(videoInfo, () => frameOfDistance(5));
  const sent = await runRequest(make({ inputs: [input], opts: { ...startOpts }, copies: 1, outDir: join(dir, "req-out") }), video);
  expect(sent.map((s) => s.channel)).toEqual([CH.evtError]);
  expect(JSON.stringify(sent[0].payload)).toMatch(words);
  expect(video.recipes).toEqual([]);
});

type Req = { inputs: unknown[]; opts: Record<string, unknown>; copies: number; outDir: string };

test("every file's copies are reported by flat index, and the batch counts the copies written", async () => {
  const a = stillIn("multi-a.jpg");
  const b = stillIn("multi-b.jpg");
  const sent = await runRequest({ inputs: [a, b], opts: { ...startOpts, uniquify: false }, copies: 2, outDir: join(dir, "multi-out") });
  const done = sent.filter((s) => s.channel === CH.evtCopyDone).map((s) => indexOf(s.payload)).sort();
  expect(done).toEqual([0, 1, 2, 3]);
  const progress = sent.filter((s) => s.channel === CH.evtProgress).map((s) => s.payload);
  expect(progress.length).toBeGreaterThan(0);
  expect(progress.every((p) => typeof p === "object" && p !== null && "count" in p && p.count === 4)).toBe(true);
  expect(progressNamesMatchDone(sent)).toBe(true);
  expect(sent[sent.length - 1]).toEqual({ channel: CH.evtBatchDone, payload: { passed: 4, total: 4 } });
  // Uniquify is off: nothing was measured, so no card shows a distance.
  const verified = sent.filter((s) => s.channel === CH.evtCopyDone).some((s) => typeof s.payload === "object" && s.payload !== null && "verify" in s.payload && s.payload.verify !== undefined);
  expect(verified).toBe(false);
});

test("the inter-copy check is reported as one sum over the files that have reached it", async () => {
  const a = stillIn("sum-a.jpg");
  const b = stillIn("sum-b.jpg");
  const sent = await runRequest({ inputs: [a, b], opts: { ...startOpts }, copies: 2, outDir: join(dir, "sum-out") });
  const phases = sent.filter((s) => s.channel === CH.evtPostPass).map((s) => s.payload as { done: number; total: number });
  expect(phases[0]).toEqual({ done: 0, total: 2 });
  expect(Math.max(...phases.map((p) => p.total))).toBe(4);
  const dones = phases.map((p) => p.done);
  expect(dones).toEqual([...dones].sort((x, y) => x - y));
});

test("the thumbnail of a copy with a frame delay is taken once the footage is shown, before a copy that only just fits ends", async () => {
  const pack = join(dir, "thumb-pack");
  mkdirSync(pack, { recursive: true });
  writeFileSync(join(pack, "one.jpg"), "x");
  writeFileSync(join(pack, "CREDITS.json"), JSON.stringify([{ file: "one.jpg" }]));
  const clip = join(dir, "thumb-in.mp4");
  makeTestClip(clip);
  const video = new BatchStub(videoInfo, () => frameOfDistance(5));
  await runRequest(
    { inputs: [clip], opts: { ...startOpts, uniquify: false, frame: true, frameDelaySec: 1 }, copies: 1, outDir: join(dir, "thumb-out") },
    video,
    { framePackDir: pack }
  );
  expect(video.thumbAts).toHaveLength(1);
  expect(video.thumbAts[0]).toBeCloseTo(1.85, 9);
});

test("a frame pack that is only extracted on demand is asked for only when frame mode is on and a video is there", async () => {
  const asked: string[] = [];
  const lazy = async (): Promise<string | undefined> => (asked.push("pack"), join(dir, "no-such-pack"));
  const still = stillIn("lazy-in.jpg");
  await runRequest({ inputs: [still], opts: { ...startOpts, frame: true }, copies: 1, outDir: join(dir, "lazy-out") }, undefined, { framePackDir: lazy });
  expect(asked).toEqual([]);
  const clip = join(dir, "lazy-in.mp4");
  makeTestClip(clip);
  const sent = await runRequest({ inputs: [clip], opts: { ...startOpts, frame: true }, copies: 1, outDir: join(dir, "lazy-out2") }, undefined, { framePackDir: lazy });
  expect(asked).toEqual(["pack"]);
  expect(JSON.stringify(sent[0].payload)).toContain("no-such-pack");
});

// ── reading the list, the banner and the previews ──────────────────────────

test("the banner dialog offers videos only", () => {
  expect(bannerFilters()).toHaveLength(1);
  expect(bannerFilters()[0].extensions).toEqual(VIDEO_EXTENSIONS);
});

test("the file list is read in order, a file that cannot be used carries its own reason, nothing is thrown", async () => {
  const clip = join(dir, "list.mp4");
  makeTestClip(clip);
  const heif = join(dir, "list.heic");
  makeTestHeif(heif);
  const still = stillIn("list.jpg");
  const entries = await inspectFilesForHost([clip, heif, still, join(dir, "absent.mp4")], stubBackends());
  expect(entries.map((e) => e.path)).toEqual([clip, heif, still, join(dir, "absent.mp4")]);
  expect(entries.map((e) => [e.info?.kind ?? null, e.error === null])).toEqual([["video", true], [null, false], ["photo", true], [null, false]]);
  expect(entries[1].error).toContain("HEIC");
});

test("a video over ten minutes is listed with the limit's reason", async () => {
  const clip = join(dir, "list-long.mp4");
  makeTestClip(clip);
  const backends: Backends = { video: new StubBackend({ ...videoInfo, durationSec: 601 }), photo: new StubBackend(photoInfo) };
  const [entry] = await inspectFilesForHost([clip], backends);
  expect(entry.info).toBeNull();
  expect(entry.error).toMatch(/10 minutes/);
});

test("a list that is not a list of paths gives entries or nothing, never an exception", async () => {
  expect(await inspectFilesForHost("x", stubBackends())).toEqual([]);
  const [entry] = await inspectFilesForHost([42], stubBackends());
  expect(entry.info).toBeNull();
  expect(entry.error).not.toBeNull();
});

test("a long list is read a few files at a time, not all at once", async () => {
  const clip = join(dir, "list-many.mp4");
  makeTestClip(clip);
  let running = 0;
  let peak = 0;
  class Slow extends StubBackend<unknown> {
    async probe(): Promise<MediaInfo> {
      peak = Math.max(peak, ++running);
      await new Promise((r) => setTimeout(r, 5));
      running--;
      return videoInfo;
    }
  }
  const backends: Backends = { video: new Slow(videoInfo), photo: new StubBackend(photoInfo) };
  await inspectFilesForHost(Array.from({ length: 20 }, () => clip), backends);
  expect(peak).toBeGreaterThan(1);
  expect(peak).toBeLessThanOrEqual(INSPECT_CONCURRENCY);
});

let bannerClip = "";
function bannerFile(): string {
  if (bannerClip === "") {
    bannerClip = join(dir, "pick-banner.mp4");
    const r = spawnSync(FFMPEG, ["-v", "error", "-y", "-f", "lavfi", "-i", "color=c=0x00ff00:s=160x120:d=1:r=10,format=yuv420p", "-c:v", "libx264", "-an", bannerClip]);
    if (r.status !== 0) throw new Error(r.stderr.toString());
  }
  return bannerClip;
}

test("picking a banner returns what the panel shows about it", async () => {
  const reported: string[] = [];
  const pick = await pickBannerForHost(bannerFile(), stubBackends(), (m) => reported.push(m));
  expect(pick).toEqual({ path: bannerFile(), durationSec: 2, width: 320, height: 240, hasAudio: true, box: WHOLE_PICTURE });
  expect(reported).toEqual([]);
});

test("picking a picture as the banner reports why and returns null", async () => {
  const reported: string[] = [];
  const pick = await pickBannerForHost(stillIn("banner-pic.jpg"), stubBackends(), (m) => reported.push(m));
  expect(pick).toBeNull();
  expect(reported).toHaveLength(1);
  expect(reported[0]).toMatch(/video/i);
});

const clipOf = { bytes: new Uint8Array([1, 2, 3]), width: 320, height: 240 };

test("a preview of footage carries the proxy and the original's length and sound", async () => {
  const clip = join(dir, "prev.mp4");
  makeTestClip(clip);
  const previews = createPreviews(stubBackends(), { source: async () => clipOf, banner: async () => clipOf });
  expect(await previews.source(clip)).toEqual({ ...clipOf, durationSec: 2, hasAudio: true });
});

test("a preview of a still, or of a file that cannot be read, is an error in its place, not an exception", async () => {
  const previews = createPreviews(stubBackends(), { source: async () => clipOf, banner: async () => clipOf });
  expect(await previews.source(stillIn("prev.jpg"))).toEqual({ error: expect.stringMatching(/video/i) });
  expect(await previews.source(join(dir, "absent.mp4"))).toEqual({ error: expect.any(String) });
});

test("a newer preview of the same kind stops the one before it, and the other kind is left alone", async () => {
  const clip = join(dir, "prev2.mp4");
  makeTestClip(clip);
  const signals: AbortSignal[] = [];
  const slow = (_p: unknown, _i: unknown, signal?: AbortSignal) =>
    new Promise<typeof clipOf>((resolve, reject) => {
      if (signal) signals.push(signal);
      signal?.addEventListener("abort", () => reject(new Error("stopped")));
      setTimeout(() => resolve(clipOf), 40);
    });
  const previews = createPreviews(stubBackends(), { source: slow, banner: slow });
  const first = previews.source(clip);
  const banner = previews.banner(bannerFile());
  await new Promise((r) => setTimeout(r, 10));
  const second = previews.source(clip);
  expect(await first).toEqual({ error: expect.any(String) });
  expect(await second).toMatchObject({ width: 320 });
  expect(await banner).toMatchObject({ width: 320 });
});

/** A render that stays busy until it is aborted, then takes a moment to clean up, as ffmpeg and the temp folder do. */
function busyRender() {
  const seen: { aborted: boolean; cleaned: boolean }[] = [];
  // The footage renderer takes (input, info, signal) and the banner's (banner, signal).
  const render = (...args: unknown[]) =>
    new Promise<typeof clipOf>((_resolve, reject) => {
      const signal = args.find((a): a is AbortSignal => a instanceof AbortSignal);
      const state = { aborted: false, cleaned: false };
      seen.push(state);
      const stop = () => {
        state.aborted = true;
        setTimeout(() => { state.cleaned = true; reject(new Error("stopped")); }, 20);
      };
      if (signal?.aborted) stop();
      else signal?.addEventListener("abort", stop);
    });
  /** Probing the real clip takes a moment: wait until the render has begun. */
  const started = async () => { while (seen.length === 0) await new Promise((r) => setTimeout(r, 5)); };
  return { seen, render, started };
}

test("the renderer can say it no longer wants a clip: that kind is stopped, the other is left alone", async () => {
  const clip = join(dir, "prev-cancel.mp4");
  makeTestClip(clip);
  const src = busyRender();
  const ban = busyRender();
  const previews = createPreviews(stubBackends(), { source: src.render, banner: ban.render });
  const source = previews.source(clip);
  void previews.banner(bannerFile());
  await Promise.all([src.started(), ban.started()]);
  previews.cancel("source");
  expect(await source).toEqual({ error: expect.any(String) });
  expect(src.seen[0].aborted).toBe(true);
  expect(ban.seen[0].aborted).toBe(false);
  previews.cancel("banner");
});

test("a cancel naming nothing the host knows is ignored", () => {
  const previews = createPreviews(stubBackends(), { source: async () => clipOf, banner: async () => clipOf });
  expect(() => previews.cancel("everything")).not.toThrow();
  expect(() => previews.cancel(undefined)).not.toThrow();
});

test("closing the previews stops both and returns only after their clean-up has finished", async () => {
  const clip = join(dir, "prev-close.mp4");
  makeTestClip(clip);
  const src = busyRender();
  const ban = busyRender();
  const previews = createPreviews(stubBackends(), { source: src.render, banner: ban.render });
  const source = previews.source(clip);
  const banner = previews.banner(bannerFile());
  await Promise.all([src.started(), ban.started()]);
  await previews.close();
  expect(src.seen[0]).toEqual({ aborted: true, cleaned: true });
  expect(ban.seen[0]).toEqual({ aborted: true, cleaned: true });
  expect(await source).toEqual({ error: expect.any(String) });
  expect(await banner).toEqual({ error: expect.any(String) });
});

test("after closing, a preview is refused without starting any work", async () => {
  const clip = join(dir, "prev-closed.mp4");
  makeTestClip(clip);
  let started = 0;
  const render = async () => { started++; return clipOf; };
  const previews = createPreviews(stubBackends(), { source: render, banner: render });
  await previews.close();
  expect(await previews.source(clip)).toEqual({ error: expect.any(String) });
  expect(started).toBe(0);
});

test("the background names are the pack's file names, and an unreadable pack gives none", async () => {
  const pack = join(dir, "names-pack");
  mkdirSync(pack, { recursive: true });
  writeFileSync(join(pack, "b.jpg"), "x");
  writeFileSync(join(pack, "a.jpg"), "x");
  writeFileSync(join(pack, "CREDITS.json"), JSON.stringify([{ file: "b.jpg" }, { file: "a.jpg" }]));
  expect(await backgroundNamesForHost(pack)).toEqual(["a.jpg", "b.jpg"]);
  expect(await backgroundNamesForHost(join(dir, "nowhere"))).toEqual([]);
});

// ── batch identity ──────────────────────────────────────────────────────────

const batchIdsOf = (sent: Sent[]): unknown[] =>
  sent.map((s) => (typeof s.payload === "object" && s.payload !== null && "batchId" in s.payload ? s.payload.batchId : undefined));

test("every event of a main-mode batch carries the batch id the request came with", async () => {
  const a = stillIn("id-a.jpg");
  const b = stillIn("id-b.jpg");
  const sent = await runRequest({ batchId: "b-7", inputs: [a, b], opts: { ...startOpts }, copies: 2, outDir: join(dir, "id-out") });
  const channels = new Set(sent.map((s) => s.channel));
  expect(channels).toContain(CH.evtProgress);
  expect(channels).toContain(CH.evtCopyDone);
  expect(channels).toContain(CH.evtBatchDone);
  expect(new Set(batchIdsOf(sent))).toEqual(new Set(["b-7"]));
});

test("the failure of a batch carries its id, so the screen can tell whose it is", async () => {
  const sent = await runRequest({ batchId: "b-8", inputs: [], opts: { ...startOpts }, copies: 1, outDir: join(dir, "id-out2") });
  expect(sent.map((s) => s.channel)).toEqual([CH.evtError]);
  expect(batchIdsOf(sent)).toEqual(["b-8"]);
});

test("every event of a metadata batch carries its batch id, a failed file's included", async () => {
  const a = join(dir, "id-meta-a.jpg");
  const b = join(dir, "id-meta-b.jpg");
  makeTestPhoto(a);
  makeTestPhoto(b);
  const sent = await runStubbedMetaBatch(
    { batchId: "m-1", inputs: [a, b], opts: { identity: "iphone", capcutMark: false }, outDir: join(dir, "id-meta-out") },
    { failRenderOf: (input) => input === b }
  );
  expect(sent.map((s) => s.channel)).toContain(CH.evtCopyError);
  expect(new Set(batchIdsOf(sent))).toEqual(new Set(["m-1"]));
});

test("a failed inter-copy check after every copy was written is told once in the batch-done event", async () => {
  const a = stillIn("warn-in.jpg");
  const asked = new Map<string, number>();
  // A copy is looked at once when it is made; looking at it again is the inter-copy check.
  const frameFor = (path: string) => {
    const n = (asked.get(path) ?? 0) + 1;
    asked.set(path, n);
    if (n > 1) throw new Error("ffmpeg exited 1");
    return frameOfDistance(5);
  };
  const sent = await runRequest(
    { inputs: [a], opts: { ...startOpts }, copies: 2, outDir: join(dir, "warn-out") },
    undefined,
    { concurrency: 2, backends: { video: new BatchStub(videoInfo, frameFor), photo: new BatchStub(photoInfo, frameFor) } }
  );
  const last = sent[sent.length - 1];
  expect(last.channel).toBe(CH.evtBatchDone);
  expect(JSON.stringify(last.payload)).toMatch(/passed":2/);
  expect(JSON.stringify(last.payload)).toMatch(/compared/);
  expect(sent.filter((s) => s.channel === CH.evtCopyError)).toEqual([]);
});

test.each([
  ["a folder", (): string => { const d = join(dir, "reason-folder.mp4"); mkdirSync(d, { recursive: true }); return d; }, "This is a folder"],
  ["a file that is not media at all", (): string => { const f = join(dir, "reason-text.mp4"); writeFileSync(f, "not a video"); return f; }, "The file is damaged or is not a video"],
  ["a file that is gone", (): string => join(dir, "reason-gone.mp4"), "File not found"],
  ["a HEIC photo", (): string => { const f = join(dir, "reason.heic"); makeTestHeif(f); return f; }, "HEIC files cannot be opened: save it as JPEG or PNG"],
])("%s is listed with a short reason, without its path", async (_name, make, reason) => {
  const path = make();
  const [entry] = await inspectFilesForHost([path], stubBackends());
  expect(entry.info).toBeNull();
  expect(entry.error).toBe(reason);
});

test("a damaged file of a metadata batch says why on its card, in the chosen language and without its path", async () => {
  const broken = join(dir, "meta-broken.mp4");
  writeFileSync(broken, "not a video");
  const ask = async (): Promise<string> => {
    const sent = await runStubbedMetaBatch({ inputs: [broken], opts: { identity: "iphone", capcutMark: false }, outDir: join(dir, "meta-broken-out") });
    return JSON.stringify(sent.filter((s) => s.channel === CH.evtCopyError).map((s) => s.payload));
  };
  expect(await ask()).toContain('"message":"The file is damaged or is not a video"');
  setLangForHost("ru");
  try {
    expect(await ask()).not.toMatch(/Cannot|meta-broken/);
  } finally {
    setLangForHost("en");
  }
});

test("the host refuses in the language the window last told it, and refuses an unknown one", async () => {
  const folder = join(dir, "lang-folder.mp4");
  mkdirSync(folder, { recursive: true });
  setLangForHost("ru");
  const [entry] = await inspectFilesForHost([folder], stubBackends());
  expect(entry.error).toBe("Это папка");
  expect(() => setLangForHost("de")).toThrow();
  expect(pickerFilters()[1].name).toBe("Видео");
  setLangForHost("en");
  expect(pickerFilters()[1].name).toBe("Video");
});
