import { test, expect, beforeAll, afterAll } from "bun:test";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { spawnSync } from "node:child_process";
import { FfmpegExecutor } from "./ffmpegExecutor";
import { makeTestClip } from "./testClip";
import { sampleRecipe } from "../core/sampler";
import { sampleDeviceProfile } from "../core/deviceProfile";
import type { DeviceProfile } from "../core/deviceProfile";
import { FFPROBE } from "./ffmpegRun";

/**
 * The `iphone` video identity replicates a real iPhone clip that was re-exported
 * through CapCut: no Make, Model, Software or GPS (the export stripped them), and
 * an iPhone's feel carried by the container instead — `qt  ` brand, Apple handler
 * fields, real creation times, a 600 video timescale. These tests render the
 * whole pass for real and read it back with ffprobe and the bundled exiftool.
 */

const EXIFTOOL = resolve(import.meta.dir, "../../node_modules/exiftool-vendored.pl/bin/exiftool");

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null;

interface Probed {
  format: Record<string, string>;
  video: Record<string, string>;
  audio: Record<string, string>;
  videoTimeBase: string;
}

function tagsOf(value: unknown): Record<string, string> {
  const tags = isRecord(value) ? value.tags : undefined;
  if (!isRecord(tags)) return {};
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(tags)) if (typeof v === "string") out[k] = v;
  return out;
}

function ffprobe(path: string): Probed {
  const r = spawnSync(FFPROBE, ["-v", "error", "-print_format", "json", "-show_format", "-show_streams", path], {
    encoding: "utf8",
  });
  expect(r.status).toBe(0);
  const parsed: unknown = JSON.parse(r.stdout);
  const streams = isRecord(parsed) && Array.isArray(parsed.streams) ? parsed.streams : [];
  const streamOf = (type: string): unknown => streams.find((s: unknown) => isRecord(s) && s.codec_type === type);
  const video = streamOf("video");
  return {
    format: tagsOf(isRecord(parsed) ? parsed.format : undefined),
    video: tagsOf(video),
    audio: tagsOf(streamOf("audio")),
    videoTimeBase: isRecord(video) && typeof video.time_base === "string" ? video.time_base : "",
  };
}

/** `[Group] Tag : value` lines for the named tags, every occurrence (`-a`), grouped by family 1. */
function exif(path: string, ...tags: string[]): { group: string; tag: string; value: string }[] {
  const r = spawnSync(EXIFTOOL, ["-a", "-s", "-G1", ...tags.map((t) => `-${t}`), path], { encoding: "utf8" });
  expect(r.status).toBe(0);
  return r.stdout
    .split("\n")
    .map((line) => /^\[([^\]]+)\]\s+(\S+)\s+:\s(.*)$/.exec(line))
    .filter((m): m is RegExpExecArray => m !== null)
    .map((m) => ({ group: m[1], tag: m[2], value: m[3] }));
}

/** Every Track<N> group's values for one tag. */
const perTrack = (path: string, tag: string): { group: string; value: string }[] =>
  exif(path, tag).filter((e) => e.tag === tag && /^Track\d+$/.test(e.group));

let dir: string;
// x264 on every machine: these tests read x264's own output (its SEI, its keyframe spacing).
const exec = new FfmpegExecutor({ platform: "linux" });

const NOW_MS = 1_748_000_000_000; // fixed for determinism
const SEED_A = 42;
const SEED_B = 43;

interface Copy {
  output: string;
  profile: DeviceProfile;
  probed: Probed;
}
const copies = new Map<number, Copy>();

function copyOf(seed: number): Copy {
  const c = copies.get(seed);
  if (!c) throw new Error(`fixture missing for seed ${seed}`);
  return c;
}

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "uniq-meta-"));
  const input = join(dir, "in.mp4");
  makeTestClip(input);
  const info = await exec.probe(input);
  for (const seed of [SEED_A, SEED_B]) {
    const output = join(dir, `out_${seed}.mov`);
    const recipe = sampleRecipe(
      {
        strength: 1.0,
        exportFormat: "square",
        keepTrendAudio: false,
        allowMirror: false,
        targetDistance: 90,
        identity: "iphone",
        edgeMode: "auto",
        distortion: false,
        distortionAxis: "h",
        distortionStrength: 0,
        firstFrame: { mode: "off" },
      },
      seed,
      1
    );
    const profile = sampleDeviceProfile(seed, NOW_MS);
    await exec.render(input, info, recipe, output);
    await exec.applyIdentity(output, "iphone", profile, false);
    copies.set(seed, { output, profile, probed: ffprobe(output) });
  }
}, 120_000);

afterAll(() => {
  rmSync(dir, { recursive: true, force: true });
});

// ── what the reference does not carry ─────────────────────────────────────

test("the video carries no make, model, software or location", () => {
  const { output, probed } = copyOf(SEED_A);
  for (const tags of [probed.format, probed.video, probed.audio]) {
    for (const k of Object.keys(tags)) expect(k).not.toMatch(/make|model|software|location|gps/i);
  }
  expect(exif(output, "Make", "Model", "Software", "GPSCoordinates")).toEqual([]);
});

