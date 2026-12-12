import { test, expect, beforeAll, afterAll } from "bun:test";
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, writeFileSync, copyFileSync, appendFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import ffmpegPath from "ffmpeg-static";
import ffprobeStatic from "ffprobe-static";
import { matchAppleMoovLayout } from "./movSignature";

/**
 * `matchAppleMoovLayout` rebuilds a trailing `moov` into the layout of a real
 * Apple/CapCut export. The fixtures are real ffmpeg MOVs (moov last, no
 * faststart), and every assertion parses boxes with a walker of its own so the
 * production walker is not its own judge.
 */

const FFPROBE = ffprobeStatic.path.replace("app.asar", "app.asar.unpacked");
const ARTWORK = JSON.stringify({ data: { videoId: "abc", os: "mac" }, source_type: "vicut" });

interface Box {
  type: string;
  start: number;
  body: number;
  end: number;
}

/** Boxes laid end to end in `bytes[from, to)`. */
function boxesIn(bytes: Buffer, from: number, to: number): Box[] {
  const out: Box[] = [];
  for (let at = from; at + 8 <= to; ) {
    const size = bytes.readUInt32BE(at);
    if (size < 8) throw new Error(`bad box size ${size} at ${at}`);
    out.push({ type: bytes.toString("latin1", at + 4, at + 8), start: at, body: at + 8, end: at + size });
    at += size;
  }
  return out;
}

/** Payload bytes that precede the children of the containers that have them. */
const PREFIX: Record<string, number> = { stsd: 8, dref: 8, avc1: 78 };
const kids = (bytes: Buffer, b: Box): Box[] => boxesIn(bytes, b.body + (PREFIX[b.type] ?? 0), b.end);
const child = (bytes: Buffer, b: Box, type: string): Box | undefined => kids(bytes, b).find((k) => k.type === type);
function at(bytes: Buffer, from: Box, ...path: string[]): Box | undefined {
  let cur: Box | undefined = from;
  for (const t of path) cur = cur && child(bytes, cur, t);
  return cur;
}

const top = (bytes: Buffer): Box[] => boxesIn(bytes, 0, bytes.length);
const moovOf = (bytes: Buffer): Box => {
  const m = top(bytes).find((b) => b.type === "moov");
  if (!m) throw new Error("no moov");
  return m;
};
function trakOf(bytes: Buffer, subtype: "vide" | "soun"): Box {
  const t = kids(bytes, moovOf(bytes)).find((k) => {
    const h = k.type === "trak" ? at(bytes, k, "mdia", "hdlr") : undefined;
    return h !== undefined && bytes.toString("latin1", h.body + 8, h.body + 12) === subtype;
  });
  if (!t) throw new Error(`no ${subtype} trak`);
  return t;
}
const sha = (b: Buffer): string => createHash("sha256").update(b).digest("hex");

function ffmpeg(args: string[]): void {
  const r = spawnSync(ffmpegPath as string, ["-y", "-v", "error", ...args], { encoding: "utf8" });
  if (r.status !== 0) throw new Error(`ffmpeg failed: ${r.stderr}`);
}

/** A 1 s MOV with audio; `moov` is last unless `faststart`. `sar` sets the pixel aspect. */
function makeMov(path: string, opts: { faststart?: boolean; sar?: string } = {}): void {
  ffmpeg([
    "-f", "lavfi", "-i", "testsrc=duration=1:size=320x240:rate=15",
    "-f", "lavfi", "-i", "sine=frequency=440:duration=1",
    "-vf", `setsar=${opts.sar ?? "1"}`,
    "-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "aac", "-shortest",
    ...(opts.faststart ? ["-movflags", "+faststart"] : []),
    "-f", "mov", path,
  ]);
}

