import { open } from "node:fs/promises";

/**
 * What the extra HEVC layer of an MP4/MOV file is, when there is one: "alpha"
 * when the file says it is transparency, "unknown" when it has a layer besides
 * the base one and does not say what for (Apple's spatial video keeps its
 * second view the same way), null when it has none.
 *
 * Apple's "HEVC with alpha" stores the transparency as a second layer
 * (`nuh_layer_id` 1) next to the colour picture. ffprobe 4.4 and ffmpeg 6.0
 * say nothing about it and decode the base layer alone, so the picture comes
 * out as opaque black where the backdrop should be transparent. The file does
 * give itself away in two places, and both are read:
 *  - the decoder configuration (`hvcC`) lists parameter sets of layer 1, or the
 *    sample entry has a layered-HEVC box (`lhvC`);
 *  - the first sample holds a NAL unit of layer 1.
 * An alpha layer also carries an `alpha_channel_info` SEI message (payload type
 * 165), in the configuration or in the first sample, which is what tells it
 * from another layer. (The VPS extension names a layer's kind too; it is not
 * read, because no file on hand that is not alpha has one to check it against.)
 *
 * Only box headers are walked from the start of the file and only the `moov`
 * box and one sample are read, each under a fixed cap, so a long file costs the
 * same as a short one. A file that is not an ISO-BMFF one, is cut short or is
 * unreadable answers null: the question is "is there a layer we know we would
 * mishandle", and the caller's own probe already refuses what it cannot open.
 */
export type ExtraLayerKind = "alpha" | "unknown";

export async function hevcExtraLayerKind(path: string): Promise<ExtraLayerKind | null> {
  try {
    const handle = await open(path, "r");
    try {
      const moov = await readMoov(handle);
      return moov === null ? null : await moovExtraLayerKind(moov, handle);
    } finally {
      await handle.close();
    }
  } catch {
    return null;
  }
}

type Handle = Awaited<ReturnType<typeof open>>;

const MAX_MOOV_BYTES = 32 * 1024 * 1024;
const MAX_TOP_LEVEL_BOXES = 256;
const MAX_SAMPLE_BYTES = 1024 * 1024;

async function readAt(handle: Handle, position: number, length: number): Promise<Buffer> {
  const buf = Buffer.alloc(length);
  const { bytesRead } = await handle.read(buf, 0, length, position);
  return buf.subarray(0, bytesRead);
}

/** Walks the top-level box headers and returns the body of `moov`. */
async function readMoov(handle: Handle): Promise<Buffer | null> {
  const fileSize = (await handle.stat()).size;
  let at = 0;
  for (let seen = 0; seen < MAX_TOP_LEVEL_BOXES && at + 8 <= fileSize; seen++) {
    const head = await readAt(handle, at, 16);
    if (head.length < 8) return null;
    let size = head.readUInt32BE(0);
    let headerSize = 8;
    if (size === 1) {
      if (head.length < 16) return null;
      size = Number(head.readBigUInt64BE(8));
      headerSize = 16;
    } else if (size === 0) {
      size = fileSize - at;
    }
    if (size < headerSize || at + size > fileSize) return null;
    if (head.toString("latin1", 4, 8) === "moov") {
      return size - headerSize <= MAX_MOOV_BYTES ? readAt(handle, at + headerSize, size - headerSize) : null;
    }
    at += size;
  }
  return null;
}

interface Child { type: string; start: number; end: number }

/** The boxes directly inside `buf[start..end)`; stops at the first one that does not fit. */
function childrenOf(buf: Buffer, start: number, end: number): Child[] {
  const out: Child[] = [];
  let at = start;
  while (at + 8 <= end) {
    const size = buf.readUInt32BE(at);
    if (size < 8 || at + size > end) break;
    out.push({ type: buf.toString("latin1", at + 4, at + 8), start: at + 8, end: at + size });
    at += size;
  }
  return out;
}

const child = (buf: Buffer, parent: Child, type: string): Child | undefined =>
  childrenOf(buf, parent.start, parent.end).find((c) => c.type === type);

const HEVC_ENTRIES = new Set(["hvc1", "hev1", "dvh1", "dvhe"]);
/** A visual sample entry: 6 reserved bytes, the data reference index and 70 bytes of picture description. */
const VISUAL_ENTRY_HEADER = 78;

