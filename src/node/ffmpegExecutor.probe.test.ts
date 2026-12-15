import { test, expect } from "bun:test";
import { videoInfoFromProbe } from "./ffmpegExecutor";
import { parseFfprobeJson } from "./ffprobeJson";

/** ffprobe writes every number as a string and omits whatever it could not
 *  determine, so a payload is built here the way ffprobe actually emits one. */
const full = JSON.stringify({
  streams: [
    {
      codec_type: "video", codec_name: "h264", width: "1920", height: "1080", duration: "4.020000",
      pix_fmt: "yuv420p", color_range: "tv", color_space: "bt709", color_transfer: "bt709", color_primaries: "bt709",
    },
    { codec_type: "audio", codec_name: "aac", duration: "4.010000" },
  ],
  format: { duration: "4.008000" },
});

const info = (stdout: string) => videoInfoFromProbe(parseFfprobeJson(stdout), "clip.mp4");

test("reads the dimensions, duration, audio flag and colour off an ffprobe payload", () => {
  expect(info(full)).toEqual({
    kind: "video",
    durationSec: 4.008,
    width: 1920,
    height: 1080,
    hasAudio: true,
    color: { pixFmt: "yuv420p", space: "bt709", transfer: "bt709", primaries: "bt709", range: "tv" },
  });
});

test("an untagged video stream still carries a colour description, all empty", () => {
  // Empty, not absent: the graph reads an absent description as "already
  // BT.709", but an untagged SD clip is BT.601 and has to be converted.
  const bare = JSON.stringify({
    streams: [{ codec_type: "video", codec_name: "h264", width: "640", height: "480" }],
    format: { duration: "2.000000" },
  });
  expect(info(bare).color).toEqual({ pixFmt: "", space: "", transfer: "", primaries: "", range: "" });
});

test("reports no audio for a payload carrying only a video stream", () => {
  const silent = JSON.stringify({
    streams: [{ codec_type: "video", codec_name: "h264", width: "640", height: "480" }],
    format: { duration: "2.000000" },
  });
  expect(info(silent).hasAudio).toBe(false);
});

test("a stated duration of N/A is no duration at all, not a NaN", () => {
  // ffprobe writes "N/A" for a stream it could not measure. Number("N/A") is
  // NaN, and a NaN duration reaches the frame sampler as a NaN timestamp.
  const na = JSON.stringify({
    streams: [{ codec_type: "video", codec_name: "h264", width: "640", height: "480" }],
    format: { duration: "N/A" },
  });
  expect(info(na).durationSec).toBe(0);
});

test("names the file when the payload carries no streams at all", () => {
  // `json.streams.find(...)` on an empty object threw `undefined is not an
  // object` — a stack trace that names neither the file nor the problem.
  const err = (() => {
    try {
      info("{}");
      return null;
    } catch (e: unknown) {
      return e;
    }
  })();
  expect(err).toBeInstanceOf(Error);
  expect(err instanceof Error ? err.message : "").toContain("clip.mp4");
});

test("names the file when the payload is not JSON at all", () => {
  // A failed probe can write nothing, or a half-flushed buffer.
  const err = (() => {
    try {
      info('{"streams": [{"codec_type"');
      return null;
    } catch (e: unknown) {
      return e;
    }
  })();
  expect(err).toBeInstanceOf(Error);
  expect(err instanceof Error ? err.message : "").toContain("clip.mp4");
});

test("names the file when the video stream states no dimensions", () => {
  // Silently yielding 0x0 sent `crop=0:0` into the filter graph and failed far
  // from here, in an ffmpeg error nobody could trace back to the probe.
  const noDims = JSON.stringify({
    streams: [{ codec_type: "video", codec_name: "h264", duration: "4.0" }],
    format: { duration: "4.0" },
  });
  const err = (() => {
    try {
      info(noDims);
      return null;
    } catch (e: unknown) {
      return e;
    }
  })();
  expect(err).toBeInstanceOf(Error);
  expect(err instanceof Error ? err.message : "").toContain("clip.mp4");
});

