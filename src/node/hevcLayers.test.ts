import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { hevcExtraLayerKind } from "./hevcLayers";

const u16 = (n: number) => Buffer.from([(n >> 8) & 0xff, n & 0xff]);
const u32 = (n: number) => Buffer.from([(n >>> 24) & 0xff, (n >>> 16) & 0xff, (n >>> 8) & 0xff, n & 0xff]);
const box = (type: string, ...parts: Buffer[]) => {
  const body = Buffer.concat(parts);
  return Buffer.concat([u32(8 + body.length), Buffer.from(type, "latin1"), body]);
};

/** An HEVC NAL unit: the two-byte header, then a few payload bytes. */
const nal = (type: number, layerId: number, payloadLen = 6): Buffer =>
  Buffer.concat([
    Buffer.from([(type << 1) | (layerId >> 5), ((layerId & 31) << 3) | 1]),
    Buffer.alloc(payloadLen, 0x55),
  ]);

/** A prefix SEI NAL unit (type 39) carrying one message of the given type. */
const sei = (payloadType: number, layerId = 0, payloadSize = 4): Buffer =>
  Buffer.concat([
    Buffer.from([(39 << 1) | (layerId >> 5), ((layerId & 31) << 3) | 1]),
    Buffer.from([payloadType, payloadSize]),
    Buffer.alloc(payloadSize, 0x10),
    Buffer.from([0x80]),
  ]);
const ALPHA_CHANNEL_INFO = 165;

const hvcC = (arrays: { type: number; nals: Buffer[] }[]): Buffer =>
  box(
    "hvcC",
    Buffer.from([1, 1, 0x60, 0, 0, 0, 0xb0, 0, 0, 0, 0, 0, 0x96, 0xf0, 0, 0xfc, 0xfd, 0xf8, 0xf8, 0, 0, 0x0f, arrays.length]),
    ...arrays.map((a) => Buffer.concat([Buffer.from([a.type]), u16(a.nals.length), ...a.nals.map((n) => Buffer.concat([u16(n.length), n]))]))
  );

interface Build {
  arrays: { type: number; nals: Buffer[] }[];
  /** NAL units of the first sample, each with a 4-byte length. */
  sample?: Buffer[];
  extraEntryBoxes?: Buffer[];
  moovFirst?: boolean;
}

/** The smallest MP4 that has one HEVC track with the given parameter sets and first sample. */
function mp4(b: Build): Buffer {
  const sample = Buffer.concat((b.sample ?? [nal(1, 0)]).map((n) => Buffer.concat([u32(n.length), n])));
  const ftyp = box("ftyp", Buffer.from("qt  "), u32(0), Buffer.from("qt  "));
  const mdat = box("mdat", sample);
  const moov = (chunkOffset: number) => {
    const entry = box("hvc1", Buffer.alloc(78), hvcC(b.arrays), ...(b.extraEntryBoxes ?? []));
    const stsd = box("stsd", u32(0), u32(1), entry);
    const stsz = box("stsz", u32(0), u32(0), u32(1), u32(sample.length));
    const stco = box("stco", u32(0), u32(1), u32(chunkOffset));
    return box("moov", box("trak", box("mdia", box("minf", box("stbl", stsd, stsz, stco)))));
  };
  const size = moov(0).length;
  return b.moovFirst
    ? Buffer.concat([ftyp, moov(ftyp.length + size + 8), mdat])
    : Buffer.concat([ftyp, mdat, moov(ftyp.length + 8)]);
}

const baseArrays = [
  { type: 32, nals: [nal(32, 0)] },
  { type: 33, nals: [nal(33, 0)] },
  { type: 34, nals: [nal(34, 0)] },
];

let dir = "";
beforeAll(() => { dir = mkdtempSync(join(tmpdir(), "hevc-layers-")); });
afterAll(() => { rmSync(dir, { recursive: true, force: true }); });

async function check(name: string, bytes: Buffer): Promise<boolean> {
  const path = join(dir, name);
  writeFileSync(path, bytes);
  return (await hevcExtraLayerKind(path)) !== null;
}

test("a single-layer HEVC file has no extra layer", async () => {
  expect(await check("plain.mov", mp4({ arrays: baseArrays }))).toBe(false);
});

