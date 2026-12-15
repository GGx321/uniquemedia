import { test, expect, describe } from "bun:test";
import { buildArgs } from "./filterGraph";
import { sourceToBt709 } from "./colour";
import type { MediaInfo, Recipe } from "./types";

const info: MediaInfo = { kind: "video", durationSec: 5, width: 1280, height: 720, hasAudio: true };

const recipe: Recipe = {
  seed: 1,
  intensity: 1,
  exportFormat: "reels",
  keepTrendAudio: false,
  identity: "engine",
  firstFrame: { mode: "off" },
  segments: [
    { fraction: 0.5, speed: 1.03 },
    { fraction: 0.5, speed: 0.97 },
  ],
  video: [
    { id: "eq", params: { contrast: 1.02, saturation: 0.99 } },
    { id: "noise", params: { strength: 0 } }, // no-op, must be skipped
    { id: "encode", params: { crf: 21, fps: 30, gop: 60, keyintMin: 30, preset: "medium", audioKbps: 128 } },
  ],
  audio: [{ id: "aeq", params: { gain: 1.5 } }],
};

const complexOf = (args: string[]) => args[args.indexOf("-filter_complex") + 1];

test("uses filter_complex (not -vf): spatial chain before split, N trims, concat", () => {
  const args = buildArgs(recipe, info);
  expect(args).not.toContain("-vf");
  const fc = complexOf(args);
  expect(fc.indexOf("[0:v]lutyuv=y=")).toBeGreaterThanOrEqual(0);
  expect(fc.indexOf("hue=s=0.99")).toBeLessThan(fc.indexOf("split=2"));
  expect(fc).not.toContain("noise"); // no-op skipped
  expect(fc).toContain("scale=1080:1920:force_original_aspect_ratio=increase");
  expect(fc).toContain("crop=1080:1920");
  expect(fc).toContain("setsar=1");
  expect(fc).toContain("split=2");
  expect((fc.match(/\]trim=start=/g) || []).length).toBe(2); // video trims only (not atrim)
  expect(fc).toContain("setpts=(PTS-STARTPTS)/1.03");
  expect(fc).toContain("setpts=(PTS-STARTPTS)/0.97");
  expect(fc).toContain("concat=n=2:v=1:a=0[outv]");
});

test("maps [outv] and [outa]; audio segmented with per-segment atempo + eq", () => {
  const args = buildArgs(recipe, info);
  expect(args[args.indexOf("-map") + 1]).toBe("[outv]");
  expect(args).toContain("[outa]");
  const fc = complexOf(args);
  expect(fc).toContain("asplit=2");
  expect(fc).toContain("atempo=1.03");
  expect(fc).toContain("atempo=0.97");
  expect(fc).toContain("equalizer=f=3000");
  expect(fc).toContain("concat=n=2:v=0:a=1[outa]");
});

test("segment boundaries scale with duration", () => {
  const fc = complexOf(buildArgs(recipe, { ...info, durationSec: 10 }));
  // first segment is 50% of 10s -> 0.000..5.000
  expect(fc).toContain("trim=start=0.000:end=5.000");
});

test("no audio source omits the audio branch and adds -an", () => {
  const args = buildArgs(recipe, { ...info, hasAudio: false });
  expect(args).toContain("-an");
  expect(args).not.toContain("[outa]");
  expect(complexOf(args)).not.toContain("asplit");
  expect(args.filter((a) => a === "-map").length).toBe(1);
});

const originalRecipe: Recipe = { ...recipe, exportFormat: "original" };

test("original format: skips fixed scale/crop, keeps setsar + effect filters", () => {
  const fc = complexOf(buildArgs(originalRecipe, info));
  expect(fc).not.toContain("scale=1080");
  expect(fc).not.toContain("crop=1080");
  expect(fc).toContain("setsar=1");
  expect(fc).toContain("hue=s=0.99");
  expect(fc).toContain("crop=trunc(iw/2)*2:trunc(ih/2)*2");
});

test("strips metadata and sets crf", () => {
  const args = buildArgs(recipe, info);
  expect(args).toContain("-map_metadata");
  expect(args).toContain("-1");
  expect(args[args.indexOf("-crf") + 1]).toBe("21");
});

test("emits CFR normalization: -r, -fps_mode cfr, -g, -keyint_min", () => {
  const args = buildArgs(recipe, info);
  expect(args[args.indexOf("-r") + 1]).toBe("30");
  expect(args[args.indexOf("-fps_mode") + 1]).toBe("cfr");
  expect(args[args.indexOf("-g") + 1]).toBe("60");
  expect(args[args.indexOf("-keyint_min") + 1]).toBe("30");
});