test("takes the duration from the format block, not the longest stream", () => {
  // Deliberate: the frame sampler places its PDQ probes at fractions of this
  // number, so widening it to the longest stream would move every sample point
  // and shift the verification metric of footage that has not changed.
  const longerAudio = JSON.stringify({
    streams: [
      { codec_type: "video", codec_name: "h264", width: "640", height: "480", duration: "4.0" },
      { codec_type: "audio", codec_name: "aac", duration: "9.5" },
    ],
    format: { duration: "4.008000" },
  });
  expect(info(longerAudio).durationSec).toBe(4.008);
});

test("carries the source frame rate onto the info when the stream states one", () => {
  const rated = JSON.stringify({
    streams: [{ codec_type: "video", codec_name: "h264", width: "640", height: "480", avg_frame_rate: "30000/1001" }],
    format: { duration: "2.000000" },
  });
  expect(info(rated).fps).toBeCloseTo(29.97, 2);
});

test("leaves the frame rate off the info when the stream does not state one", () => {
  expect(info(full).fps).toBeUndefined();
});

// ── audio sample rate ───────────────────────────────────────────────────────

const withAudio = (audio: Record<string, unknown>): string =>
  JSON.stringify({
    streams: [
      { codec_type: "video", codec_name: "h264", width: "640", height: "480" },
      { codec_type: "audio", codec_name: "aac", ...audio },
    ],
    format: { duration: "2.000000" },
  });

test("reads the first audio stream's sample rate, which ffprobe writes as a string", () => {
  expect(info(withAudio({ sample_rate: "44100" })).audioSampleRate).toBe(44100);
});

test.each(["N/A", "0", "-48000", "abc", ""])("a sample rate of %p is no rate at all", (bad) => {
  expect("audioSampleRate" in info(withAudio({ sample_rate: bad }))).toBe(false);
});

test("a missing sample rate is absent, not undefined-valued", () => {
  expect("audioSampleRate" in info(withAudio({}))).toBe(false);
});

test("a payload with no audio stream carries no sample rate", () => {
  const silent = JSON.stringify({
    streams: [{ codec_type: "video", codec_name: "h264", width: "640", height: "480" }],
    format: { duration: "2.000000" },
  });
  expect("audioSampleRate" in info(silent)).toBe(false);
});

// ── sound that starts after the picture ─────────────────────────────────────

const startTimes = (video: string | undefined, audio: string | undefined): string =>
  JSON.stringify({
    streams: [
      { codec_type: "video", codec_name: "h264", width: "320", height: "240", duration: "5.0", ...(video ? { start_time: video } : {}) },
      { codec_type: "audio", codec_name: "aac", duration: "4.5", ...(audio ? { start_time: audio } : {}) },
    ],
    format: { duration: "5.0" },
  });

test("states how late the sound starts when it starts after the picture", () => {
  expect(info(startTimes("0.000000", "0.476009")).audioLagSec).toBeCloseTo(0.476, 3);
});

test("measures the lateness from the picture's own start, not from zero", () => {
  expect(info(startTimes("1.400000", "1.876009")).audioLagSec).toBeCloseTo(0.476, 3);
});

test("says nothing about a sound that starts within AAC priming of the picture", () => {
  expect("audioLagSec" in info(startTimes("0.000000", "0.046440"))).toBe(false);
});

test("says nothing about a sound that starts with, or before, the picture", () => {
  expect("audioLagSec" in info(startTimes("0.000000", "0.000000"))).toBe(false);
  expect("audioLagSec" in info(startTimes("0.066667", "0.000000"))).toBe(false);
});

test("says nothing when a stream does not state its start", () => {
  expect("audioLagSec" in info(startTimes(undefined, "0.5"))).toBe(false);
  expect("audioLagSec" in info(startTimes("0.0", undefined))).toBe(false);
});

test("an AV1 stream with no pixel format stated is marked as of unknown depth", () => {
  const av1 = JSON.stringify({
    streams: [{ codec_type: "video", codec_name: "av1", width: "1920", height: "1080" }],
    format: { duration: "2.000000" },
  });
  expect(info(av1).color?.depthUnknown).toBe(true);
});

test("an AV1 stream that states its pixel format is not marked", () => {
  const av1 = JSON.stringify({
    streams: [{ codec_type: "video", codec_name: "av1", pix_fmt: "yuv420p10le", width: "1920", height: "1080" }],
    format: { duration: "2.000000" },
  });
  expect(info(av1).color?.depthUnknown).toBeUndefined();
});
