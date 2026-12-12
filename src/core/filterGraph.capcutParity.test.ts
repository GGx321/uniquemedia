import { test, expect } from "bun:test";
import { buildArgs } from "./filterGraph";
import type { ExportFormat, MediaInfo, Recipe } from "./types";

/**
 * The `iphone` identity copies the container-level habits of a real
 * CapCut-for-Mac export: no faststart (moov last), a keyframe every 30 frames
 * whatever the recipe's GOP says, level 4.1 for 1080p-class frames, and a movie
 * timescale equal to the audio sample rate. `engine` and `clean` keep their
 * output as it was.
 */

const info: MediaInfo = {
  kind: "video", durationSec: 5, width: 1280, height: 720, hasAudio: true, audioSampleRate: 44100,
};

const recipe: Recipe = {
  seed: 1,
  intensity: 1,
  exportFormat: "reels",
  keepTrendAudio: false,
  identity: "iphone",
  firstFrame: { mode: "off" },
  segments: [{ fraction: 1, speed: 1 }],
  video: [{ id: "encode", params: { crf: 21, fps: 30, gop: 90, keyintMin: 45, preset: "medium", audioKbps: 128 } }],
  audio: [],
};

const valueAfter = (args: string[], flag: string): string | undefined => {
  const i = args.indexOf(flag);
  return i === -1 ? undefined : args[i + 1];
};

test("iphone: writes no faststart so the moov box stays last", () => {
  const args = buildArgs(recipe, info);
  expect(args).not.toContain("-movflags");
  expect(args.join(" ")).not.toContain("faststart");
});

test.each(["engine", "clean"] as const)("%s: keeps faststart and gets none of the CapCut flags", (identity) => {
  const args = buildArgs({ ...recipe, identity }, info);
  expect(valueAfter(args, "-movflags")).toBe("+faststart");
  for (const flag of ["-sc_threshold", "-level:v", "-movie_timescale"]) expect(args).not.toContain(flag);
  expect(valueAfter(args, "-g")).toBe("90");
  expect(valueAfter(args, "-keyint_min")).toBe("45");
});

test("iphone: forces a keyframe every 30 frames whatever GOP the recipe carries", () => {
  const args = buildArgs(recipe, info);
  expect(valueAfter(args, "-g")).toBe("30");
  expect(valueAfter(args, "-sc_threshold")).toBe("0");
  expect(Number(valueAfter(args, "-keyint_min"))).toBeLessThanOrEqual(16);
  expect(args.filter((a) => a === "-g").length).toBe(1);
  expect(args.filter((a) => a === "-keyint_min").length).toBe(1);
});

// ── level: 3600 MBs is 720p, 8192 is 1920x1080 ──────────────────────────────

const level = (format: ExportFormat, source = info): string | undefined =>
  valueAfter(buildArgs({ ...recipe, exportFormat: format }, source), "-level:v");

test("iphone: a 1080x1920 reels frame is written at level 4.1", () => {
  expect(level("reels")).toBe("4.1");
});

test("iphone: a 1080x1080 square frame (6885 MBs) is written at level 4.1", () => {
  expect(level("square")).toBe("4.1");
});

test("iphone: an original-size 720x1280 frame (exactly 3600 MBs) leaves the level to x264", () => {
  expect(level("original", { ...info, width: 720, height: 1280 })).toBeUndefined();
});

test("iphone: an original-size frame one macroblock row above 720p gets level 4.1", () => {
  // 736 = 46 * 16: 46 * 80 = 3680 MBs > 3600
  expect(level("original", { ...info, width: 1280, height: 736 })).toBe("4.1");
});

test("iphone: an original-size frame above 8192 MBs (2560x1440) leaves the level to x264", () => {
  expect(level("original", { ...info, width: 2560, height: 1440 })).toBeUndefined();
});

test("iphone: an odd original size is counted after the even crop the graph applies", () => {
  // 1921x1080 crops to 1920x1080 = 120 * 68 = 8160 MBs; counted at 1921 it
  // would be 121 * 68 = 8228 and fall off the level.
  expect(level("original", { ...info, width: 1921, height: 1080 })).toBe("4.1");
});

test("iphone: frame mode over an original source is sized by the reels box, not the source", () => {
  const framed: Recipe = {
    ...recipe,
    exportFormat: "original",
    frame: { background: "bg.jpg", x: 60, y: 480, w: 960, h: 540, fit: true },
  };
  expect(valueAfter(buildArgs(framed, { ...info, width: 640, height: 360 }), "-level:v")).toBe("4.1");
});

// ── movie timescale ─────────────────────────────────────────────────────────

test("iphone: the movie timescale is the audio sample rate", () => {
  expect(valueAfter(buildArgs(recipe, info), "-movie_timescale")).toBe("44100");
});

test("iphone without audio: the movie timescale is 600", () => {
  expect(valueAfter(buildArgs(recipe, { ...info, hasAudio: false }), "-movie_timescale")).toBe("600");
});

test("iphone with audio of an unknown rate: no movie timescale is written", () => {
  const { audioSampleRate: _rate, ...unknown } = info;
  expect(buildArgs(recipe, unknown)).not.toContain("-movie_timescale");
});

test("iphone: -f mov stays the last flag", () => {
  const args = buildArgs(recipe, info);
  expect(args.slice(-2)).toEqual(["-f", "mov"]);
});
