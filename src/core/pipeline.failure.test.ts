import { expect, test } from "bun:test";
import { uniquify } from "./pipeline";
import type { RenderExecutor } from "./executor";
import type { MediaInfo } from "./types";

const info: MediaInfo = { kind: "video", durationSec: 2, width: 320, height: 240, hasAudio: false };

test("a copy that fails lets the copies already rendering finish and be reported before the batch rejects", async () => {
  const delivered: number[] = [];
  const started: number[] = [];
  const executor: RenderExecutor<number> = {
    probe: async () => info,
    extractGrayFrames: async () => [],
    render: async (_i, _info, recipe) => {
      started.push(recipe);
      if (recipe === 1) throw new Error("ffmpeg exited 1");
      await new Promise((r) => setTimeout(r, 40));
    },
  };
  await expect(
    uniquify("in.mp4", { targetDistance: 0, identity: "engine" }, executor, 4, {
      seedBase: 0,
      concurrency: 2,
      skipVerification: true,
      sampleRecipe: (_o, seed) => seed / 1000,
      onCopyDone: (r) => delivered.push(r.index),
    })
  ).rejects.toThrow("ffmpeg exited 1");
  // Copy 0 was mid-render when copy 1 failed: it is delivered, not left to finish unseen.
  expect(delivered).toEqual([0]);
  // And no further copy is started once one has failed.
  expect(started).toEqual([0, 1]);
});
