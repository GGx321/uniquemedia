import { test, expect, beforeAll, afterAll } from "bun:test";
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { FFMPEG, FFPROBE } from "./ffmpegRun";
import { FfmpegExecutor } from "./ffmpegExecutor";
import { makeHighEntropyClip, makeTestClip } from "./testClip";
import { buildArgs, maxCopyBytes, type VideoEncoder } from "../core/filterGraph";
import { sampleDeviceProfile } from "../core/deviceProfile";
import { sampleRecipe } from "../core/sampler";
import type { MediaInfo, Recipe, ResolvedCopyOptions } from "../core/types";

/**
 * An `iphone` video copy on a Mac is made by Apple's encoder. Real hardware is
 * not assumed: the fallback and the stop are driven through an injected
 * argument builder, which makes the first try fail or overshoot anywhere.
 */

/** The `avcC` of the reference this mode copies (1080x1920, High, level 4.1). */
const REFERENCE_AVCC = "01640029ffe1001127640029ac56501100f1e5e6a02020204001000428ee3cb0fdf8f800";

const opts: ResolvedCopyOptions = {
  strength: 1, exportFormat: "reels", keepTrendAudio: false, allowMirror: false,
  targetDistance: 60, identity: "iphone", edgeMode: "auto", firstFrame: { mode: "off" },
  distortion: false, distortionAxis: "h", distortionStrength: 0,
};

/** Whether this machine's ffmpeg opens VideoToolbox at 1080x1920. Asked, not
 *  guessed from the platform: CI's virtual Macs may not have the encoder. */
const appleOpens =
  spawnSync(FFMPEG, [
    "-v", "error", "-f", "lavfi", "-i", "color=size=1080x1920:rate=30:duration=0.2", "-pix_fmt", "yuv420p",
    "-c:v", "h264_videotoolbox", "-f", "null", "-",
  ]).status === 0;

let dir: string;
let clip: string;
let noisy: string;
let info: MediaInfo;
let noisyInfo: MediaInfo;
const real = new FfmpegExecutor({ platform: "linux" });

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "uniq-apple-"));
  clip = join(dir, "in.mp4");
  makeTestClip(clip);
  noisy = join(dir, "noisy.mp4");
  makeHighEntropyClip(noisy, 10);
  info = await real.probe(clip);
  noisyInfo = await real.probe(noisy);
}, 120_000);
afterAll(() => rmSync(dir, { recursive: true, force: true }));

const recipe: Recipe = sampleRecipe(opts, 42, 1);

/** Swaps the encoder in an argument list, whatever the encoder choice. */
const withEncoder = (args: string[], encoder: string): string[] =>
  args.map((a) => (a === "h264_videotoolbox" ? encoder : a));

/** The x264 list with the rate control taken away: a file as big as the source's noise. */
const unbounded = (args: string[]): string[] => {
  const out = [...args];
  for (const flag of ["-maxrate", "-bufsize"]) out.splice(out.indexOf(flag), 2);
  out[out.indexOf("-crf") + 1] = "1";
  return out;
};

/** A first try that works and comes out far above the ceiling. */
const tooBig = (): string[] => unbounded(buildArgs(recipe, noisyInfo, true, "x264"));

/** An executor on a "Mac" whose Apple attempt is `first(...)`; the encoders asked for are logged. */
function macWith(first: (args: string[], encoder: VideoEncoder) => string[], onBuild?: (e: VideoEncoder) => void) {
  const asked: VideoEncoder[] = [];
  const exec = new FfmpegExecutor({
    platform: "darwin",
    build: (r, i, z, encoder = "x264") => {
      asked.push(encoder);
      onBuild?.(encoder);
      const args = buildArgs(r, i, z, encoder);
      return encoder === "apple" ? first(args, encoder) : args;
    },
  });
  return { exec, asked };
}

function avcc(file: string): string {
  const b = readFileSync(file);
  const at = b.indexOf("avcC");
  return b.subarray(at + 4, at - 4 + b.readUInt32BE(at - 4)).toString("hex");
}