function probe(path: string): { frames: string; duration: string } {
  const r = spawnSync(
    FFPROBE,
    ["-v", "error", "-select_streams", "v:0", "-show_entries", "stream=nb_frames,duration", "-of", "json", path],
    { encoding: "utf8" }
  );
  expect(r.status).toBe(0);
  const parsed: { streams: { nb_frames: string; duration: string }[] } = JSON.parse(r.stdout);
  return { frames: parsed.streams[0].nb_frames, duration: parsed.streams[0].duration };
}

function decodes(path: string): boolean {
  return spawnSync(ffmpegPath as string, ["-v", "error", "-i", path, "-f", "null", "-"], { encoding: "utf8" }).stderr === "";
}

let dir: string;
let original: string;
let before: Buffer;
let after: Buffer;
let afterPath: string;
let withArtwork: Buffer;
let withArtworkPath: string;

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "uniq-applelayout-"));
  original = join(dir, "orig.mov");
  makeMov(original);
  before = readFileSync(original);

  afterPath = join(dir, "plain.mov");
  copyFileSync(original, afterPath);
  await matchAppleMoovLayout(afterPath);
  after = readFileSync(afterPath);

  withArtworkPath = join(dir, "art.mov");
  copyFileSync(original, withArtworkPath);
  await matchAppleMoovLayout(withArtworkPath, ARTWORK);
  withArtwork = readFileSync(withArtworkPath);
}, 60_000);

afterAll(() => {
  rmSync(dir, { recursive: true, force: true });
});

test("fixture is an ffmpeg MOV with moov last that still has the muxer's url handler and a pasp", () => {
  expect(top(before).at(-1)?.type).toBe("moov");
  const dhlr = at(before, trakOf(before, "vide"), "mdia", "minf", "hdlr");
  expect(dhlr && before.toString("latin1", dhlr.body + 8, dhlr.body + 12)).toBe("url ");
  expect(at(before, trakOf(before, "vide"), "mdia", "minf", "stbl", "stsd", "avc1", "pasp")).toBeDefined();
});

test("every data handler becomes alis / appl / Pascal 'Core Media Data Handler' with nothing after the name", () => {
  for (const sub of ["vide", "soun"] as const) {
    const h = at(after, trakOf(after, sub), "mdia", "minf", "hdlr");
    if (!h) throw new Error("no data handler");
    expect(after.toString("latin1", h.body + 4, h.body + 8)).toBe("dhlr");
    expect(after.toString("latin1", h.body + 8, h.body + 12)).toBe("alis");
    expect(after.toString("latin1", h.body + 12, h.body + 16)).toBe("appl");
    const name = after.subarray(h.body + 24, h.end);
    expect(name[0]).toBe(0x17);
    expect(name.toString("latin1", 1)).toBe("Core Media Data Handler");
  }
});

test("media handlers in mdia are left as they were", () => {
  const was = at(before, trakOf(before, "vide"), "mdia", "hdlr");
  const now = at(after, trakOf(after, "vide"), "mdia", "hdlr");
  expect(now && after.subarray(now.start, now.end)).toEqual(was && before.subarray(was.start, was.end));
});

test("the self-contained url dref entry becomes alis with flags 1 and size 12", () => {
  for (const sub of ["vide", "soun"] as const) {
    const dref = at(after, trakOf(after, sub), "mdia", "minf", "dinf", "dref");
    if (!dref) throw new Error("no dref");
    const entries = kids(after, dref);
    expect(entries.map((e) => e.type)).toEqual(["alis"]);
    expect(entries[0].end - entries[0].start).toBe(12);
    expect(after.readUInt32BE(entries[0].body)).toBe(1);
  }
});

test("both tracks get tkhd flags 0x00000F and the audio alternate group is 0", () => {
  for (const sub of ["vide", "soun"] as const) {
    const tkhd = at(after, trakOf(after, sub), "tkhd");
    if (!tkhd) throw new Error("no tkhd");
    expect(after.readUInt32BE(tkhd.body) & 0xffffff).toBe(0x00000f);
    expect(after.readUInt16BE(tkhd.body + 34)).toBe(0); // version 0: alternate_group
  }
  const was = at(before, trakOf(before, "soun"), "tkhd");
  expect(was && before.readUInt16BE(was.body + 34)).not.toBe(0); // the muxer's audio group 1
});

