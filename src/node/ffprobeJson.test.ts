import { test, expect } from "bun:test";
import { longestDuration, parseFfprobeJson } from "./ffprobeJson";

const REAL_JPEG = JSON.stringify({
  streams: [
    {
      codec_name: "mjpeg",
      codec_type: "video",
      width: 640,
      height: 480,
      duration: "0.040000",
    },
  ],
  format: { format_name: "image2", duration: "0.040000" },
});

const REAL_CLIP = JSON.stringify({
  streams: [
    { codec_name: "h264", codec_type: "video", width: 320, height: 240, duration: "2.000000" },
    { codec_name: "aac", codec_type: "audio", duration: "2.008000" },
  ],
  format: { format_name: "mov,mp4,m4a,3gp,3g2,mj2", duration: "2.008000" },
});

test("reads codec, type and dimensions off a still", () => {
  const { streams } = parseFfprobeJson(REAL_JPEG);
  expect(streams.length).toBe(1);
  expect(streams[0].codecType).toBe("video");
  expect(streams[0].codecName).toBe("mjpeg");
  expect(streams[0].width).toBe(640);
  expect(streams[0].height).toBe(480);
});

test("reads every stream of a clip, audio included", () => {
  const { streams } = parseFfprobeJson(REAL_CLIP);
  expect(streams.map((s) => s.codecType)).toEqual(["video", "audio"]);
});

test("converts ffprobe's string durations to numbers", () => {
  expect(longestDuration(parseFfprobeJson(REAL_CLIP))).toBeCloseTo(2.008, 3);
  expect(longestDuration(parseFfprobeJson(REAL_JPEG))).toBeCloseTo(0.04, 3);
});

// Everything below is the trust boundary: ffprobe output is JSON from another
// process, so none of these may throw or produce a half-built value.

test("returns no streams for output that is not JSON at all", () => {
  expect(parseFfprobeJson("").streams).toEqual([]);
  expect(parseFfprobeJson("not json").streams).toEqual([]);
  expect(parseFfprobeJson("{ truncated").streams).toEqual([]);
});

test("returns no streams for JSON that is not an object", () => {
  expect(parseFfprobeJson("null").streams).toEqual([]);
  expect(parseFfprobeJson("[1,2,3]").streams).toEqual([]);
  expect(parseFfprobeJson('"a string"').streams).toEqual([]);
  expect(parseFfprobeJson("42").streams).toEqual([]);
});

test("returns no streams when the streams key is missing or the wrong shape", () => {
  expect(parseFfprobeJson("{}").streams).toEqual([]);
  expect(parseFfprobeJson('{"streams":null}').streams).toEqual([]);
  expect(parseFfprobeJson('{"streams":"nope"}').streams).toEqual([]);
  expect(parseFfprobeJson('{"streams":{"0":{}}}').streams).toEqual([]);
});

test("survives stream entries that are not objects", () => {
  const { streams } = parseFfprobeJson('{"streams":[null,42,"x",{"codec_type":"video"}]}');
  expect(streams.length).toBe(4);
  expect(streams[0].codecType).toBe("");
  expect(streams[3].codecType).toBe("video");
});

test("reports absent dimensions as null rather than NaN or zero", () => {
  // Zero would read as a real 0x0 image; NaN would poison arithmetic downstream.
  const { streams } = parseFfprobeJson('{"streams":[{"codec_type":"video"}]}');
  expect(streams[0].width).toBeNull();
  expect(streams[0].height).toBeNull();
});

test("rejects dimensions that are not finite numbers", () => {
  const { streams } = parseFfprobeJson(
    '{"streams":[{"codec_type":"video","width":"wide","height":[]}]}'
  );
  expect(streams[0].width).toBeNull();
  expect(streams[0].height).toBeNull();
});

test("reports no duration as zero rather than NaN", () => {
  // A png_pipe input states no duration anywhere.
  const png = '{"streams":[{"codec_name":"png","codec_type":"video","width":8,"height":8}],"format":{"format_name":"png_pipe"}}';
  expect(longestDuration(parseFfprobeJson(png))).toBe(0);
  expect(longestDuration(parseFfprobeJson("garbage"))).toBe(0);
});

