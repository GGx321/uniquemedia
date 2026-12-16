import { afterAll, beforeAll, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { runBatchForHost, type BatchHost } from "./handlers";
import { CH } from "./ipc";
import { FFMPEG, FFPROBE } from "../src/node/ffmpegRun";
import { FfmpegExecutor } from "../src/node/ffmpegExecutor";
import { PhotoExecutor } from "../src/node/photoExecutor";
import { makeTestClip, makeTestPhoto } from "../src/node/testClip";
import type { StartOptions } from "../src/core/types";

/** The real backends, the real files, the real ffmpeg: what the unit tests stand in for. */
class SpyVideo extends FfmpegExecutor {
  renderedInputs: string[] = [];
  async render(input: string, ...rest: Parameters<FfmpegExecutor["render"]> extends [string, ...infer R] ? R : never): Promise<void> {
    this.renderedInputs.push(input);
    return super.render(input, ...rest);
  }
}

const opts: StartOptions = {
  strength: 1, exportFormat: "original", allowMirror: false, targetDistance: 30, identity: "engine", edgeMode: "crop", uniquify: false,
};

let dir = "";
let sent: Array<{ channel: string; payload: Record<string, unknown> }> = [];
const durationOf = (path: string): number =>
  Number(spawnSync(FFPROBE, ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", path], { encoding: "utf8" }).stdout.trim());

function host(video: SpyVideo, photo: PhotoExecutor, signal: AbortSignal, onSend?: (channel: string, payload: Record<string, unknown>) => void): BatchHost {
  sent = [];
  return {
    backends: { video, photo },
    send: (channel, payload) => {
      const body = typeof payload === "object" && payload !== null ? Object.fromEntries(Object.entries(payload)) : {};
      sent.push({ channel, payload: body });
      onSend?.(channel, body);
    },
    signal,
    nowMs: () => 1_780_000_000_000,
    concurrency: 1,
  };
}

beforeAll(() => { dir = mkdtempSync(join(tmpdir(), "unique-e2e-")); });
afterAll(() => rmSync(dir, { recursive: true, force: true }));

test("a real batch renders what fits, skips the video the banner does not fit, and keeps every file whole", async () => {
  const ok = join(dir, "ok.mp4");
  const short = join(dir, "short.mp4");
  const photo = join(dir, "photo.jpg");
  const banner = join(dir, "banner.mp4");
  makeTestClip(ok, 3);
  makeTestClip(short, 1);
  makeTestPhoto(photo);
  const made = spawnSync(FFMPEG, [
    "-v", "error", "-y", "-f", "lavfi", "-i", "color=c=0x00ff00:s=160x120:d=1:r=10,drawbox=x=40:y=30:w=80:h=60:color=0xffe680:t=fill,format=yuv420p",
    "-c:v", "libx264", "-an", banner,
  ]);
  if (made.status !== 0) throw new Error(made.stderr.toString());
  const outDir = join(dir, "out");
  const video = new SpyVideo();

  // The banner pauses the copy at 1.5 s: it fits the 3 s clip and starts after the 1 s clip has ended.
  await runBatchForHost(
    { inputs: [ok, short, photo], opts: { ...opts, banner: { path: banner, atSec: 1.5, volume: 1, pauseVideo: true } }, copies: 2, outDir },
    host(video, new PhotoExecutor(), new AbortController().signal)
  );

  const written = readdirSync(outDir);
  expect(written.filter((n) => /^[A-Za-z]{16}\.jpg$/.test(n))).toHaveLength(2);
  const clips = written.filter((n) => /^[A-Za-z]{16}\.mp4$/.test(n));
  expect(clips).toHaveLength(2);
  expect(written).toHaveLength(4);
  expect(video.renderedInputs).toEqual([ok, ok]);
  // 3 s of footage with the 1 s banner held in the middle.
  for (const name of clips) expect(durationOf(join(outDir, name))).toBeCloseTo(4, 0);
  const errors = sent.filter((e) => e.channel === CH.evtCopyError);
  expect(errors.map((e) => e.payload.index)).toEqual([2, 3]);
  expect(String(errors[0].payload.message)).toContain("The banner must start before the video ends");
  expect(sent.filter((e) => e.channel === CH.evtCopyDone).map((e) => e.payload.index).sort()).toEqual([0, 1, 4, 5]);
  expect(sent.some((e) => e.channel === CH.evtError)).toBe(false);
  expect(sent[sent.length - 1]).toEqual({ channel: CH.evtBatchDone, payload: { passed: 4, total: 6 } });
});

test("Stop in the middle of a real batch leaves only finished, readable copies", async () => {
  const inputs = [0, 1, 2].map((i) => join(dir, `stop-${i}.mp4`));
  for (const input of inputs) makeTestClip(input, 4);
  const outDir = join(dir, "stop-out");
  const video = new SpyVideo();
  const photo = new PhotoExecutor();
  const controller = new AbortController();
  // What the Stop button does: abort, then kill whatever both backends are writing.
  const stop = () => { controller.abort(); video.cancel(); photo.cancel(); };

  await runBatchForHost(
    { inputs, opts, copies: 1, outDir },
    host(video, photo, controller.signal, (channel, payload) => {
      if (channel === CH.evtProgress && Number(payload.index) >= 1) stop();
    })
  );

  const delivered = sent.filter((e) => e.channel === CH.evtCopyDone).map((e) => basename(String(e.payload.path)));
  expect(delivered.length).toBeGreaterThanOrEqual(1);
  expect(delivered.length).toBeLessThan(3);
  expect(readdirSync(outDir).sort()).toEqual(delivered.sort());
  for (const name of delivered) expect(durationOf(join(outDir, name))).toBeGreaterThan(3.5);
});
