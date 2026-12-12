import { open, readFile } from "node:fs/promises";

/**
 * Three places in a MOV or MP4 where ffmpeg's muxer signs its work without any
 * flag to stop it — not `-map_metadata -1`, not `bitexact`:
 *
 *  - `ftyp.minor_version`: hardcoded 0x200 for both brands. An iPhone writes 0.
 *  - the vendor field of the `avc1` sample entry: hardcoded `FFMP` in MOV
 *    mode (the muxer writes zeros there for MP4). An iPhone writes zeros, and
 *    ffprobe shows the field as `vendor_id`.
 *  - the compressor name of the `avc1` sample entry: `Lavc<ver> libx264`, or
 *    `Lavc libx264` under `bitexact`. The iphone branch overrides it with
 *    `encoder=H.264` at encode time; the clean branch writes nothing there,
 *    so the muxer's default is blanked here. ffprobe shows it as `encoder`.
 *
 * Each is a fixed-size field at a fixed place in a fixed layout, so they are
 * patched in place after the render, and ONLY where the layout is exactly the
 * one the muxer produces. Anything else is a file this code did not write,
 * and it is left alone: the walker throws on a structure it does not recognise
 * rather than guess at an offset, skips a vendor that is neither `FFMP` nor
 * zero, and skips a compressor name that does not begin with `Lavc`.
 */

/** A field inside a MOV/MP4 file that carries ffmpeg's signature. */
export type MovSignatureField = "ftyp.minor_version" | "stsd.vendor" | "stsd.compressor_name";

/** One field to zero, at an absolute byte offset in the file. Its length is a
 *  property of the field, not of the patch — see `FIELD_LENGTH`. */
export interface MovSignaturePatch {
  field: MovSignatureField;
  offset: number;
}

/** How many bytes each field spans: the two four-byte fields, and the 32-byte
 *  Pascal string (1 length byte + 31) that holds the compressor name. */
const FIELD_LENGTH: Record<MovSignatureField, number> = {
  "ftyp.minor_version": 4,
  "stsd.vendor": 4,
  "stsd.compressor_name": 32,
};

/** `ftyp`: size(4) type(4) major_brand(4) minor_version(4) compatible... */
const FTYP_MAJOR_BRAND_OFFSET = 8;
const FTYP_MINOR_VERSION_OFFSET = 12;
/** `qt  ` is what `-f mov` writes; `isom` is what the MP4 muxer writes. */
const FFMPEG_BRANDS = new Set(["qt  ", "isom"]);

/**
 * QuickTime sample entry: size(4) type(4) reserved(6) data_ref_index(2), then
 * for both the video and the sound description: version(2) revision(2)
 * vendor(4). ffmpeg's `mov_write_video_tag` and `mov_write_audio_tag` write
 * exactly this; only these two entry types are looked at.
 */
const SAMPLE_ENTRY_VENDOR_OFFSET = 20;
const SAMPLE_ENTRIES_WITH_VENDOR = new Set(["avc1", "mp4a"]);
const FFMPEG_VENDOR = "FFMP";

/**
 * The video description continues: temporal quality(4) spatial quality(4)
 * width(2) height(2) horizontal resolution(4) vertical resolution(4)
 * reserved(4) frame count(2), and at +50 the compressor name — a Pascal
 * string in a 32-byte field, so its length byte can say at most 31. Only the
 * video entry has one; the sound description ends before this point.
 */
const SAMPLE_ENTRY_COMPRESSOR_OFFSET = 50;
const COMPRESSOR_FIELD_LENGTH = FIELD_LENGTH["stsd.compressor_name"];
const VIDEO_SAMPLE_ENTRY = "avc1";
const FFMPEG_COMPRESSOR_PREFIX = "Lavc";

/** `stsd` is a full box: version(1) flags(3) entry_count(4) precede the entries. */
const STSD_ENTRIES_OFFSET = 8;

interface Box {
  type: string;
  /** Offset of the box header. */
  start: number;
  /** Offset of the first payload byte, after the (possibly 64-bit) header. */
  body: number;
  /** One past the last byte of the box. */
  end: number;
}

const latin1 = (bytes: Uint8Array, start: number, end: number): string =>
  String.fromCharCode(...bytes.subarray(start, end));

