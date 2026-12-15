import { test, expect } from "bun:test";
import { uniquify } from "./pipeline";
import type { RenderExecutor } from "./executor";
import type { MediaInfo, UniquifyOptions } from "./types";

interface FakeRecipe {
  seed: number;
}

const info: MediaInfo = { kind: "video", durationSec: 10, width: 320, height: 240, hasAudio: false };
const opts: UniquifyOptions = { targetDistance: 40, identity: "engine" };
const blank = new Uint8Array(64 * 64);

/** An executor that records what it was asked, and whose copies look exactly
 *  like the original, so a verification that ran would fail them. */
class Spy implements RenderExecutor<FakeRecipe> {
  renders: string[] = [];
  extracts: { path: string; count: number; times?: number[] }[] = [];
  async probe(): Promise<MediaInfo> {
    return info;
  }
  async render(_i: string, _info: MediaInfo, _r: FakeRecipe, output: string): Promise<void> {
    this.renders.push(output);
  }
  async extractGrayFrames(path: string, count: number, times?: number[]): Promise<Uint8Array[]> {
    this.extracts.push({ path, count, times });
    return Array.from({ length: count }, () => blank);
  }
}

const config = (extra: object = {}) => ({
  seedBase: 1,
  outputPath: (i: number) => `out_${i}.mp4`,
  sampleRecipe: (_o: UniquifyOptions, seed: number): FakeRecipe => ({ seed }),
  ...extra,
});

test("with verification skipped a copy is rendered once, whatever it looks like, and has no verify", async () => {
  const spy = new Spy();
  const results = await uniquify("in.mp4", opts, spy, 2, config({ skipVerification: true }));
  expect(spy.renders).toEqual(["out_0.mp4", "out_1.mp4"]);
  expect(results).toHaveLength(2);
  expect(results.every((r) => r.verify === undefined)).toBe(true);
});

test("with verification skipped the copies are never read back, and there is no inter-copy pass", async () => {
  const spy = new Spy();
  const posts: number[] = [];
  await uniquify("in.mp4", opts, spy, 3, config({ skipVerification: true, onPostPass: (d: number) => posts.push(d) }));
  expect(spy.extracts.filter((e) => e.path.startsWith("out_"))).toEqual([]);
  expect(posts).toEqual([]);
});

test("by default a copy that looks like the original is retried and carries a verify", async () => {
  const spy = new Spy();
  const results = await uniquify("in.mp4", opts, spy, 1, config());
  expect(spy.renders.length).toBeGreaterThan(1);
  expect(results[0].verify?.passed).toBe(false);
});

test("without a sampling hook the copy is read at the default moments", async () => {
  const spy = new Spy();
  await uniquify("in.mp4", opts, spy, 1, config({ maxAttempts: 1 }));
  expect(spy.extracts.every((e) => e.times === undefined)).toBe(true);
});

test("the sampling hook decides where the copy is read, for the check and for the post-pass signature", async () => {
  const spy = new Spy();
  const asked: number[] = [];
  const sampleTimes = (r: FakeRecipe, i: MediaInfo, count: number) => {
    asked.push(r.seed);
    expect(i).toBe(info);
    return { copySec: Array.from({ length: count }, (_, k) => 100 + k) };
  };
  await uniquify("in.mp4", opts, spy, 2, config({ maxAttempts: 1, sampleTimes }));
  const ofCopies = spy.extracts.filter((e) => e.path.startsWith("out_"));
  expect(ofCopies.length).toBeGreaterThan(0);
  expect(ofCopies.every((e) => e.times?.[0] === 100 && e.times.length === e.count)).toBe(true);
  expect(ofCopies.some((e) => e.count === 1)).toBe(true);
  // The original is always read at the default moments.
  expect(spy.extracts.find((e) => e.path === "in.mp4")?.times).toBeUndefined();
});

test("when the hook names source moments, the original is read at them for the check", async () => {
  const spy = new Spy();
  const sampleTimes = (_r: FakeRecipe, _i: MediaInfo, count: number) => ({
    copySec: Array.from({ length: count }, (_, k) => 100 + k),
    sourceSec: Array.from({ length: count }, (_, k) => 7 + k),
  });
  await uniquify("in.mp4", opts, spy, 1, config({ maxAttempts: 1, sampleTimes }));
  const ofSource = spy.extracts.filter((e) => e.path === "in.mp4");
  expect(ofSource.some((e) => e.times?.[0] === 7)).toBe(true);
});

test("source moments that repeat from one copy to the next are read from the original once", async () => {
  const spy = new Spy();
  const sampleTimes = (_r: FakeRecipe, _i: MediaInfo, count: number) => ({
    copySec: Array.from({ length: count }, (_, k) => 100 + k),
    sourceSec: Array.from({ length: count }, (_, k) => 7 + k),
  });
  await uniquify("in.mp4", opts, spy, 3, config({ maxAttempts: 1, sampleTimes }));
  expect(spy.extracts.filter((e) => e.path === "in.mp4" && e.times !== undefined)).toHaveLength(1);
});