test("the video trak gets tapt = clef, prof, enof (20 bytes each, the tkhd size as 16.16) right after tkhd", () => {
  const trak = trakOf(after, "vide");
  expect(kids(after, trak).map((k) => k.type).slice(0, 3)).toEqual(["tkhd", "tapt", "edts"]);
  const tkhd = at(after, trak, "tkhd");
  const tapt = at(after, trak, "tapt");
  if (!tkhd || !tapt) throw new Error("missing tkhd/tapt");
  const parts = kids(after, tapt);
  expect(parts.map((p) => p.type)).toEqual(["clef", "prof", "enof"]);
  for (const p of parts) {
    expect(p.end - p.start).toBe(20);
    expect(after.readUInt32BE(p.body)).toBe(0);
    expect(after.readUInt32BE(p.body + 4)).toBe(320 * 65536);
    expect(after.readUInt32BE(p.body + 8)).toBe(240 * 65536);
    expect(after.readUInt32BE(p.body + 4)).toBe(after.readUInt32BE(tkhd.body + 76));
  }
  expect(at(after, trakOf(after, "soun"), "tapt")).toBeUndefined();
});

test("a square pasp is removed from avc1 and the other avc1 children stay", () => {
  const avc1 = at(after, trakOf(after, "vide"), "mdia", "minf", "stbl", "stsd", "avc1");
  if (!avc1) throw new Error("no avc1");
  const types = kids(after, avc1).map((k) => k.type);
  expect(types).not.toContain("pasp");
  expect(types).toContain("avcC");
});

test("stbl children are in Apple's order, other children after the known ones", () => {
  const order = ["stsd", "sgpd", "sbgp", "stts", "ctts", "cslg", "stss", "sdtp", "stsc", "stsz", "stz2", "stco", "co64"];
  for (const sub of ["vide", "soun"] as const) {
    const stbl = at(after, trakOf(after, sub), "mdia", "minf", "stbl");
    if (!stbl) throw new Error("no stbl");
    const types = kids(after, stbl).map((k) => k.type);
    expect(types).toEqual([...types].sort((a, b) => order.indexOf(a) - order.indexOf(b)));
  }
  const audio = kids(after, at(after, trakOf(after, "soun"), "mdia", "minf", "stbl") as Box).map((k) => k.type);
  expect(audio.slice(0, 3)).toEqual(["stsd", "sgpd", "sbgp"]);
  const video = kids(after, at(after, trakOf(after, "vide"), "mdia", "minf", "stbl") as Box).map((k) => k.type);
  expect(video.indexOf("stss")).toBeLessThan(video.indexOf("stsc"));
  expect(video.indexOf("ctts")).toBeLessThan(video.indexOf("stss"));
});

test("every byte before moov is unchanged and the file still ends in moov", () => {
  const start = moovOf(before).start;
  expect(moovOf(after).start).toBe(start);
  expect(sha(after.subarray(0, start))).toBe(sha(before.subarray(0, start)));
  expect(top(after).at(-1)?.type).toBe("moov");
  expect(moovOf(after).end).toBe(after.length);
});

test("ffprobe reads the same frame count and duration and the file decodes without error", () => {
  expect(probe(afterPath)).toEqual(probe(original));
  expect(decodes(afterPath)).toBe(true);
});

test("a second run leaves the file byte-identical, with and without the artwork", async () => {
  await matchAppleMoovLayout(afterPath);
  expect(sha(readFileSync(afterPath))).toBe(sha(after));
  await matchAppleMoovLayout(withArtworkPath, ARTWORK);
  expect(sha(readFileSync(withArtworkPath))).toBe(sha(withArtwork));
});

