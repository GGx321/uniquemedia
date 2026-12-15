import { test, expect, describe } from "bun:test";
import { videoInfoFromProbe } from "./ffmpegExecutor";
import { parseFfprobeJson } from "./ffprobeJson";

/** Payloads are written the way ffprobe emits them: numbers as strings, keys
 *  omitted when unknown. */
const payload = (video: object, audio: object | null = null, formatDuration = "3.020000") =>
  JSON.stringify({
    streams: [
      { codec_type: "video", codec_name: "h264", width: "1920", height: "1080", ...video },
      ...(audio ? [{ codec_type: "audio", codec_name: "aac", ...audio }] : []),
    ],
    format: { duration: formatDuration },
  });
const info = (stdout: string) => videoInfoFromProbe(parseFfprobeJson(stdout), "clip.mp4");

describe("the picture's own length", () => {
  test("is read off the video stream when it is shorter than the container", () => {
    expect(info(payload({ duration: "3.000000" })).pictureSec).toBe(3);
  });

  test("is left out when the picture is as long as the container or longer", () => {
    expect("pictureSec" in info(payload({ duration: "3.020000" }))).toBe(false);
    expect("pictureSec" in info(payload({ duration: "3.500000" }))).toBe(false);
  });

  test("is read from the DURATION tag when a Matroska stream states it only there", () => {
    const i = info(payload({ tags: { DURATION: "00:00:03.000000000" } }));
    expect(i.pictureSec).toBe(3);
  });

  test("is left out when the stream states no length at all", () => {
    expect("pictureSec" in info(payload({}))).toBe(false);
  });

  test("leaves the container's length as durationSec", () => {
    expect(info(payload({ duration: "3.000000" })).durationSec).toBe(3.02);
  });
});

describe("rotation", () => {
  const matrix = (rotation: number) => ({ side_data_list: [{ side_data_type: "Display Matrix", rotation }] });

  test.each([-90, 90, 270, -270])("a display matrix of %p swaps width and height", (angle) => {
    const i = info(payload(matrix(angle)));
    expect([i.width, i.height]).toEqual([1080, 1920]);
  });

  test.each([0, 180, -180])("a display matrix of %p keeps them", (angle) => {
    const i = info(payload(matrix(angle)));
    expect([i.width, i.height]).toEqual([1920, 1080]);
  });

  test("the old rotate tag swaps them when there is no matrix", () => {
    const i = info(payload({ tags: { rotate: "90" } }));
    expect([i.width, i.height]).toEqual([1080, 1920]);
  });

  test("a clip that says nothing keeps its coded size", () => {
    const i = info(payload({}));
    expect([i.width, i.height]).toEqual([1920, 1080]);
  });
});

describe("audio channels", () => {
  test("the first audio stream's channel count is carried", () => {
    expect(info(payload({}, { channels: 1 })).audioChannels).toBe(1);
  });

  test("a clip without sound, or a stream that does not say, carries none", () => {
    expect("audioChannels" in info(payload({}))).toBe(false);
    expect("audioChannels" in info(payload({}, {}))).toBe(false);
  });
});