test.skipIf(!appleOpens)("a Mac copy has the reference's avcC and no trace of x264 or Lavc", async () => {
  const exec = new FfmpegExecutor({ platform: "darwin" });
  const out = join(dir, "apple.mov");
  await exec.render(clip, info, recipe, out);
  await exec.applyIdentity(out, "iphone", sampleDeviceProfile(7, 1_748_000_000_000), false);
  expect(avcc(out)).toBe(REFERENCE_AVCC);
  const bytes = readFileSync(out);
  for (const s of ["x264", "Lavc"]) expect(bytes.indexOf(s)).toBe(-1);
}, 60_000);

test.skipIf(!appleOpens)("a Mac copy shows its frames at even steps, none moved to mend the decoding order", async () => {
  const out = join(dir, "steps.mov");
  await new FfmpegExecutor({ platform: "darwin" }).render(clip, info, recipe, out);
  const r = spawnSync(
    FFPROBE,
    ["-v", "error", "-select_streams", "v", "-show_entries", "packet=pts", "-of", "csv=p=0", out],
    { encoding: "utf8" }
  );
  const pts = r.stdout.trim().split(/\s+/).map((line) => parseInt(line, 10)).sort((x, y) => x - y);
  expect(pts.length).toBeGreaterThan(30);
  expect(new Set(pts.slice(1).map((t, i) => t - pts[i])).size).toBe(1);
}, 60_000);

test("off a Mac Apple's encoder is never tried", async () => {
  const asked: VideoEncoder[] = [];
  const build: typeof buildArgs = (r, i, z, encoder = "x264") => { asked.push(encoder); return buildArgs(r, i, z, encoder); };
  await new FfmpegExecutor({ platform: "win32", build }).render(clip, info, recipe, join(dir, "win.mov"));
  expect(asked).toEqual(["x264"]);
}, 60_000);

test("an Apple attempt that fails gives a finished x264 copy", async () => {
  const { exec, asked } = macWith((args) => withEncoder(args, "h264_no_such_encoder"));
  const out = join(dir, "failed.mov");
  await exec.render(clip, info, recipe, out);
  expect(asked).toEqual(["apple", "x264"]);
  expect((await real.probe(out)).width).toBe(1080);
}, 60_000);

test("both attempts failing reports the second one's error", async () => {
  const exec = new FfmpegExecutor({ platform: "darwin", build: (r, i, z, e) => [...buildArgs(r, i, z, e), "-no_such_flag"] });
  await expect(exec.render(clip, info, recipe, join(dir, "both.mov"))).rejects.toThrow(/no_such_flag/);
}, 60_000);

test("an oversized Apple copy is made again within the ceiling", async () => {
  const ceiling = maxCopyBytes(recipe, noisyInfo);
  const { exec, asked } = macWith(tooBig);
  const out = join(dir, "oversized.mov");
  await exec.render(noisy, noisyInfo, recipe, out);
  expect(asked).toEqual(["apple", "x264"]);
  expect(statSync(out).size).toBeLessThanOrEqual(ceiling);
  // The premise: the first try's list really does overshoot the ceiling.
  const overshoot = join(dir, "overshoot.mov");
  const direct = new FfmpegExecutor({ platform: "linux", build: (r, i, z) => unbounded(buildArgs(r, i, z, "x264")) });
  await direct.render(noisy, noisyInfo, recipe, overshoot);
  expect(statSync(overshoot).size).toBeGreaterThan(ceiling);
}, 120_000);

test("a stop during the first attempt starts nothing more", async () => {
  const { exec, asked } = macWith(tooBig);
  const out = join(dir, "stopped.mov");
  const done = exec.render(noisy, noisyInfo, recipe, out);
  await Bun.sleep(400);
  exec.cancel();
  await expect(done).rejects.toThrow(/exited/);
  expect(asked[0]).toBe("apple");
  // A second render would have written its file again by now.
  await Bun.sleep(500);
  expect(existsSync(out)).toBe(false);
}, 60_000);

test("a stop between the two attempts starts nothing and leaves no file", async () => {
  // The first try ends oversized; the stop lands as the second one is prepared.
  let stop = () => {};
  const { exec, asked } = macWith(tooBig, (e) => { if (e === "x264") stop(); });
  stop = () => exec.cancel();
  const out = join(dir, "between.mov");
  await expect(exec.render(noisy, noisyInfo, recipe, out)).rejects.toThrow(/stopped/);
  expect(asked).toEqual(["apple", "x264"]);
  expect(existsSync(out)).toBe(false);
}, 60_000);