const isZero = (bytes: Uint8Array, start: number, end: number): boolean =>
  bytes.subarray(start, end).every((b) => b === 0);

/** Walks the boxes laid out between `start` and `end`, reading headers only. */
function* boxesIn(bytes: Uint8Array, start: number, end: number): Generator<Box> {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let at = start;
  while (at < end) {
    if (at + 8 > end) {
      throw new Error(`MOV box header at byte ${at} runs past the end of its parent`);
    }
    let size = view.getUint32(at);
    const type = latin1(bytes, at + 4, at + 8);
    let body = at + 8;
    if (size === 1) {
      // 64-bit `largesize` follows the type.
      if (at + 16 > end) {
        throw new Error(`MOV box '${type}' at byte ${at} runs past the end of its parent`);
      }
      size = Number(view.getBigUint64(at + 8));
      body = at + 16;
    } else if (size === 0) {
      size = end - at; // extends to the end of the parent
    }
    if (size < body - at || at + size > end) {
      throw new Error(`MOV box '${type}' at byte ${at} (size ${size}) runs past the end of its parent`);
    }
    yield { type, start: at, body, end: at + size };
    at += size;
  }
}

function childrenOf(bytes: Uint8Array, parent: Box, type: string): Box[] {
  const found: Box[] = [];
  for (const b of boxesIn(bytes, parent.body, parent.end)) if (b.type === type) found.push(b);
  return found;
}

/** Follows `path` down from `from`, first child of each type; undefined when a step is missing. */
function descend(bytes: Uint8Array, from: Box, path: string[]): Box | undefined {
  let at: Box | undefined = from;
  for (const type of path) {
    at = at && childrenOf(bytes, at, type)[0];
    if (!at) return undefined;
  }
  return at;
}

/**
 * Plans the patch: the absolute offsets of every signature field that still
 * carries ffmpeg's value. Throws when the file is not laid out the way the
 * muxer lays out a `qt  ` or an `isom` file — see the module comment for why
 * that is a refusal and not a best effort.
 */
export function findMovSignatureFields(bytes: Uint8Array): MovSignaturePatch[] {
  const top = [...boxesIn(bytes, 0, bytes.length)];
  const ftyp = top[0];
  if (!ftyp || ftyp.type !== "ftyp" || ftyp.end < FTYP_MINOR_VERSION_OFFSET + 4) {
    throw new Error("MOV does not start with a ftyp box; refusing to patch it");
  }
  const major = latin1(bytes, FTYP_MAJOR_BRAND_OFFSET, FTYP_MAJOR_BRAND_OFFSET + 4);
  if (!FFMPEG_BRANDS.has(major)) {
    throw new Error(
      `MOV major brand is '${major}', expected one of ${[...FFMPEG_BRANDS].map((b) => `'${b}'`).join(", ")}; refusing to patch it`
    );
  }
  const moov = top.find((b) => b.type === "moov");
  if (!moov) throw new Error("MOV has no moov box; refusing to patch it");

  const patches: MovSignaturePatch[] = [];
  if (!isZero(bytes, FTYP_MINOR_VERSION_OFFSET, FTYP_MINOR_VERSION_OFFSET + 4)) {
    patches.push({ field: "ftyp.minor_version", offset: FTYP_MINOR_VERSION_OFFSET });
  }

  for (const trak of childrenOf(bytes, moov, "trak")) {
    const stsd = descend(bytes, trak, ["mdia", "minf", "stbl", "stsd"]);
    if (!stsd) continue;
    for (const entry of boxesIn(bytes, stsd.body + STSD_ENTRIES_OFFSET, stsd.end)) {
      if (!SAMPLE_ENTRIES_WITH_VENDOR.has(entry.type)) continue;
      const at = entry.start + SAMPLE_ENTRY_VENDOR_OFFSET;
      if (at + 4 > entry.end) {
        throw new Error(`MOV sample entry '${entry.type}' at byte ${entry.start} is too short to hold a vendor field`);
      }
      if (latin1(bytes, at, at + 4) === FFMPEG_VENDOR) {
        patches.push({ field: "stsd.vendor", offset: at });
      }
      if (entry.type !== VIDEO_SAMPLE_ENTRY) continue;
      const nameAt = entry.start + SAMPLE_ENTRY_COMPRESSOR_OFFSET;
      if (nameAt + COMPRESSOR_FIELD_LENGTH > entry.end) {
        throw new Error(`MOV sample entry '${entry.type}' at byte ${entry.start} is too short to hold a compressor name`);
      }
      const nameLength = bytes[nameAt];
      if (nameLength >= COMPRESSOR_FIELD_LENGTH) {
        throw new Error(`MOV sample entry '${entry.type}' at byte ${entry.start} has a compressor name of ${nameLength} bytes, over the 31 its field holds`);
      }
      if (latin1(bytes, nameAt + 1, nameAt + 1 + nameLength).startsWith(FFMPEG_COMPRESSOR_PREFIX)) {
        patches.push({ field: "stsd.compressor_name", offset: nameAt });
      }
    }
  }
  return patches;
}

