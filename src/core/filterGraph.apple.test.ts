import { test, expect } from "bun:test";
import { buildArgs, maxCopyBytes } from "./filterGraph";
import type { MediaInfo, Recipe } from "./types";

/**
 * The `iphone` identity can be encoded by Apple's VideoToolbox and AudioToolbox,
 * because the file it copies was. Nothing else changes with that choice.
 */

const info: MediaInfo = {
  kind: "video", durationSec: 10, width: 1080, height: 1920, hasAudio: true, audioSampleRate: 44100, audioChannels: 2,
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

test("apple: the full rate down to 720p, less for a smaller picture", () => {
  const target = (width: number, height: number) =>
    valueAfter(buildArgs({ ...recipe, exportFormat: "original" }, { ...info, width, height }, true, "apple"), "-b:v");
  expect(target(720, 1280)).toBe("4000k");
  // 480x854 is 30 x 54 = 1620 MBs: 4000 * (1620 / 3600) ^ 0.75.
  expect(target(480, 854)).toBe("2197k");
});

test("apple: sound with more than two channels, or an unknown number, stays with the native encoder", () => {
  const codec = (audioChannels: number | undefined) => valueAfter(buildArgs(recipe, { ...info, audioChannels }, true, "apple"), "-c:a");
  expect([1, 2, 4, 8, undefined].map(codec)).toEqual(["aac_at", "aac_at", "aac", "aac", "aac"]);
});

test("apple: on a long clip the 50 MB cap wins over the picture's target", () => {
  const long = buildArgs(recipe, { ...info, durationSec: 600 }, true, "apple");
  const kbps = Number(valueAfter(long, "-b:v")?.replace("k", ""));
  expect(kbps).toBeLessThan(700);
  expect(kbps).toBe(Number(valueAfter(buildArgs(recipe, { ...info, durationSec: 600 }), "-maxrate")?.replace("k", "")));
});

test("maxCopyBytes: the rate with a tenth to spare and one buffer, never above 50 MB", () => {
  // (4000 + 128) kbit/s * 10 s * 1.1 + 8000 kbit = 53408 kbit.
  expect(maxCopyBytes(recipe, info)).toBe(6_676_000);
  // At 95 s the tenth to spare would reach past 50 MB.
  expect(maxCopyBytes(recipe, { ...info, durationSec: 95 })).toBe(50 * 1024 * 1024);
});