test("the video has no meta/Keys box at all", () => {
  const bytes = readFileSync(copyOf(SEED_A).output);
  expect(bytes.includes("keys")).toBe(false);
  expect(bytes.includes("mdta")).toBe(false);
  expect(bytes.includes("com.apple")).toBe(false);
});

// ── creation time ─────────────────────────────────────────────────────────

test.each(["format", "video", "audio"] as const)("%s creation_time is the profile's instant, not the zero date", (where) => {
  const { profile, probed } = copyOf(SEED_A);
  const created = probed[where].creation_time;
  expect(created).toBeDefined();
  expect(created?.startsWith("0000")).toBe(false);
  expect(Date.parse(created ?? "")).toBe(Math.floor(profile.creationUtcMs / 1000) * 1000);
});

test("modify time is the create time plus two seconds in mvhd, tkhd and mdhd", () => {
  const { output, profile } = copyOf(SEED_A);
  const created = new Date(profile.creationUtcMs);
  const modified = new Date(profile.creationUtcMs + 2000);
  const fmt = (d: Date): string => d.toISOString().slice(0, 19).replace(/-/g, ":").replace("T", " ");
  const all = exif(output, "CreateDate", "ModifyDate", "TrackCreateDate", "TrackModifyDate", "MediaCreateDate", "MediaModifyDate");
  expect(all.length).toBe(2 + 2 * 2 * 2); // mvhd + (tkhd + mdhd) x 2 tracks, create + modify each
  for (const e of all) {
    expect(e.value.startsWith(fmt(/Create/.test(e.tag) ? created : modified))).toBe(true);
  }
});

test("two copies carry two different creation times", () => {
  const a = copyOf(SEED_A).probed.format.creation_time;
  const b = copyOf(SEED_B).probed.format.creation_time;
  expect(a).toBeDefined();
  expect(b).toBeDefined();
  expect(a).not.toBe(b);
});

// ── container identity ────────────────────────────────────────────────────

test("the container is a qt file with minor version 0", () => {
  const { format } = copyOf(SEED_A).probed;
  expect(format.major_brand).toBe("qt  ");
  expect(format.minor_version).toBe("0");
  expect(format.compatible_brands).toBe("qt  ");
});

test("the video stream says H.264, a zero vendor and Core Media Video", () => {
  const { video } = copyOf(SEED_A).probed;
  expect(video.handler_name).toBe("Core Media Video");
  expect(video.encoder).toBe("H.264");
  expect(video.vendor_id).toBe("[0][0][0][0]");
});

test("the audio stream says Core Media Audio", () => {
  expect(copyOf(SEED_A).probed.audio.handler_name).toBe("Core Media Audio");
});

test.each(["video", "audio"] as const)("%s language is und, not the muxer's Unknown", (where) => {
  expect(copyOf(SEED_A).probed[where].language).toBe("und");
});

test("every handler box of both tracks names Apple as its vendor", () => {
  const vendors = perTrack(copyOf(SEED_A).output, "HandlerVendorID");
  // media handler + data handler, for each of the two tracks
  expect(vendors.length).toBe(4);
  for (const v of vendors) expect(v.value).toBe("Apple");
});

test("the video header uses ditherCopy with an 0x8000 OpColor", () => {
  const { output } = copyOf(SEED_A);
  const modes = perTrack(output, "GraphicsMode");
  expect(modes.length).toBe(1);
  expect(modes[0].value).toBe("ditherCopy");
  const colours = perTrack(output, "OpColor");
  expect(colours.map((c) => c.value)).toEqual(["32768 32768 32768"]);
});

test("the video media timescale is 600", () => {
  const { output, probed } = copyOf(SEED_A);
  expect(probed.videoTimeBase).toBe("1/600");
  expect(perTrack(output, "MediaTimeScale").some((t) => t.value === "600")).toBe(true);
});

// ── CapCut container parity: box order, timescale, level, keyframes ───────

interface Box {
  type: string;
  start: number;
  /** Offset of the first payload byte. */
  body: number;
  end: number;
}

/** The boxes laid end to end in `bytes[from, to)`. */
function boxesIn(bytes: Buffer, from: number, to: number): Box[] {
  const out: Box[] = [];
  for (let at = from; at + 8 <= to; ) {
    const size = bytes.readUInt32BE(at);
    if (size < 8) break;
    out.push({ type: bytes.toString("latin1", at + 4, at + 8), start: at, body: at + 8, end: Math.min(at + size, to) });
    at += size;
  }
  return out;
}

/** Follows a path of box types down from the file's top level. */
function boxAt(bytes: Buffer, path: string[], within: Box[] = boxesIn(bytes, 0, bytes.length)): Box | undefined {
  const [head, ...rest] = path;
  const box = within.find((b) => b.type === head);
  if (!box || rest.length === 0) return box;
  return boxAt(bytes, rest, boxesIn(bytes, box.body, box.end));
}

