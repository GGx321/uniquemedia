import { test, expect } from "bun:test";
import { planTimeline } from "../../core/timeline";
import { trackBlocks } from "./PreviewTimeline";

const pause = (atSec: number, durationSec: number) => ({ atSec, durationSec, pauseVideo: true });

test("without a delay the video lane is one visible block and there is no background lane", () => {
  const b = trackBlocks(planTimeline({ revealSec: 0, mainSec: 10, banner: null }));
  expect(b.bg).toEqual([]);
  expect(b.video).toEqual([{ from: 0, to: 10, kind: "video" }]);
});

test("with a delay the footage runs from 0, hidden until the background lane ends", () => {
  const b = trackBlocks(planTimeline({ revealSec: 2, mainSec: 10, banner: null }));
  expect(b.bg).toEqual([{ from: 0, to: 2, kind: "bg" }]);
  expect(b.video).toEqual([{ from: 0, to: 2, kind: "hidden" }, { from: 2, to: 10, kind: "video" }]);
});

test("a pause after the reveal splits the video lane only", () => {
  const b = trackBlocks(planTimeline({ revealSec: 2, mainSec: 10, banner: pause(6, 4) }));
  expect(b.bg).toEqual([{ from: 0, to: 2, kind: "bg" }]);
  expect(b.video).toEqual([
    { from: 0, to: 2, kind: "hidden" },
    { from: 2, to: 6, kind: "video" },
    { from: 6, to: 10, kind: "hold" },
    { from: 10, to: 14, kind: "video" },
  ]);
});

test("a pause inside the delay splits both lanes and moves the reveal by its length", () => {
  const b = trackBlocks(planTimeline({ revealSec: 2, mainSec: 10, banner: pause(1, 3) }));
  expect(b.bg).toEqual([
    { from: 0, to: 1, kind: "bg" },
    { from: 1, to: 4, kind: "hold" },
    { from: 4, to: 5, kind: "bg" },
  ]);
  expect(b.video).toEqual([
    { from: 0, to: 1, kind: "hidden" },
    { from: 1, to: 4, kind: "hold" },
    { from: 4, to: 5, kind: "hidden" },
    { from: 5, to: 13, kind: "video" },
  ]);
});

test("each caption is a block of its own stretch, and one on for the whole video fills the lane", () => {
  const b = trackBlocks(
    planTimeline({ revealSec: 0, mainSec: 10, banner: null, texts: [{ fromSec: 0, toSec: null }, { fromSec: 2, toSec: 5 }] })
  );
  expect(b.text).toEqual([
    { from: 0, to: 10, kind: "text" },
    { from: 2, to: 5, kind: "text" },
  ]);
  expect(trackBlocks(planTimeline({ revealSec: 0, mainSec: 10, banner: null })).text).toEqual([]);
});