test("uses the recipe preset and never ultrafast", () => {
  const args = buildArgs(recipe, info);
  expect(args[args.indexOf("-preset") + 1]).toBe("medium");
  expect(args).not.toContain("ultrafast");
});

test("falls back to preset medium when the encode op carries none", () => {
  const bare = {
    ...recipe,
    video: recipe.video.map((o) => (o.id === "encode" ? { ...o, params: { crf: 21 } } : o)),
  };
  const args = buildArgs(bare, info);
  expect(args[args.indexOf("-preset") + 1]).toBe("medium");
});

test("uses the per-copy audio bitrate for -b:a", () => {
  const hi = {
    ...recipe,
    video: recipe.video.map((o) =>
      o.id === "encode" ? { ...o, params: { ...o.params, audioKbps: 160 } } : o
    ),
  };
  expect(buildArgs(hi, info)[buildArgs(hi, info).indexOf("-b:a") + 1]).toBe("160k");
});

const spoofRecipe: Recipe = { ...recipe, identity: "iphone" };

test("spoof: -f mov is the last flag, plus profile/bt709/handlers", () => {
  const args = buildArgs(spoofRecipe, info);
  const lastFIdx = args.lastIndexOf("-f");
  expect(args[lastFIdx + 1]).toBe("mov");
  expect(args.length).toBe(lastFIdx + 2); // nothing after "mov"
  expect(args[args.indexOf("-profile:v") + 1]).toBe("high");
  expect(args).toContain("bt709");
  expect(args[args.indexOf("-metadata:s:v") + 1]).toContain("Core Media Video");
  expect(args[args.indexOf("-metadata:s:a") + 1]).toContain("Core Media Audio");
});

test("spoof: the video media timescale is 600, as the reference's", () => {
  const args = buildArgs(spoofRecipe, info);
  expect(args[args.indexOf("-video_track_timescale") + 1]).toBe("600");
});

test("no-spoof: the video media timescale is left to the muxer", () => {
  expect(buildArgs(recipe, info)).not.toContain("-video_track_timescale");
  expect(buildArgs({ ...recipe, identity: "clean" }, info)).not.toContain("-video_track_timescale");
});

test("no-spoof: no -f mov, no -profile:v, no handlers", () => {
  const args = buildArgs(recipe, info);
  expect(args.includes("-f")).toBe(false);
  expect(args.includes("-profile:v")).toBe(false);
  expect(args.includes("-metadata:s:v")).toBe(false);
});

test("spoof without audio: no audio handler, -f mov still present", () => {
  const args = buildArgs(spoofRecipe, { ...info, hasAudio: false });
  expect(args[args.lastIndexOf("-f") + 1]).toBe("mov");
  expect(args).not.toContain("-metadata:s:a");
});

test("caps the bitrate so a long video stays under the 50MB ceiling", () => {
  const args = buildArgs(recipe, { ...info, durationSec: 120 });
  const i = args.indexOf("-maxrate");
  expect(i).toBeGreaterThan(-1);
  expect(args).toContain("-bufsize");
  const kbps = parseInt(args[i + 1], 10);
  expect((kbps * 120) / 8 / 1024).toBeLessThanOrEqual(50);
});

test("a 20 s clip gets the 4000k upload ceiling with a 2 s VBV window", () => {
  const args = buildArgs(recipe, { ...info, durationSec: 20 });
  expect(args[args.indexOf("-maxrate") + 1]).toBe("4000k");
  expect(args[args.indexOf("-bufsize") + 1]).toBe("8000k");
});

for (const sec of [120, 180]) {
  test(`a ${sec} s clip is held under the 50 MB file cap, below the 4000k ceiling`, () => {
    const args = buildArgs(recipe, { ...info, durationSec: sec });
    const kbps = parseInt(args[args.indexOf("-maxrate") + 1], 10);
    expect(kbps).toBeLessThan(4000);
    // Video at the cap plus the audio track must fit 50 MB.
    const totalKbps = kbps + 128;
    expect((totalKbps * sec) / 8 / 1024).toBeLessThanOrEqual(50);
    expect(args[args.indexOf("-bufsize") + 1]).toBe(`${kbps * 2}k`);
  });
}

test("a 10-minute clip gets the lower 50 MB-derived cap instead of 4000k", () => {
  const args = buildArgs(recipe, { ...info, durationSec: 600 });
  const kbps = parseInt(args[args.indexOf("-maxrate") + 1], 10);
  expect(kbps).toBeLessThan(4000);
  expect((kbps * 600) / 8 / 1024).toBeLessThanOrEqual(50);
  expect(args[args.indexOf("-bufsize") + 1]).toBe(`${kbps * 2}k`);
});

