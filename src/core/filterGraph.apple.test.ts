import { test, expect } from "bun:test";
import { buildArgs, maxCopyBytes } from "./filterGraph";
import type { MediaInfo, Recipe } from "./types";

/**
 * The `iphone` identity can be encoded by Apple's VideoToolbox and AudioToolbox,
 * because the file it copies was. Nothing else changes with that choice.
 */

const info: MediaInfo = {
  kind: "video", durationSec: 10, width: 1080, height: 1920, hasAudio: true, audioSampleRate: 44100,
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

/** The part of the list from the sound codec to the metadata flags: where the
 *  encoder's settings are. */
const encoderPart = (args: string[]): string =>
  args.slice(args.indexOf("-c:a"), args.indexOf("-map_metadata")).join(" ");

test("apple: the 1080x1920 iphone copy's encoder settings", () => {
  const args = buildArgs(recipe, info, true, "apple");
  expect(encoderPart(args)).toBe(
    "-c:a aac_at -b:a 128k -c:v h264_videotoolbox -profile:v high -level:v 4.1 " +
      "-bf 2 -g 30 -b:v 4000k -a53cc 0 " +
      "-colorspace bt709 -color_primaries bt709 -color_trc bt709 -color_range tv " +
      "-pix_fmt yuv420p -r 30 -fps_mode cfr"
  );
  // Apple's SEI stays (no filter_units); decoding starts one frame, 600 / 30 ticks, earlier.
  expect(valueAfter(args, "-bsf:v")).toBe("setts=pts=PTS:dts=DTS-20");
  expect(valueAfter(args, "-metadata:s:v")).toBe("handler_name=Core Media Video");
  expect(args.slice(-2)).toEqual(["-f", "mov"]);
});

test.each(["engine", "clean"] as const)("apple choice changes nothing for %s", (identity) => {
  const plain = buildArgs({ ...recipe, identity }, info);
  expect(buildArgs({ ...recipe, identity }, info, true, "apple")).toEqual(plain);
});

test("apple: the default choice is today's x264 list", () => {
  expect(buildArgs(recipe, info, true, "x264")).toEqual(buildArgs(recipe, info));
  expect(buildArgs(recipe, info)).toContain("libx264");
});

test("apple: a small picture gets a smaller target than the ceiling", () => {
  // 480x854 is 30 x 54 = 1620 MBs: 4000 * (1620 / 8160) ^ 0.75 = 1190.
  const small = buildArgs({ ...recipe, exportFormat: "original" }, { ...info, width: 480, height: 854 }, true, "apple");
  expect(valueAfter(small, "-b:v")).toBe("1189k");
});

test("apple: on a long clip the 50 MB cap wins over the picture's target", () => {
  const long = buildArgs(recipe, { ...info, durationSec: 600 }, true, "apple");
  const kbps = Number(valueAfter(long, "-b:v")?.replace("k", ""));
  expect(kbps).toBeLessThan(700);
  expect(kbps).toBe(Number(valueAfter(buildArgs(recipe, { ...info, durationSec: 600 }), "-maxrate")?.replace("k", "")));
});

test("maxCopyBytes: ceiling and audio over the length, plus one buffer", () => {
  // (4000 + 128) kbit/s * 10 s + 8000 kbit buffer = 49280 kbit = 6_160_000 bytes.
  expect(maxCopyBytes(recipe, info)).toBe(6_160_000);
});