/**
 * Zeroes ffmpeg's signature fields in `path` in place and reports what it
 * touched. The whole file is read to walk it — it is at most the 50 MB the
 * encode is capped to — but the write is one field's worth of bytes at its
 * offset, never a rewrite.
 */
export async function scrubMovSignature(path: string): Promise<MovSignaturePatch[]> {
  const patches = findMovSignatureFields(await readFile(path));
  if (patches.length === 0) return patches;
  const handle = await open(path, "r+");
  try {
    for (const p of patches) {
      const zeros = new Uint8Array(FIELD_LENGTH[p.field]);
      await handle.write(zeros, 0, zeros.length, p.offset);
    }
  } finally {
    await handle.close();
  }
  return patches;
}

/** Seconds between the MOV epoch (1904-01-01 UTC) and the Unix epoch. */
const MAC_EPOCH_OFFSET = 2_082_844_800;

/** One run of bytes to write at an absolute offset. */
interface ByteWrite {
  at: number;
  bytes: Uint8Array;
}

/** The `moov` of a file the muxer laid out, or a refusal. */
function moovOf(bytes: Uint8Array): Box {
  const top = [...boxesIn(bytes, 0, bytes.length)];
  if (!top[0] || top[0].type !== "ftyp") {
    throw new Error("MOV does not start with a ftyp box; refusing to patch it");
  }
  const moov = top.find((b) => b.type === "moov");
  if (!moov) throw new Error("MOV has no moov box; refusing to patch it");
  return moov;
}

/** Performs every planned write, in place. Planning happens first and throws, so
 *  a refusal never leaves a half-patched file. */
async function applyWrites(path: string, writes: ByteWrite[]): Promise<void> {
  const handle = await open(path, "r+");
  try {
    for (const w of writes) await handle.write(w.bytes, 0, w.bytes.length, w.at);
  } finally {
    await handle.close();
  }
}

/**
 * Writes `create` (default: now, UTC) and `modify` (default: `create`) as the
 * creation and modification time of the movie header and of every track and
 * media header. Under `bitexact` the muxer writes zeros there — a 1904 date no
 * camera ever writes — so a clean file gets the one honest value it has: the
 * time it was exported, and an iphone file gets its profile's capture time with
 * a modification a moment later, as a camera finalising a clip writes it.
 * Nothing else is invented. Version 0 headers hold 32-bit times, version 1 hold
 * 64-bit ones. Like the signature scrub, the walker refuses a file the muxer
 * did not lay out.
 */
export async function stampMovCreationTimes(
  path: string,
  create: Date = new Date(),
  modify: Date = create
): Promise<void> {
  const bytes = await readFile(path);
  const moov = moovOf(bytes);

  const headers: Box[] = [];
  const mvhd = childrenOf(bytes, moov, "mvhd")[0];
  if (mvhd) headers.push(mvhd);
  for (const trak of childrenOf(bytes, moov, "trak")) {
    const tkhd = childrenOf(bytes, trak, "tkhd")[0];
    if (tkhd) headers.push(tkhd);
    const mdhd = descend(bytes, trak, ["mdia", "mdhd"]);
    if (mdhd) headers.push(mdhd);
  }

  const macSeconds = (d: Date): bigint => BigInt(Math.floor(d.getTime() / 1000) + MAC_EPOCH_OFFSET);
  const created = macSeconds(create);
  const modified = macSeconds(modify);
  const writes = headers.map((h): ByteWrite => {
    const version = bytes[h.body];
    if (version !== 0 && version !== 1) {
      throw new Error(`MOV '${h.type}' at byte ${h.start} has unknown version ${version}; refusing to patch it`);
    }
    const width = version === 1 ? 8 : 4;
    if (h.body + 4 + 2 * width > h.end) {
      throw new Error(`MOV '${h.type}' at byte ${h.start} is too short to hold its times`);
    }
    const times = Buffer.alloc(2 * width);
    if (width === 8) {
      times.writeBigUInt64BE(created, 0);
      times.writeBigUInt64BE(modified, 8);
    } else {
      times.writeUInt32BE(Number(created), 0);
      times.writeUInt32BE(Number(modified), 4);
    }
    return { at: h.body + 4, bytes: times };
  });
  await applyWrites(path, writes);
}

