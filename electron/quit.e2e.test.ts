import { afterAll, beforeAll, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { createBackends } from "../src/node/mediaRoute";
import { FFPROBE } from "../src/node/ffmpegRun";
import { makeTestClip } from "../src/node/testClip";
import type { StartOptions } from "../src/core/types";
import { createBatchSlot } from "./batchSlot";
import { runBatchForHost } from "./handlers";
import { CH } from "./ipc";
import { createWindowSend, type SendTarget } from "./windowSend";

/** The real host functions and real renders: the app quits, or its last window
 *  closes, while a batch is running. */
const opts: StartOptions = {
  strength: 1, exportFormat: "original", allowMirror: false, targetDistance: 30, identity: "engine", edgeMode: "crop", uniquify: false,
};

let dir = "";
beforeAll(() => { dir = mkdtempSync(join(tmpdir(), "unique-quit-")); });
afterAll(() => rmSync(dir, { recursive: true, force: true }));

const durationOf = (path: string): number =>
  Number(spawnSync(FFPROBE, ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", path], { encoding: "utf8" }).stdout.trim());

/** Processes whose command line mentions this test's folder. */
const processesUsing = (folder: string): string[] =>
  spawnSync("ps", ["-axo", "command"], { encoding: "utf8" }).stdout.split("\n").filter((l) => l.includes(folder) && !l.includes("ps -axo"));

/** A window that throws what Electron throws once it is gone. */
function destroyableWindow() {
  const state = { destroyed: false, sentAfterDestroy: 0, sent: [] as Array<{ channel: string; payload: Record<string, unknown> }> };
  const target: SendTarget = {
    isDestroyed: () => state.destroyed,
    webContents: {
      isDestroyed: () => state.destroyed,
      send: (channel, payload) => {
        if (state.destroyed) { state.sentAfterDestroy++; throw new TypeError("Object has been destroyed"); }
        state.sent.push({ channel, payload: typeof payload === "object" && payload !== null ? Object.fromEntries(Object.entries(payload)) : {} });
      },
    },
  };
  return { state, target };
}

async function quitDuringBatch(name: string, closeWindowFirst: boolean) {
  const inputs = [0, 1, 2].map((i) => join(dir, `${name}-${i}.mp4`));
  for (const input of inputs) makeTestClip(input, 4);
  const outDir = join(dir, `${name}-out`);
  const backends = createBackends();
  const slot = createBatchSlot(() => { backends.video.cancel(); backends.photo.cancel(); });
  const { state, target } = destroyableWindow();
  const windowSend = createWindowSend(() => target);
  let closing: Promise<void> | null = null;
  const thrown: unknown[] = [];

  const run = slot.run((signal) =>
    runBatchForHost({ inputs, opts, copies: 1, outDir }, {
      backends,
      signal,
      nowMs: () => 1_780_000_000_000,
      concurrency: 1,
      send: (channel, payload) => {
        const body = typeof payload === "object" && payload !== null ? Object.fromEntries(Object.entries(payload)) : {};
        if (channel === CH.evtProgress && Number(body.index) >= 1 && closing === null) {
          if (closeWindowFirst) state.destroyed = true; // the window is gone before the quit asks for the batch
          closing = slot.close();
        }
        try { windowSend(channel, payload); } catch (err) { thrown.push(err); }
      },
    })
  );
  await run;
  await closing;
  const delivered = state.sent.filter((e) => e.channel === CH.evtCopyDone).map((e) => basename(String(e.payload.path)));
  return { outDir, state, thrown, delivered, slot };
}

test("quitting during a batch leaves no ffmpeg running and only finished, readable copies", async () => {
  const { outDir, delivered, thrown } = await quitDuringBatch("quit", true);
  expect(thrown).toEqual([]);
  expect(processesUsing(dir)).toEqual([]);
  expect(readdirSync(outDir).sort()).toEqual(delivered.sort());
  for (const name of readdirSync(outDir)) expect(durationOf(join(outDir, name))).toBeGreaterThan(3.5);
});

test("a batch that was running when the window was destroyed sends nothing to it", async () => {
  const { state } = await quitDuringBatch("gone", true);
  expect(state.sentAfterDestroy).toBe(0);
});

test("a batch asked for after the quit began is refused and renders nothing", async () => {
  const { slot, outDir } = await quitDuringBatch("late", false);
  const before = readdirSync(outDir).sort();
  let started = false;
  await slot.run(async () => { started = true; });
  expect(started).toBe(false);
  expect(readdirSync(outDir).sort()).toEqual(before);
});