async function moovExtraLayerKind(moov: Buffer, handle: Handle): Promise<ExtraLayerKind | null> {
  const root: Child = { type: "moov", start: 0, end: moov.length };
  for (const trak of childrenOf(moov, root.start, root.end).filter((c) => c.type === "trak")) {
    const mdia = child(moov, trak, "mdia");
    const minf = mdia && child(moov, mdia, "minf");
    const stbl = minf && child(moov, minf, "stbl");
    const stsd = stbl && child(moov, stbl, "stsd");
    if (!stbl || !stsd) continue;
    // stsd: version and flags, then the entry count, then the entries.
    for (const entry of childrenOf(moov, stsd.start + 8, stsd.end).filter((c) => HEVC_ENTRIES.has(c.type))) {
      const inside = childrenOf(moov, entry.start + VISUAL_ENTRY_HEADER, entry.end);
      const config = inside.find((c) => c.type === "hvcC");
      if (!config) {
        if (inside.some((c) => c.type === "lhvC")) return "unknown";
        continue;
      }
      const body = moov.subarray(config.start, config.end);
      const configNals = configNalUnits(body);
      const lengthSize = (moov[config.start + 21] & 3) + 1;
      const sampleNals = await firstSampleNalUnits(moov, stbl, handle, lengthSize);
      const layered =
        inside.some((c) => c.type === "lhvC") || [...configNals, ...sampleNals].some((n) => layerOf(n[0], n[1]) > 0);
      if (!layered) continue;
      return [...configNals, ...sampleNals].some(hasAlphaChannelInfo) ? "alpha" : "unknown";
    }
  }
  return null;
}

/** nuh_layer_id, from the two-byte header of a NAL unit. */
const layerOf = (b0: number, b1: number): number => ((b0 & 1) << 5) | (b1 >> 3);

/** Every NAL unit of the parameter-set arrays of an `hvcC` body, header included. */
function configNalUnits(config: Buffer): Buffer[] {
  const out: Buffer[] = [];
  if (config.length < 23) return out;
  let at = 23;
  for (let arrays = config[22]; arrays > 0; arrays--) {
    if (at + 3 > config.length) return out;
    let count = config.readUInt16BE(at + 1);
    at += 3;
    for (; count > 0; count--) {
      if (at + 2 > config.length) return out;
      const length = config.readUInt16BE(at);
      if (length < 2 || at + 2 + length > config.length) return out;
      out.push(config.subarray(at + 2, at + 2 + length));
      at += 2 + length;
    }
  }
  return out;
}

const NAL_PREFIX_SEI = 39;
const ALPHA_CHANNEL_INFO = 165;

/** Whether a NAL unit is a prefix SEI that holds an `alpha_channel_info` message.
 *  Messages are read in order, each by its stated size, and never past the unit. */
function hasAlphaChannelInfo(nalUnit: Buffer): boolean {
  if (nalUnit.length < 2 || ((nalUnit[0] >> 1) & 0x3f) !== NAL_PREFIX_SEI) return false;
  let at = 2;
  // Each message: a type and a size, both written as 0xFF bytes plus a last one.
  const number = (): number | null => {
    let n = 0;
    while (at < nalUnit.length && nalUnit[at] === 0xff) { n += 255; at++; }
    return at < nalUnit.length ? n + nalUnit[at++] : null;
  };
  while (at < nalUnit.length) {
    const type = number();
    const size = type === null ? null : number();
    if (type === null || size === null || at + size > nalUnit.length) return false;
    if (type === ALPHA_CHANNEL_INFO) return true;
    at += size;
  }
  return false;
}

/** The first sample's NAL units (sample 1 is the first of chunk 1, so `stco[0]`
 *  and the first size locate it), header included; none when it cannot be read. */
async function firstSampleNalUnits(moov: Buffer, stbl: Child, handle: Handle, lengthSize: number): Promise<Buffer[]> {
  const out: Buffer[] = [];
  const stsz = child(moov, stbl, "stsz");
  const chunks = child(moov, stbl, "stco") ?? child(moov, stbl, "co64");
  if (!stsz || !chunks || stsz.end - stsz.start < 12) return out;
  const wide = chunks.end - chunks.start >= 8 && child(moov, stbl, "stco") === undefined;
  if (chunks.end - chunks.start < (wide ? 16 : 12)) return out;
  const fixed = moov.readUInt32BE(stsz.start + 4);
  const sampleSize = fixed !== 0 ? fixed : stsz.end - stsz.start >= 16 ? moov.readUInt32BE(stsz.start + 12) : 0;
  const offset = wide ? Number(moov.readBigUInt64BE(chunks.start + 8)) : moov.readUInt32BE(chunks.start + 8);
  if (sampleSize < lengthSize + 2) return out;

  const sample = await readAt(handle, offset, Math.min(sampleSize, MAX_SAMPLE_BYTES));
  let at = 0;
  while (at + lengthSize + 2 <= sample.length) {
    let length = 0;
    for (let i = 0; i < lengthSize; i++) length = length * 256 + sample[at + i];
    const b0 = sample[at + lengthSize];
    if ((b0 & 0x80) !== 0 || length < 2) return out;
    out.push(sample.subarray(at + lengthSize, Math.min(sample.length, at + lengthSize + length)));
    at += lengthSize + length;
  }
  return out;
}