/**
 * Where the fields the Apple marking touches sit, relative to the box `body`
 * (the first byte after the possibly 64-bit header).
 *
 *  - `mdhd` is a full box. Version 0: version/flags(4) create(4) modify(4)
 *    timescale(4) duration(4), then language(2) quality(2). Version 1 has
 *    64-bit times and duration, which moves the language to +32.
 *  - `hdlr`: version/flags(4) class(4) handler_type(4) component_manufacturer(4)
 *    flags(4) flags_mask(4) name. The manufacturer is what exiftool reports as
 *    `HandlerVendorID`.
 *  - `vmhd`, version 0 only: version/flags(4) graphicsmode(2) opcolor(2x3).
 */
const MDHD_LANGUAGE_OFFSET: Record<number, number> = { 0: 20, 1: 32 };
const HDLR_MANUFACTURER_OFFSET = 12;
const VMHD_GRAPHICS_MODE_OFFSET = 4;
const VMHD_BODY_LENGTH = 12;

/** `und` as a packed ISO-639-2 code: three 5-bit letters, each minus 0x60. ffmpeg
 *  writes 0x7FFF ("Unknown") when the stream has no language tag. */
const LANGUAGE_UND = 0x55c4;
/** The ASCII of `appl`: what an iPhone writes as the component manufacturer of
 *  each handler box, and the only thing that spells `Apple` for exiftool. */
const MANUFACTURER_APPLE = Buffer.from("appl", "latin1");
/** QuickTime graphics mode `ditherCopy`, which an iPhone writes in `vmhd`
 *  where the muxer writes `srcCopy` (0). The opcolor is 0x8000 for all three
 *  channels, not the muxer's zeros. */
const GRAPHICS_MODE_DITHER_COPY = 0x0040;
const OPCOLOR_GREY = 0x8000;

/**
 * The container fields that make a MOV read as one an Apple device wrote, and
 * that no ffmpeg flag reaches. Per track: the component manufacturer of the
 * media handler and, when the track has one, the data handler becomes `appl`;
 * the media language becomes `und` instead of the muxer's unset 0x7FFF; and the
 * video track's `vmhd` takes `ditherCopy` and a mid-grey opcolor.
 *
 * Every field is a fixed-size value at a fixed place, written in place with no
 * reflow. The walker refuses what it does not recognise — no `moov`, no track,
 * a track without its media header or handler, an unknown box version, a box too
 * short for its field — and plans every write before making any, so a refusal
 * leaves the file as it was.
 */