test("without artwork no meta box is added", () => {
  expect(kids(after, moovOf(after)).map((k) => k.type)).not.toContain("meta");
});

test("with artwork the moov ends in a meta of hdlr(34, mdta), keys and ilst laid out as the reference", () => {
  const moov = moovOf(withArtwork);
  const last = kids(withArtwork, moov).at(-1);
  if (!last) throw new Error("empty moov");
  expect(last.type).toBe("meta");
  const parts = boxesIn(withArtwork, last.body, last.end);
  expect(parts.map((p) => p.type)).toEqual(["hdlr", "keys", "ilst"]);
  const [hdlr, keys, ilst] = parts;
  expect(hdlr.end - hdlr.start).toBe(34);
  expect(withArtwork.subarray(hdlr.body, hdlr.end)).toEqual(
    Buffer.concat([Buffer.alloc(8), Buffer.from("mdta"), Buffer.alloc(12), Buffer.alloc(2)])
  );
  expect(withArtwork.subarray(keys.body, keys.end)).toEqual(
    Buffer.concat([
      Buffer.from([0, 0, 0, 0, 0, 0, 0, 1, 0, 0, 0, 35]),
      Buffer.from("mdtacom.apple.quicktime.artwork"),
    ])
  );
  const item = boxesIn(withArtwork, ilst.body, ilst.end);
  expect(item).toHaveLength(1);
  expect(withArtwork.readUInt32BE(item[0].start + 4)).toBe(1); // key index, not a fourcc
  const data = boxesIn(withArtwork, item[0].body, item[0].end);
  expect(data.map((d) => d.type)).toEqual(["data"]);
  expect(withArtwork.readUInt32BE(data[0].body)).toBe(1); // UTF-8
  expect(withArtwork.readUInt32BE(data[0].body + 4)).toBe(0); // locale
  expect(withArtwork.toString("utf8", data[0].body + 8, data[0].end)).toBe(ARTWORK);
});

test("a meta from an earlier run is replaced by the new one, not duplicated", async () => {
  const path = join(dir, "replace.mov");
  copyFileSync(withArtworkPath, path);
  await matchAppleMoovLayout(path, JSON.stringify({ data: { videoId: "second" } }));
  const bytes = readFileSync(path);
  const metas = kids(bytes, moovOf(bytes)).filter((k) => k.type === "meta");
  expect(metas).toHaveLength(1);
  // The new JSON is shorter, so the moov shrinks and the file must be cut to its new end.
  const moov = moovOf(bytes);
  expect(moov.end).toBe(bytes.length);
  expect(bytes.length).toBeLessThan(withArtwork.length);
  // Look inside the moov only: the old string must not survive as a stale tail or elsewhere in it.
  const moovBytes = bytes.subarray(moov.start, moov.end);
  expect(moovBytes.includes("second")).toBe(true);
  expect(moovBytes.includes("abc")).toBe(false);
});

test("an existing meta is left alone when no artwork is passed", async () => {
  const path = join(dir, "keep.mov");
  copyFileSync(withArtworkPath, path);
  await matchAppleMoovLayout(path);
  expect(sha(readFileSync(path))).toBe(sha(withArtwork));
});

test("a non-square pasp is kept and the muxer's own tapt is not replaced", async () => {
  const path = join(dir, "wide.mov");
  makeMov(path, { sar: "2/1" });
  const was = readFileSync(path);
  const muxerTapt = at(was, trakOf(was, "vide"), "tapt"); // ffmpeg writes one itself for a non-square pixel
  if (!muxerTapt) throw new Error("fixture has no tapt");
  await matchAppleMoovLayout(path);
  const bytes = readFileSync(path);
  const trak = trakOf(bytes, "vide");
  expect(kids(bytes, trak).filter((k) => k.type === "tapt")).toHaveLength(1);
  const tapt = at(bytes, trak, "tapt");
  expect(tapt && bytes.subarray(tapt.start, tapt.end)).toEqual(was.subarray(muxerTapt.start, muxerTapt.end));
  const pasp = at(bytes, trak, "mdia", "minf", "stbl", "stsd", "avc1", "pasp");
  if (!pasp) throw new Error("pasp was removed");
  expect([bytes.readUInt32BE(pasp.body), bytes.readUInt32BE(pasp.body + 4)]).toEqual([2, 1]);
});