test("an SPS of layer 1 in the decoder configuration is an extra layer", async () => {
  const arrays = [...baseArrays, { type: 33, nals: [nal(33, 1)] }];
  expect(await check("cfg.mov", mp4({ arrays }))).toBe(true);
});

test("the same is found when the moov box comes before the mdat", async () => {
  const arrays = [...baseArrays, { type: 34, nals: [nal(34, 1)] }];
  expect(await check("front.mov", mp4({ arrays, moovFirst: true }))).toBe(true);
});

test("a NAL unit of layer 1 in the first sample is an extra layer when the configuration shows none", async () => {
  expect(await check("sample.mov", mp4({ arrays: baseArrays, sample: [nal(19, 0), nal(19, 1)] }))).toBe(true);
});

test("a layered-HEVC configuration box is an extra layer", async () => {
  expect(await check("lhvc.mov", mp4({ arrays: baseArrays, extraEntryBoxes: [box("lhvC", Buffer.alloc(8))] }))).toBe(true);
});

test("a file that is not an MP4 or MOV has no extra layer", async () => {
  expect(await check("junk.bin", Buffer.alloc(300, 0x41))).toBe(false);
});

test("a box whose size runs past the end of the file is not followed", async () => {
  const whole = mp4({ arrays: [...baseArrays, { type: 33, nals: [nal(33, 1)] }] });
  expect(await check("cut.mov", whole.subarray(0, whole.length - 20))).toBe(false);
});

test("a missing file has no extra layer", async () => {
  expect(await hevcExtraLayerKind(join(dir, "absent.mov"))).toBeNull();
});

async function kindOf(name: string, bytes: Buffer) {
  const path = join(dir, name);
  writeFileSync(path, bytes);
  return hevcExtraLayerKind(path);
}

test("an extra layer with an alpha_channel_info SEI in the configuration is an alpha layer", async () => {
  const arrays = [...baseArrays, { type: 33, nals: [nal(33, 1)] }, { type: 39, nals: [sei(ALPHA_CHANNEL_INFO)] }];
  expect(await kindOf("alpha-cfg.mov", mp4({ arrays }))).toBe("alpha");
});

test("an alpha_channel_info SEI in the first sample marks the extra layer as alpha as well", async () => {
  expect(await kindOf("alpha-sample.mov", mp4({ arrays: baseArrays, sample: [sei(ALPHA_CHANNEL_INFO), nal(19, 0), nal(19, 1)] }))).toBe("alpha");
});

test("the message is found after another one in the same SEI unit", async () => {
  const both = Buffer.concat([
    Buffer.from([39 << 1, 1]),
    Buffer.from([5, 3, 1, 2, 3]), // user data unregistered, 3 bytes
    Buffer.from([ALPHA_CHANNEL_INFO, 2, 7, 7, 0x80]),
  ]);
  const arrays = [...baseArrays, { type: 33, nals: [nal(33, 1)] }, { type: 39, nals: [both] }];
  expect(await kindOf("alpha-second.mov", mp4({ arrays }))).toBe("alpha");
});

test("an extra layer with no alpha_channel_info is not said to be alpha", async () => {
  const arrays = [...baseArrays, { type: 33, nals: [nal(33, 1)] }, { type: 39, nals: [sei(5)] }];
  expect(await kindOf("other.mov", mp4({ arrays }))).toBe("unknown");
});

test("an alpha_channel_info SEI without any extra layer is no layered file", async () => {
  const arrays = [...baseArrays, { type: 39, nals: [sei(ALPHA_CHANNEL_INFO)] }];
  expect(await kindOf("sei-only.mov", mp4({ arrays }))).toBeNull();
});

test("an SEI whose size runs past its unit is not read past it", async () => {
  const lying = Buffer.concat([Buffer.from([39 << 1, 1]), Buffer.from([ALPHA_CHANNEL_INFO, 0xff, 0xff, 0x10])]);
  const arrays = [...baseArrays, { type: 33, nals: [nal(33, 1)] }, { type: 39, nals: [lying] }];
  expect(await kindOf("lying.mov", mp4({ arrays }))).toBe("unknown");
});

test("a real Apple HEVC-with-alpha file is an alpha layer", async () => {
  expect(await hevcExtraLayerKind(join(import.meta.dir, "fixtures", "hevc-alpha.mov"))).toBe("alpha");
});