/** The `trak` whose `hdlr` subtype is `vide` or `soun`. */
function trakOf(bytes: Buffer, subtype: "vide" | "soun"): Box {
  const moov = boxAt(bytes, ["moov"]);
  const traks = moov ? boxesIn(bytes, moov.body, moov.end).filter((b) => b.type === "trak") : [];
  const trak = traks.find((t) => {
    const hdlr = boxAt(bytes, ["mdia", "hdlr"], boxesIn(bytes, t.body, t.end));
    return hdlr !== undefined && bytes.toString("latin1", hdlr.body + 8, hdlr.body + 12) === subtype;
  });
  if (!trak) throw new Error(`no ${subtype} track`);
  return trak;
}

/** Timescale of an `mvhd` / `mdhd` (version 0: 4 bytes of flags, 2 times, then it). */
const timescaleAt = (bytes: Buffer, box: Box | undefined): number =>
  box ? bytes.readUInt32BE(box.body + 12) : -1;

test("a copy ends in moov, with the movie timescale equal to the audio sample rate, level 4.1 and a keyframe every 30 frames", async () => {
  const input = join(dir, "reels_in.mp4");
  const output = join(dir, "reels_out.mov");
  makeTestClip(input);
  const info = await exec.probe(input);
  const recipe = sampleRecipe(
    {
      strength: 1.0,
      exportFormat: "reels",
      keepTrendAudio: false,
      allowMirror: false,
      targetDistance: 90,
      identity: "iphone",
      edgeMode: "auto",
      distortion: false,
      distortionAxis: "h",
      distortionStrength: 0,
      firstFrame: { mode: "off" },
    },
    SEED_A,
    1
  );
  await exec.render(input, info, recipe, output);
  await exec.applyIdentity(output, "iphone", sampleDeviceProfile(SEED_A, NOW_MS), false);
  const bytes = readFileSync(output);

  expect(boxesIn(bytes, 0, bytes.length).map((b) => b.type)).toEqual(["ftyp", "wide", "mdat", "moov"]);

  const audioRate = timescaleAt(bytes, boxAt(bytes, ["mdia", "mdhd"], boxesIn(bytes, trakOf(bytes, "soun").body, trakOf(bytes, "soun").end)));
  expect(audioRate).toBe(info.audioSampleRate ?? -2);
  expect(timescaleAt(bytes, boxAt(bytes, ["moov", "mvhd"]))).toBe(audioRate);

  const video = trakOf(bytes, "vide");
  const stbl = (type: string): Box | undefined =>
    boxAt(bytes, ["mdia", "minf", "stbl", type], boxesIn(bytes, video.body, video.end));
  const avc1 = stbl("stsd");
  const avcC = avc1 ? bytes.indexOf("avcC", avc1.body, "latin1") : -1;
  expect(bytes[avcC + 4 + 3]).toBe(41); // configurationVersion, profile, compat, then level_idc

  const stss = stbl("stss");
  const count = stss ? bytes.readUInt32BE((stss.body) + 4) : 0;
  const syncs = Array.from({ length: count }, (_, i) => bytes.readUInt32BE((stss?.body ?? 0) + 8 + i * 4));
  expect(syncs.length).toBeGreaterThanOrEqual(2);
  expect(syncs).toEqual(syncs.map((_, i) => 1 + 30 * i));
}, 60_000);

// ── Apple's moov layout (matchAppleMoovLayout, the last step of the identity) ──

test("every data handler is alis / Core Media Data Handler, so the muxer's url / DataHandler residual is gone", () => {
  const bytes = readFileSync(copyOf(SEED_A).output);
  for (const sub of ["vide", "soun"] as const) {
    const trak = trakOf(bytes, sub);
    const hdlr = boxAt(bytes, ["mdia", "minf", "hdlr"], boxesIn(bytes, trak.body, trak.end));
    expect(hdlr && bytes.toString("latin1", hdlr.body + 8, hdlr.body + 12)).toBe("alis");
    expect(hdlr && bytes.toString("latin1", hdlr.body + 25, hdlr.end)).toBe("Core Media Data Handler");
  }
  expect(bytes.includes("DataHandler", 0, "latin1")).toBe(false);
});

test("both tracks have tkhd flags 0x00000F and the audio alternate group is 0", () => {
  const bytes = readFileSync(copyOf(SEED_A).output);
  for (const sub of ["vide", "soun"] as const) {
    const trak = trakOf(bytes, sub);
    const tkhd = boxAt(bytes, ["tkhd"], boxesIn(bytes, trak.body, trak.end));
    expect(tkhd && bytes.readUInt32BE(tkhd.body) & 0xffffff).toBe(0x00000f);
    if (sub === "soun") expect(tkhd && bytes.readUInt16BE(tkhd.body + 34)).toBe(0);
  }
});

test("the video trak has a tapt after its tkhd and its avc1 has no pasp", () => {
  const bytes = readFileSync(copyOf(SEED_A).output);
  const trak = trakOf(bytes, "vide");
  const types = boxesIn(bytes, trak.body, trak.end).map((b) => b.type);
  expect(types.slice(0, 2)).toEqual(["tkhd", "tapt"]);
  expect(bytes.subarray(trak.body, trak.end).includes("pasp", 0, "latin1")).toBe(false);
  expect(bytes.subarray(trak.body, trak.end).includes("avcC", 0, "latin1")).toBe(true);
});