// ── a write the disk cuts short ──────────────────────────────────────────

// `ulimit -f` does not exist on Windows, where there is no bash to run it either.
test.skipIf(process.platform === "win32")("a moov write cut short by the file size limit rejects instead of reporting a clean copy", () => {
  const path = join(dir, "short.mov");
  // The cap must cut the growing write short on both OSes (macOS limits only a write that grows the file;
  // Linux also limits a write past the limit inside an existing file). So the file is padded with a `free`
  // box before the moov (chunk offsets all point before it, so they stay valid) until it ends just under a
  // ulimit block boundary. The cap is then a little above the current end and well below the rebuilt end:
  // the first run's growing write (tapt, longer handler names) is cut short.
  const BLOCK = 1024; // bash's `ulimit -f` counts 1024-byte blocks on macOS and Linux (dash and bash run as `sh` count 512)
  const growth = after.length - before.length;
  expect(growth).toBeGreaterThan(8);
  const moovStart = moovOf(before).start;
  const pad = 8 + ((((BLOCK - Math.floor(growth / 2) - (before.length + 8)) % BLOCK) + BLOCK) % BLOCK);
  const free = Buffer.alloc(pad);
  free.writeUInt32BE(pad, 0);
  free.write("free", 4, "latin1");
  const padded = Buffer.concat([before.subarray(0, moovStart), free, before.subarray(moovStart)]);
  writeFileSync(path, padded);
  const capBlocks = Math.ceil(padded.length / BLOCK);
  expect(capBlocks * BLOCK).toBeGreaterThanOrEqual(padded.length);
  expect(capBlocks * BLOCK).toBeLessThan(padded.length + growth);
  // XFSZ is ignored so the write returns a short count or EFBIG instead of killing the process; it runs in a
  // child because the limit is per process.
  const script = `import { matchAppleMoovLayout } from ${JSON.stringify(join(import.meta.dir, "movSignature"))};
    try { await matchAppleMoovLayout(${JSON.stringify(path)}); console.log("RESOLVED"); }
    catch (e) { console.log("REJECTED:" + (e instanceof Error ? e.message : String(e))); }`;
  const run = spawnSync("bash", ["-c", `trap '' XFSZ; ulimit -f ${capBlocks}; exec "$0" -e "$1"`, process.execPath, script], {
    encoding: "utf8",
    timeout: 30_000,
  });
  // The completing loop's next write hits EFBIG (or, where the OS returns 0 bytes, our own "short write" error).
  expect(run.stdout).toMatch(/^REJECTED:/);
  // The failure must surface at the write that was cut short, not later at the truncate that follows it.
  expect(run.stdout).toMatch(/write/);
  expect(run.stdout).not.toMatch(/truncate/);
  expect(sha(readFileSync(path))).not.toBe(sha(padded)); // sanity: the child really started writing
});

// ── refusals: the file is left byte for byte as it was ────────────────────

async function refuses(path: string, reason: RegExp): Promise<void> {
  const was = sha(readFileSync(path));
  await expect(matchAppleMoovLayout(path, ARTWORK)).rejects.toThrow(reason);
  expect(sha(readFileSync(path))).toBe(was);
}

test("refuses a faststart MOV whose moov is not last", async () => {
  const path = join(dir, "faststart.mov");
  makeMov(path, { faststart: true });
  expect(top(readFileSync(path)).at(-1)?.type).not.toBe("moov");
  await refuses(path, /not the last box/);
});

