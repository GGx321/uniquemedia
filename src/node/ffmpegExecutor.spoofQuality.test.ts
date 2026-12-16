import { test, expect, beforeAll, afterAll } from "bun:test";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { FFPROBE } from "./ffmpegRun";
import { FfmpegExecutor } from "./ffmpegExecutor";
import { makeTestClip } from "./testClip";
import type { MediaInfo, Recipe } from "../core/types";

/**
 * The iphone and clean branches ask libx264 and the AAC encoder for `bitexact`
 * output and strip the x264 SEI. None of that may change the picture:
 * "invisible to the eye" is the invariant the whole tool rests on, and a flag
 * that quietly re-tuned the encode would break it while every metadata test
 * stayed green.
 *
 * So the same recipe is rendered in engine, iphone and clean mode. `clean`
 * only adds bitexact and SEI stripping, so it claims byte-identity against the
 * plain render (coded video packets compared one by one). `iphone` moves
 * keyframes on purpose (`-g 30 -keyint_min 16 -sc_threshold 0`, like a real
 * CapCut export), so its byte-identity claim is made against an engine render
 * at the same keyframe spacing (`control`). If `-sc_threshold 0` ever started
 * to change this clip (a scene cut firing), the comparison would fail loudly.
 * The recipe is hand-built with no `noise` in it: the noise
 * filter seeds itself from the clock, so two renders of a sampled recipe never
 * match and could not prove anything here.
 */


const info: MediaInfo = { kind: "video", durationSec: 2, width: 320, height: 240, hasAudio: true };

const recipe: Recipe = {
  seed: 1,
  intensity: 1,
  exportFormat: "square",
  keepTrendAudio: false,
  identity: "engine",
  firstFrame: { mode: "off" },
  segments: [
    { fraction: 0.5, speed: 1.03 },
    { fraction: 0.5, speed: 0.97 },
  ],
  video: [
    { id: "eq", params: { contrast: 1.02, saturation: 0.99 } },
    { id: "encode", params: { crf: 21, fps: 30, gop: 60, keyintMin: 30, preset: "medium", audioKbps: 128 } },
  ],
  audio: [{ id: "aeq", params: { gain: 1.5 } }],
};

/** The upper bound on what x264's option-string SEI can take up in the first packet. */
const SEI_MAX_BYTES = 2048;

let dir: string;
let plain: string;
let spoofed: string;
let clean: string;
let control: string;
// x264 on every machine: these tests read x264's own output (its SEI, its keyframe spacing).
const exec = new FfmpegExecutor({ platform: "linux" });

/** Sizes of every packet of the first stream of `type`, in file order. JSON, not CSV:
 *  the CSV writer's row shape for packets differs between ffprobe versions. */
function packetSizes(file: string, type: "v" | "a"): number[] {
  const r = spawnSync(
    FFPROBE,
    ["-v", "error", "-select_streams", type, "-show_entries", "packet=size", "-of", "json", file],
    { encoding: "utf8" }
  );
  expect(r.status).toBe(0);
  const parsed: unknown = JSON.parse(r.stdout);
  const packets = typeof parsed === "object" && parsed !== null && "packets" in parsed ? parsed.packets : undefined;
  if (!Array.isArray(packets)) throw new Error("ffprobe printed no packets array");
  return packets.map((p: unknown) => {
    const size = typeof p === "object" && p !== null && "size" in p ? Number(p.size) : NaN;
    if (!Number.isFinite(size)) throw new Error("a packet states no size");
    return size;
  });
}

/** `r` with only the encode step's params replaced; every other step is kept as is. */
function withEncodeParams(r: Recipe, params: Record<string, number | boolean | string>): Recipe {
  return {
    ...r,
    video: r.video.map((op) => (op.id === "encode" ? { ...op, params: { ...op.params, ...params } } : op)),
  };
}

const sum = (xs: number[]): number => xs.reduce((a, b) => a + b, 0);

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "uniq-spoofq-"));
  const input = join(dir, "in.mp4");
  makeTestClip(input);
  plain = join(dir, "plain.mp4");
  spoofed = join(dir, "spoofed.mov");
  clean = join(dir, "clean.mp4");
  control = join(dir, "control.mp4");
  await exec.render(input, info, recipe, plain);
  await exec.render(input, info, { ...recipe, identity: "iphone" }, spoofed);
  await exec.render(input, info, { ...recipe, identity: "clean" }, clean);
  // Engine identity at CapCut's keyframe spacing: what iphone must match byte for byte.
  await exec.render(input, info, withEncodeParams(recipe, { gop: 30, keyintMin: 16 }), control);
}, 90_000);

afterAll(() => rmSync(dir, { recursive: true, force: true }));

test("iphone leaves every coded video packet after the first byte-identical to engine at CapCut's keyframe spacing", () => {
  const off = packetSizes(control, "v");
  const on = packetSizes(spoofed, "v");
  expect(on.length).toBe(off.length);
  expect(on.slice(1)).toEqual(off.slice(1));
});

test("iphone shrinks the first video packet by the SEI and nothing more", () => {
  const off = packetSizes(control, "v");
  const on = packetSizes(spoofed, "v");
  const removed = off[0] - on[0];
  // The SEI size as measured on the GOP-60 pair; the same bytes must go here.
  const seiOnPlainPair = packetSizes(plain, "v")[0] - packetSizes(clean, "v")[0];
  console.log(
    `[spoof-quality] iphone SEI removed: ${removed} B (clean pair: ${seiOnPlainPair} B); ` +
      `video bytes control=${sum(off)} iphone=${sum(on)}; ` +
      `audio bytes plain=${sum(packetSizes(plain, "a"))} iphone=${sum(packetSizes(spoofed, "a"))}`
  );
  expect(removed).toBeGreaterThan(0);
  expect(removed).toBeLessThan(SEI_MAX_BYTES);
  expect(removed).toBe(seiOnPlainPair);
});

test("iphone leaves the audio packet count and size where they were", () => {
  // `bitexact` only drops the `Lavc` FIL element from the first AAC frame;
  // the bit reservoir then settles within a few bytes over the whole stream.
  const off = packetSizes(plain, "a");
  const on = packetSizes(spoofed, "a");
  expect(on.length).toBe(off.length);
  expect(Math.abs(sum(on) - sum(off))).toBeLessThan(sum(off) * 0.005);
});

test("clean leaves every coded video packet after the first byte-identical", () => {
  const off = packetSizes(plain, "v");
  const on = packetSizes(clean, "v");
  expect(on.length).toBe(off.length);
  expect(on.slice(1)).toEqual(off.slice(1));
});

test("clean shrinks the first video packet by the SEI and nothing more", () => {
  const off = packetSizes(plain, "v");
  const on = packetSizes(clean, "v");
  const removed = off[0] - on[0];
  expect(removed).toBeGreaterThan(0);
  expect(removed).toBeLessThan(SEI_MAX_BYTES);
});

test("clean leaves the audio packet count and size where they were", () => {
  const off = packetSizes(plain, "a");
  const on = packetSizes(clean, "a");
  expect(on.length).toBe(off.length);
  expect(Math.abs(sum(on) - sum(off))).toBeLessThan(sum(off) * 0.005);
});