test("falls back to 192k AAC when the recipe carries no audio bitrate", () => {
  const bare = {
    ...recipe,
    video: recipe.video.map((o) => (o.id === "encode" ? { ...o, params: { crf: 21 } } : o)),
  };
  expect(buildArgs(bare, info)[buildArgs(bare, info).indexOf("-b:a") + 1]).toBe("192k");
});

test("a 10-minute clip with 224k audio still fits 50 MB, audio included", () => {
  const loud = {
    ...recipe,
    video: recipe.video.map((o) =>
      o.id === "encode" ? { ...o, params: { ...o.params, audioKbps: 224 } } : o
    ),
  };
  const args = buildArgs(loud, { ...info, durationSec: 600 });
  const kbps = parseInt(args[args.indexOf("-maxrate") + 1], 10);
  expect(kbps).toBeGreaterThan(0);
  expect(((kbps + 224) * 600) / 8 / 1024).toBeLessThanOrEqual(50);
});

// ── the source's colour ─────────────────────────────────────────────────────

const SD601: MediaInfo = {
  ...info,
  width: 640,
  height: 480,
  color: { pixFmt: "yuv420p", space: "", transfer: "", primaries: "", range: "" },
};

test("a source that is not BT.709 is converted on [0:v], before the recipe touches it", () => {
  // The conversion goes first and is the whole difference: the rest of the
  // graph is the one an already-BT.709 source gets.
  const fc = complexOf(buildArgs(recipe, SD601));
  const recipeOnly = complexOf(buildArgs(recipe, info)).slice("[0:v]".length);
  expect(fc).toBe(`[0:v]${sourceToBt709(SD601, true)},${recipeOnly}`);
});

test("a BT.709 limited-range 8-bit source keeps the graph it had", () => {
  const tagged: MediaInfo = {
    ...info,
    color: { pixFmt: "yuv420p", space: "bt709", transfer: "bt709", primaries: "bt709", range: "tv" },
  };
  expect(buildArgs(recipe, tagged)).toEqual(buildArgs(recipe, info));
});

test("without zscale the conversion is the colorspace filter's", () => {
  const fc = complexOf(buildArgs(recipe, SD601, false));
  expect(fc.startsWith(`[0:v]${sourceToBt709(SD601, false)},`)).toBe(true);
  expect(fc).toContain(",colorspace=all=bt709:range=tv:format=yuv420p,");
  expect(fc).not.toContain("zscale");
});

test("a tilt op reaches the spatial chain before the split, between the lens and the grain", () => {
  const tilted: Recipe = {
    ...recipe,
    video: [
      { id: "lenscorrection", params: { k1: 0.002 } },
      { id: "tilt", params: { h: 0.1, v: 0 } },
      { id: "noise", params: { strength: 5 } },
      ...recipe.video.filter((o) => o.id === "encode"),
    ],
  };
  const fc = complexOf(buildArgs(tilted, info));
  expect(fc.indexOf("lenscorrection")).toBeLessThan(fc.indexOf("perspective=0:0:W:H*0.05"));
  expect(fc.indexOf("perspective=0:0:W:H*0.05")).toBeLessThan(fc.indexOf("noise=c0s=5"));
  expect(fc.indexOf("perspective=0:0:W:H*0.05")).toBeLessThan(fc.indexOf("split=2"));
});

test("a tilt op with no lean leaves the graph exactly as it is without the op", () => {
  const withZero: Recipe = {
    ...recipe,
    video: [{ id: "tilt", params: { h: 0, v: 0 } }, ...recipe.video],
  };
  expect(buildArgs(withZero, info)).toEqual(buildArgs(recipe, info));
});

describe("sound that starts after the picture", () => {
  const rec: Recipe = {
    seed: 1, intensity: 1, exportFormat: "original", keepTrendAudio: false, identity: "engine",
    firstFrame: { mode: "off" }, segments: [{ fraction: 1, speed: 1 }], video: [], audio: [],
  };
  const graphOf = (info: MediaInfo): string => {
    const args = buildArgs(rec, info);
    return args[args.indexOf("-filter_complex") + 1];
  };
  const base: MediaInfo = { kind: "video", durationSec: 5, width: 320, height: 240, hasAudio: true };

  test("pads the sound's head with the lateness, before it is cut into segments", () => {
    expect(graphOf({ ...base, audioLagSec: 0.476 })).toContain("[0:a]adelay=476:all=1,asetpts=PTS-STARTPTS,asplit=1[a0]");
  });

  test("a sound with no lateness stated keeps the graph it always had", () => {
    expect(graphOf(base)).toContain("[0:a]asplit=1[a0]");
    expect(graphOf(base)).not.toContain("adelay");
  });
});