test("refuses a file with a box after moov", async () => {
  const path = join(dir, "trailing.mov");
  copyFileSync(original, path);
  appendFileSync(path, Buffer.concat([Buffer.from([0, 0, 0, 16]), Buffer.from("free"), Buffer.alloc(8)]));
  await refuses(path, /not the last box/);
});

test("refuses a file that does not start with ftyp", async () => {
  const path = join(dir, "noftyp.mov");
  const bytes = Buffer.from(before);
  bytes.write("fxyp", 4, "latin1");
  writeFileSync(path, bytes);
  await refuses(path, /ftyp/);
});

test("refuses a moov holding a box with the size-0 'to end of file' form", async () => {
  const path = join(dir, "size0.mov");
  const bytes = Buffer.from(before);
  const mvhd = kids(bytes, moovOf(bytes)).find((k) => k.type === "mvhd");
  if (!mvhd) throw new Error("no mvhd");
  bytes.writeUInt32BE(0, mvhd.start);
  writeFileSync(path, bytes);
  await refuses(path, /to-end-of-file/);
});

test("refuses a moov holding a box with a 64-bit size", async () => {
  const path = join(dir, "size1.mov");
  const bytes = Buffer.from(before);
  const mvhd = kids(bytes, moovOf(bytes)).find((k) => k.type === "mvhd");
  if (!mvhd) throw new Error("no mvhd");
  bytes.writeUInt32BE(1, mvhd.start);
  writeFileSync(path, bytes);
  await refuses(path, /64-bit/);
});

test("refuses a chunk offset that points into or past the moov", async () => {
  const path = join(dir, "badstco.mov");
  const bytes = Buffer.from(before);
  const stco = at(bytes, trakOf(bytes, "vide"), "mdia", "minf", "stbl", "stco");
  if (!stco) throw new Error("no stco");
  bytes.writeUInt32BE(moovOf(bytes).start, stco.body + 8);
  writeFileSync(path, bytes);
  await refuses(path, /points into or past/);
});

test("refuses a tkhd of an unknown version", async () => {
  const path = join(dir, "tkhdv2.mov");
  const bytes = Buffer.from(before);
  const tkhd = at(bytes, trakOf(bytes, "vide"), "tkhd");
  if (!tkhd) throw new Error("no tkhd");
  bytes[tkhd.body] = 2;
  writeFileSync(path, bytes);
  await refuses(path, /unknown version/);
});

test("refuses a url dref entry that carries a location string", async () => {
  const path = join(dir, "urlloc.mov");
  const bytes = Buffer.from(before);
  const dref = at(bytes, trakOf(bytes, "vide"), "mdia", "minf", "dinf", "dref");
  if (!dref) throw new Error("no dref");
  // Grow the entry to 13 bytes (a one-byte location) and the dref and the file with it.
  const entry = kids(bytes, dref)[0];
  const grown = Buffer.concat([bytes.subarray(0, entry.end), Buffer.from([0x78]), bytes.subarray(entry.end)]);
  grown.writeUInt32BE(13, entry.start);
  // Sizes of every ancestor of the entry grow by one; chunk offsets are all before moov, so none move.
  const bump = (b: Box): void => {
    grown.writeUInt32BE(grown.readUInt32BE(b.start) + 1, b.start);
  };
  const moov = moovOf(bytes);
  const trak = trakOf(bytes, "vide");
  const mdia = at(bytes, trak, "mdia");
  const minf = at(bytes, trak, "mdia", "minf");
  const dinf = at(bytes, trak, "mdia", "minf", "dinf");
  for (const b of [dref, dinf, minf, mdia, trak, moov]) if (b) bump(b);
  writeFileSync(path, grown);
  expect(moovOf(grown).end).toBe(grown.length); // the doctored file is still well-formed
  await refuses(path, /location/);
});