test("ignores a non-numeric duration instead of propagating NaN", () => {
  const weird = '{"format":{"duration":"N/A"},"streams":[{"codec_type":"video","duration":"N/A"}]}';
  expect(longestDuration(parseFfprobeJson(weird))).toBe(0);
});

test("takes the longest duration stated anywhere", () => {
  const mixed =
    '{"format":{"duration":"1.0"},"streams":[{"codec_type":"video","duration":"3.5"},{"codec_type":"audio","duration":"2.0"}]}';
  expect(longestDuration(parseFfprobeJson(mixed))).toBeCloseTo(3.5, 3);
});

test("does not inherit properties from the prototype chain", () => {
  // A payload naming __proto__ must not be able to fake a codec type.
  const hostile = '{"streams":[{"__proto__":{"codec_type":"video"}}]}';
  expect(parseFfprobeJson(hostile).streams[0].codecType).toBe("");
});

// ── colour description ──────────────────────────────────────────────────────

const HLG_CLIP = JSON.stringify({
  streams: [
    {
      codec_name: "hevc",
      codec_type: "video",
      width: 1080,
      height: 1920,
      pix_fmt: "yuv420p10le",
      color_range: "tv",
      color_space: "bt2020nc",
      color_transfer: "arib-std-b67",
      color_primaries: "bt2020",
    },
  ],
  format: { duration: "5.0" },
});

const colourOf = (s: ReturnType<typeof parseFfprobeJson>["streams"][number]) => [
  s.pixFmt, s.colorSpace, s.colorTransfer, s.colorPrimaries, s.colorRange,
];

test("reads the pixel format and the four colour tags off a stream", () => {
  const [video] = parseFfprobeJson(HLG_CLIP).streams;
  expect(colourOf(video)).toEqual(["yuv420p10le", "bt2020nc", "arib-std-b67", "bt2020", "tv"]);
});

test("an untagged stream states no colour, as empty strings", () => {
  // The bundled ffprobe omits the keys outright for a stream that carries none.
  const [video] = parseFfprobeJson(REAL_CLIP).streams;
  expect(colourOf(video)).toEqual(["", "", "", "", ""]);
});

test("a colour tag of the wrong type is no tag at all", () => {
  const [video] = parseFfprobeJson(
    '{"streams":[{"codec_type":"video","pix_fmt":7,"color_space":null,"color_transfer":["bt709"],"color_primaries":{},"color_range":true}]}'
  ).streams;
  expect(colourOf(video)).toEqual(["", "", "", "", ""]);
});

test("a stream entry that is not an object states no colour either", () => {
  expect(colourOf(parseFfprobeJson('{"streams":[42]}').streams[0])).toEqual(["", "", "", "", ""]);
});

test("reads the average frame rate as a rational", () => {
  const { streams } = parseFfprobeJson(
    '{"streams":[{"codec_type":"video","avg_frame_rate":"30000/1001","r_frame_rate":"60/1"}]}'
  );
  expect(streams[0].frameRate).toBeCloseTo(29.97, 2);
});

test("falls back to the container's frame rate when the average is unknown", () => {
  const { streams } = parseFfprobeJson(
    '{"streams":[{"codec_type":"video","avg_frame_rate":"0/0","r_frame_rate":"25/1"}]}'
  );
  expect(streams[0].frameRate).toBe(25);
});

test("reports a missing, zero-over-zero, non-numeric or non-positive frame rate as null", () => {
  for (const rate of ['"0/0"', '"abc"', '"30/0"', '"-5/1"', '"0/1"', "7", "null"]) {
    const { streams } = parseFfprobeJson(
      `{"streams":[{"codec_type":"video","avg_frame_rate":${rate},"r_frame_rate":${rate}}]}`
    );
    expect(streams[0].frameRate).toBeNull();
  }
  expect(parseFfprobeJson('{"streams":[{"codec_type":"video"}]}').streams[0].frameRate).toBeNull();
});
