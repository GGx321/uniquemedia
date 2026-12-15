import { test, expect } from "bun:test";
import { buildArgs } from "./filterGraph";
import type { MediaInfo, Recipe, ResolvedBanner } from "./types";

const footage = (channels?: number): MediaInfo => ({
  kind: "video", durationSec: 5, width: 320, height: 240, hasAudio: true, audioSampleRate: 44100,
  ...(channels !== undefined ? { audioChannels: channels } : {}),
});
const bannerWith = (channels?: number, hasAudio = true): ResolvedBanner => ({
  path: "/b.mov", atSec: 1, volume: 1, pauseVideo: false, key: { mode: "opaque" },
  info: { kind: "video", durationSec: 1, width: 100, height: 100, hasAudio, audioSampleRate: 44100, ...(channels !== undefined ? { audioChannels: channels } : {}) },
});
const recipe = (banner: ResolvedBanner): Recipe => ({
  seed: 1, intensity: 1, exportFormat: "original", keepTrendAudio: true, identity: "engine",
  firstFrame: { mode: "off" }, segments: [{ fraction: 1, speed: 1 }], video: [], audio: [], banner,
});
const graph = (info: MediaInfo, banner: ResolvedBanner): string => {
  const args = buildArgs(recipe(banner), info);
  return args[args.indexOf("-filter_complex") + 1];
};

const PAN = "pan=stereo|c0=c0|c1=c0";

test("a mono footage sound is spread over both sides before it is mixed", () => {
  expect(graph(footage(1), bannerWith(2))).toContain(`${PAN},aformat=channel_layouts=stereo`);
});

test("a mono banner sound is spread over both sides before it is mixed", () => {
  const g = graph(footage(2), bannerWith(1));
  expect(g).toContain(`aresample=44100,${PAN},aformat=channel_layouts=stereo`);
});

test("stereo sounds and sounds of unknown width are mixed with the graph they always had", () => {
  expect(graph(footage(2), bannerWith(2))).not.toContain("pan=");
  expect(graph(footage(), bannerWith())).not.toContain("pan=");
});

test("a mono banner sound over footage without sound is not touched, nothing is mixed", () => {
  expect(graph({ ...footage(), hasAudio: false }, bannerWith(1))).not.toContain("pan=");
});