export async function markAppleContainer(path: string): Promise<void> {
  const bytes = await readFile(path);
  const moov = moovOf(bytes);
  const traks = childrenOf(bytes, moov, "trak");
  if (traks.length === 0) throw new Error("MOV has no trak box; refusing to patch it");

  const writes: ByteWrite[] = [];
  const planHandler = (hdlr: Box): void => {
    if (hdlr.body + HDLR_MANUFACTURER_OFFSET + 4 > hdlr.end) {
      throw new Error(`MOV 'hdlr' at byte ${hdlr.start} is too short to hold its manufacturer`);
    }
    writes.push({ at: hdlr.body + HDLR_MANUFACTURER_OFFSET, bytes: MANUFACTURER_APPLE });
  };

  for (const trak of traks) {
    const mdia = childrenOf(bytes, trak, "mdia")[0];
    const mdhd = mdia && childrenOf(bytes, mdia, "mdhd")[0];
    const mediaHandler = mdia && childrenOf(bytes, mdia, "hdlr")[0];
    if (!mdia || !mdhd || !mediaHandler) {
      throw new Error(`MOV 'trak' at byte ${trak.start} has no mdia with an mdhd and an hdlr; refusing to patch it`);
    }

    const version = bytes[mdhd.body];
    const languageOffset = MDHD_LANGUAGE_OFFSET[version];
    if (languageOffset === undefined) {
      throw new Error(`MOV 'mdhd' at byte ${mdhd.start} has unknown version ${version}; refusing to patch it`);
    }
    if (mdhd.body + languageOffset + 2 > mdhd.end) {
      throw new Error(`MOV 'mdhd' at byte ${mdhd.start} is too short to hold its language`);
    }
    const language = Buffer.alloc(2);
    language.writeUInt16BE(LANGUAGE_UND);
    writes.push({ at: mdhd.body + languageOffset, bytes: language });

    planHandler(mediaHandler);
    const minf = childrenOf(bytes, mdia, "minf")[0];
    const dataHandler = minf && childrenOf(bytes, minf, "hdlr")[0];
    if (dataHandler) planHandler(dataHandler);

    const vmhd = minf && childrenOf(bytes, minf, "vmhd")[0];
    if (vmhd) {
      const vmhdVersion = bytes[vmhd.body];
      if (vmhdVersion !== 0) {
        throw new Error(`MOV 'vmhd' at byte ${vmhd.start} has unknown version ${vmhdVersion}; refusing to patch it`);
      }
      if (vmhd.body + VMHD_BODY_LENGTH > vmhd.end) {
        throw new Error(`MOV 'vmhd' at byte ${vmhd.start} is too short to hold its graphics mode and opcolor`);
      }
      const fields = Buffer.alloc(8);
      fields.writeUInt16BE(GRAPHICS_MODE_DITHER_COPY, 0);
      for (let channel = 0; channel < 3; channel++) fields.writeUInt16BE(OPCOLOR_GREY, 2 + 2 * channel);
      writes.push({ at: vmhd.body + VMHD_GRAPHICS_MODE_OFFSET, bytes: fields });
    }
  }
  await applyWrites(path, writes);
}

/**
 * ── Apple's moov layout ──────────────────────────────────────────────────────
 *
 * The remaining container differences from a CapCut/iPhone export are not fixed
 * fields: a data handler whose name is longer, a `tapt` box that does not
 * exist, a `pasp` that must go, boxes in another order. Each changes the size of
 * the `moov`, and in a file whose `moov` sits BEFORE `mdat` that shifts every
 * chunk offset. With `moov` LAST nothing points into or past it, so the whole
 * box can be rebuilt in memory and written back at its own start — the bytes
 * before it, `mdat` included, are never touched.
 */

/** A parsed box: a leaf keeps its payload, a container keeps `prefix` (the
 *  payload bytes before its first child) and its children. */
interface MovNode {
  type: string;
  prefix: Buffer;
  children: MovNode[] | null;
  data: Buffer;
}

/** Containers the rebuild looks into, and how many payload bytes precede their
 *  children: `stsd`/`dref` are full boxes with an entry count, `avc1` is a
 *  QuickTime video sample entry (6 reserved, index, 70 bytes of description). */
const CONTAINER_PREFIX: Record<string, number> = {
  moov: 0, trak: 0, edts: 0, mdia: 0, minf: 0, dinf: 0, stbl: 0, tapt: 0, dref: 8, stsd: 8, avc1: 78,
};

const STBL_ORDER = ["stsd", "sgpd", "sbgp", "stts", "ctts", "cslg", "stss", "sdtp", "stsc", "stsz", "stz2", "stco", "co64"];
/** Where the fields the edits touch sit in a `tkhd` body, by version. */
const TKHD_LAYOUT: Record<number, { alternateGroup: number; width: number; length: number }> = {
  0: { alternateGroup: 34, width: 76, length: 84 },
  1: { alternateGroup: 46, width: 88, length: 96 },
};
const TKHD_FLAGS = 0x00000f;
const DATA_HANDLER_NAME = "Core Media Data Handler";
const ARTWORK_KEY = "com.apple.quicktime.artwork";

