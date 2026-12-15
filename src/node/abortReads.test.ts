import { afterAll, beforeAll, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { closeSync, mkdtempSync, openSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { FfmpegExecutor } from "./ffmpegExecutor";
import { PhotoExecutor } from "./photoExecutor";
import { detectMediaKind } from "./detectKind";
import { createBackends } from "./mediaRoute";
import { uniquifyBatch } from "./uniqueBatch";
import type { StartOptions } from "../core/types";

/**
 * A named pipe with no writer stands in for a file on a stuck network disk:
 * opening it blocks, so every read of it hangs until something gives up.
 */
let dir = "";
let stuck = "";
beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), "unique-stuck-"));
  stuck = join(dir, "stuck.mp4");
  const made = spawnSync("mkfifo", [stuck]);
  if (made.status !== 0) throw new Error("mkfifo failed");
});
afterAll(() => {
  // Lets a read that is still blocked on the pipe end, so nothing outlives the test.
  try { closeSync(openSync(stuck, "r+")); } catch { /* nothing was waiting */ }
  rmSync(dir, { recursive: true, force: true });
});

const opts: StartOptions = {
  strength: 1, exportFormat: "original", allowMirror: false, targetDistance: 30, identity: "engine", edgeMode: "crop", uniquify: false,
};

/** Runs `read` against the stuck file, aborts it after 100 ms, and returns how long it took to give up. */
async function msToGiveUp(read: (signal: AbortSignal) => Promise<unknown>): Promise<number> {
  const controller = new AbortController();
  const started = Date.now();
  const reading = read(controller.signal).then(() => "returned", () => "rejected");
  setTimeout(() => controller.abort(), 100);
  const outcome = await Promise.race([reading, Bun.sleep(2500).then(() => "still hanging")]);
  expect(outcome).toBe("rejected");
  return Date.now() - started;
}

test("an aborted ffprobe read of a stuck file gives up", async () => {
  expect(await msToGiveUp((signal) => new FfmpegExecutor().probe(stuck, signal))).toBeLessThan(1500);
}, 6000);

test("an aborted still probe of a stuck file gives up", async () => {
  expect(await msToGiveUp((signal) => new PhotoExecutor().probe(stuck, signal))).toBeLessThan(1500);
}, 6000);

test("an aborted check-frame read of a stuck file gives up", async () => {
  expect(await msToGiveUp((signal) => new FfmpegExecutor().extractGrayFrames(stuck, 4, undefined, signal))).toBeLessThan(1500);
}, 6000);

test("an aborted kind check of a stuck file gives up", async () => {
  expect(await msToGiveUp((signal) => detectMediaKind(stuck, signal))).toBeLessThan(1500);
}, 6000);

test("a batch whose only file is stuck settles soon after Stop", async () => {
  const outDir = join(dir, "out");
  const controller = new AbortController();
  const running = uniquifyBatch([stuck], opts, 1, createBackends(), {
    outDir, seedBase: 1, nowMs: 1_780_000_000_000, signal: controller.signal,
  });
  setTimeout(() => controller.abort(), 100);
  const outcome = await Promise.race([running.then(() => "settled", () => "settled"), Bun.sleep(2500).then(() => "still hanging")]);
  expect(outcome).toBe("settled");
}, 6000);