const leaf = (type: string, data: Buffer): MovNode => ({ type, prefix: Buffer.alloc(0), children: null, data });
const container = (type: string, prefix: Buffer, children: MovNode[]): MovNode => ({ type, prefix, children, data: Buffer.alloc(0) });
const u32be = (n: number): Buffer => {
  const b = Buffer.alloc(4);
  b.writeUInt32BE(n);
  return b;
};

/** Parses `[start, end)` into nodes; unlike `boxesIn` it refuses 64-bit and
 *  size-0 boxes, which cannot be re-serialised without changing their form. */
function parseNodes(bytes: Buffer, start: number, end: number): MovNode[] {
  const nodes: MovNode[] = [];
  let at = start;
  while (at < end) {
    if (at + 8 > end) throw new Error(`MOV box header at byte ${at} runs past the end of its parent`);
    const size = bytes.readUInt32BE(at);
    const type = bytes.toString("latin1", at + 4, at + 8);
    if (size === 0 || size === 1) throw new Error(`MOV box '${type}' at byte ${at} uses a ${size === 1 ? "64-bit" : "to-end-of-file"} size; refusing to rebuild moov`);
    if (size < 8 || at + size > end) throw new Error(`MOV box '${type}' at byte ${at} (size ${size}) runs past the end of its parent`);
    const body = at + 8;
    const boxEnd = at + size;
    const prefixLength = CONTAINER_PREFIX[type];
    if (prefixLength === undefined) {
      nodes.push(leaf(type, bytes.subarray(body, boxEnd)));
    } else {
      if (body + prefixLength > boxEnd) throw new Error(`MOV box '${type}' at byte ${at} is too short for its header`);
      nodes.push(container(type, bytes.subarray(body, body + prefixLength), parseNodes(bytes, body + prefixLength, boxEnd)));
    }
    at = boxEnd;
  }
  return nodes;
}

function serialiseNode(node: MovNode): Buffer {
  const body = node.children ? Buffer.concat([node.prefix, ...node.children.map(serialiseNode)]) : node.data;
  const size = 8 + body.length;
  if (size > 0xffffffff) throw new Error(`MOV box '${node.type}' outgrew a 32-bit size`);
  return Buffer.concat([u32be(size), Buffer.from(node.type, "latin1"), body]);
}

const kidsOf = (node: MovNode): MovNode[] => node.children ?? [];
const firstKid = (node: MovNode | undefined, type: string): MovNode | undefined => node && kidsOf(node).find((k) => k.type === type);
const pathTo = (node: MovNode | undefined, ...types: string[]): MovNode | undefined =>
  types.reduce<MovNode | undefined>((cur, t) => firstKid(cur, t), node);

/** Every chunk offset must lie before `moovStart`: only then does rebuilding the
 *  moov in place leave all of them valid. */
function checkChunkOffsets(trak: MovNode, moovStart: number): void {
  const stbl = pathTo(trak, "mdia", "minf", "stbl");
  if (!stbl) return;
  for (const table of kidsOf(stbl).filter((k) => k.type === "stco" || k.type === "co64")) {
    const width = table.type === "stco" ? 4 : 8;
    if (table.data.length < 8) throw new Error(`MOV '${table.type}' is too short to hold its entry count`);
    const count = table.data.readUInt32BE(4);
    if (8 + count * width !== table.data.length) throw new Error(`MOV '${table.type}' entry count does not match its size`);
    for (let i = 0; i < count; i++) {
      const offset = width === 4 ? table.data.readUInt32BE(8 + i * 4) : Number(table.data.readBigUInt64BE(8 + i * 8));
      if (offset >= moovStart) throw new Error(`MOV '${table.type}' offset ${offset} points into or past the moov at byte ${moovStart}; refusing to rebuild it`);
    }
  }
}

function editTkhd(tkhd: MovNode): void {
  const layout = TKHD_LAYOUT[tkhd.data[0]];
  if (!layout) throw new Error(`MOV 'tkhd' has unknown version ${tkhd.data[0]}; refusing to rebuild moov`);
  if (tkhd.data.length < layout.length) throw new Error("MOV 'tkhd' is too short for its version");
  const data = Buffer.from(tkhd.data);
  data.writeUInt32BE(((data[0] << 24) | TKHD_FLAGS) >>> 0, 0);
  data.writeUInt16BE(0, layout.alternateGroup);
  tkhd.data = data;
}

function editDataHandler(hdlr: MovNode): void {
  if (hdlr.data.length < 24) throw new Error("MOV data handler 'hdlr' is too short");
  const name = Buffer.concat([Buffer.from([DATA_HANDLER_NAME.length]), Buffer.from(DATA_HANDLER_NAME, "latin1")]);
  const head = Buffer.from(hdlr.data.subarray(0, 24));
  head.write("alis", 8, "latin1");
  head.write("appl", 12, "latin1");
  hdlr.data = Buffer.concat([head, name]);
}

function editDref(dref: MovNode): void {
  for (const entry of kidsOf(dref)) {
    if (entry.type !== "url ") continue;
    // Only the self-contained form (flags 1, no location) maps onto Apple's `alis` entry.
    if (entry.data.length !== 4 || (entry.data.readUInt32BE(0) & 0xffffff) !== 1) {
      throw new Error("MOV 'dref' has a 'url ' entry with a location; refusing to rebuild moov");
    }
    entry.type = "alis";
  }
}

const isSquarePasp = (pasp: MovNode): boolean => {
  if (pasp.data.length < 8) throw new Error("MOV 'pasp' is too short to hold its spacing");
  return pasp.data.readUInt32BE(0) === pasp.data.readUInt32BE(4);
};

/** `clef`/`prof`/`enof`: version/flags 0, then width and height as 16.16, copied from the `tkhd`. */
function makeTapt(tkhd: MovNode): MovNode {
  const layout = TKHD_LAYOUT[tkhd.data[0]];
  const size = tkhd.data.subarray(layout.width, layout.width + 8);
  const aperture = (type: string): MovNode => leaf(type, Buffer.concat([Buffer.alloc(4), size]));
  return container("tapt", Buffer.alloc(0), [aperture("clef"), aperture("prof"), aperture("enof")]);
}

/** The `moov/meta` the CapCut export carries: a QuickTime `meta` (no version/flags) with `hdlr(mdta)`, `keys`, `ilst`. */
function makeArtworkMeta(json: string): MovNode {
  const key = Buffer.concat([u32be(8 + ARTWORK_KEY.length), Buffer.from("mdta", "latin1"), Buffer.from(ARTWORK_KEY, "latin1")]);
  const hdlr = leaf("hdlr", Buffer.concat([Buffer.alloc(8), Buffer.from("mdta", "latin1"), Buffer.alloc(12), Buffer.alloc(2)]));
  const keys = leaf("keys", Buffer.concat([Buffer.alloc(4), u32be(1), key]));
  // The item's type field is the 1-based key index, not a fourcc.
  const data = leaf("data", Buffer.concat([u32be(1), u32be(0), Buffer.from(json, "utf8")]));
  const item = container(String.fromCharCode(0, 0, 0, 1), Buffer.alloc(0), [data]);
  return container("meta", Buffer.alloc(0), [hdlr, keys, container("ilst", Buffer.alloc(0), [item])]);
}

function sortStbl(stbl: MovNode): void {
  const rank = (type: string): number => {
    const i = STBL_ORDER.indexOf(type);
    return i === -1 ? STBL_ORDER.length : i;
  };
  // Array.prototype.sort is stable, so unknown children keep their relative order.
  stbl.children = kidsOf(stbl).slice().sort((a, b) => rank(a.type) - rank(b.type));
}

function editMoov(moov: MovNode, artworkJson: string | undefined): void {
  const traks = kidsOf(moov).filter((k) => k.type === "trak");
  if (traks.length === 0) throw new Error("MOV has no trak box; refusing to rebuild moov");
  for (const trak of traks) {
    const tkhd = firstKid(trak, "tkhd");
    if (!tkhd) throw new Error("MOV 'trak' has no tkhd; refusing to rebuild moov");
    editTkhd(tkhd);

    const minf = pathTo(trak, "mdia", "minf");
    const dataHandler = minf && firstKid(minf, "hdlr");
    if (dataHandler && dataHandler.data.toString("latin1", 4, 8) === "dhlr") editDataHandler(dataHandler);
    const dref = pathTo(minf, "dinf", "dref");
    if (dref) editDref(dref);

    const stbl = pathTo(minf, "stbl");
    const avc1 = pathTo(stbl, "stsd", "avc1");
    const pasp = firstKid(avc1, "pasp");
    const square = !pasp || isSquarePasp(pasp);
    if (avc1 && pasp && square) avc1.children = kidsOf(avc1).filter((k) => k !== pasp);
    if (stbl) sortStbl(stbl);

    const media = pathTo(trak, "mdia", "hdlr");
    const isVideo = media !== undefined && media.data.toString("latin1", 8, 12) === "vide";
    if (isVideo && avc1 && square && !firstKid(trak, "tapt")) {
      const at = kidsOf(trak).indexOf(tkhd) + 1;
      trak.children = [...kidsOf(trak).slice(0, at), makeTapt(tkhd), ...kidsOf(trak).slice(at)];
    }
  }
  if (artworkJson !== undefined) {
    moov.children = [...kidsOf(moov).filter((k) => k.type !== "meta"), makeArtworkMeta(artworkJson)];
  }
}

/**
 * Rebuilds the trailing `moov` of `path` into the layout of an Apple/CapCut
 * export: tkhd flags 0xF and alternate group 0, an `alis` / "Core Media Data
 * Handler" data handler, a `tapt` on the video track, no square `pasp`, and the
 * `stbl` children in Apple's order. With `artworkJson` the moov also ends in the
 * `com.apple.quicktime.artwork` meta box — written here, not by exiftool, which
 * moves the moov to the front of the file and drops `wide`.
 *
 * Refuses (throws, file untouched) unless the file starts with `ftyp`, `moov` is
 * the last top-level box, no box inside it has a 64-bit or to-end-of-file size,
 * and every chunk offset lies before it. The new moov is built and re-parsed
 * before a byte is written; the write is the moov alone, at its own start, run to
 * completion (or an error), followed by a truncate. Running it again changes nothing.
 */
export async function matchAppleMoovLayout(path: string, artworkJson?: string): Promise<void> {
  const bytes = await readFile(path);
  const top = [...boxesIn(bytes, 0, bytes.length)];
  if (top[0]?.type !== "ftyp") throw new Error("MOV does not start with a ftyp box; refusing to rebuild moov");
  const last = top[top.length - 1];
  if (last.type !== "moov") throw new Error("MOV has no trailing moov (it is not the last box); refusing to rebuild it");
  if (top.filter((b) => b.type === "moov").length !== 1) throw new Error("MOV has more than one moov; refusing to rebuild it");

  const parsed = parseNodes(bytes, last.start, last.end);
  const moov = parsed[0];
  if (parsed.length !== 1 || moov.type !== "moov" || last.body !== last.start + 8) {
    throw new Error("MOV moov has a 64-bit size; refusing to rebuild it");
  }
  for (const trak of kidsOf(moov).filter((k) => k.type === "trak")) checkChunkOffsets(trak, last.start);

  editMoov(moov, artworkJson);
  const rebuilt = serialiseNode(moov);

  // Self-check: the result must parse as exactly one moov and re-serialise to itself.
  const reparsed = parseNodes(rebuilt, 0, rebuilt.length);
  if (reparsed.length !== 1 || reparsed[0].type !== "moov" || !serialiseNode(reparsed[0]).equals(rebuilt)) {
    throw new Error("rebuilt moov failed its self-check; the file was not changed");
  }
  for (const trak of kidsOf(reparsed[0]).filter((k) => k.type === "trak")) checkChunkOffsets(trak, last.start);

  if (rebuilt.equals(bytes.subarray(last.start))) return;
  const handle = await open(path, "r+");
  try {
    // A pwrite may legally write fewer bytes than asked, and the moov always grows on the first run, so the
    // write extends the file. Truncating after a short write would "succeed" (sparse zeros) and leave a moov
    // whose tail is zeros reported as done: write until every byte is out, and fail loudly on no progress.
    let written = 0;
    while (written < rebuilt.length) {
      const { bytesWritten } = await handle.write(rebuilt, written, rebuilt.length - written, last.start + written);
      if (bytesWritten <= 0) {
        throw new Error(`short write of the rebuilt moov: ${written} of ${rebuilt.length} bytes written; the file is incomplete`);
      }
      written += bytesWritten;
    }
    await handle.truncate(last.start + rebuilt.length);
  } finally {
    await handle.close();
  }
}
