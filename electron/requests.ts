import { isLang, m, type Lang } from "../src/i18n";
import { checkBannerOptions } from "../src/node/banner";
import { resolveFrameDelay, resolveVideoVolume } from "../src/node/mediaRoute";
import {
  MAX_BANNER_SIZE, MAX_BANNER_START_SEC, MAX_BATCH_COPIES, MAX_COPIES, MAX_TEXT_PIXELS, MAX_TEXT_PNG_BYTES, MAX_TEXT_SIDE, MAX_TEXTS,
  MIN_BANNER_SIZE,
} from "../src/core/limits";
import { pngSize } from "../src/node/textFiles";
import { EDGE_MODES, EXPORT_FORMATS, FIRST_FRAME_MODES, FRAME_BACKDROPS, IDENTITY_MODES, TILT_AXES, WINDOW_IDENTITY_MODES } from "../src/core/types";
import type { BannerOptions, MetaOptions, StartOptions, TextRequest } from "../src/core/types";
import type { UniqueStartRequest } from "./ipc";

// What a renderer sends over IPC is whatever it sent: these read each request
// as the untrusted value it is and throw a sentence for the first thing wrong.

/** An own property of an IPC payload, or undefined: a payload naming
 *  `__proto__` must not reach the prototype chain. */
export function field(source: object, key: string): unknown {
  return Object.getOwnPropertyDescriptor(source, key)?.value;
}

/** The id the renderer gave its batch, or none: a payload that is not an object
 *  or has no usable id is refused by the parser on its own grounds. */
export function batchIdOf(req: unknown): string | undefined {
  if (typeof req !== "object" || req === null) return undefined;
  const id = field(req, "batchId");
  return typeof id === "string" && id !== "" && id.length <= 100 ? id : undefined;
}

function record(raw: unknown, what: string): object {
  if (typeof raw !== "object" || raw === null) throw new Error(m().host.request.object(what));
  return raw;
}

function numberIn(raw: unknown, label: string, min: number, max: number): number {
  if (typeof raw !== "number" || !Number.isFinite(raw) || raw < min || raw > max) {
    throw new Error(m().host.request.numberIn(label, min, max));
  }
  return raw;
}

function flag(raw: unknown, label: string): boolean | undefined {
  if (raw === undefined) return undefined;
  if (typeof raw !== "boolean") throw new Error(m().host.request.yesNo(label));
  return raw;
}

function oneOf<T extends string>(list: readonly T[], raw: unknown, label: string): T {
  const match = list.find((item) => item === raw);
  if (match === undefined) throw new Error(m().host.request.oneOf(label, list.join(", ")));
  return match;
}

/** The place of a banner as two own numbers, so nothing else of the payload
 *  travels on; their range is checked with the rest of the banner. */
function parseBannerPlace(raw: unknown): { x: number; y: number } | null | undefined {
  if (raw === undefined || raw === null) return raw;
  const x = typeof raw === "object" ? field(raw, "x") : undefined;
  const y = typeof raw === "object" ? field(raw, "y") : undefined;
  if (typeof x !== "number" || typeof y !== "number") throw new Error(m().engine.banner.positionRange);
  return { x, y };
}

function parseBanner(raw: unknown): BannerOptions | null {
  if (raw === undefined || raw === null) return null;
  const source = record(raw, m().host.request.fields.banner);
  const path = field(source, "path");
  const atSec = field(source, "atSec");
  const volume = field(source, "volume");
  const pauseVideo = field(source, "pauseVideo");
  if (typeof path !== "string" || typeof atSec !== "number" || typeof volume !== "number" || typeof pauseVideo !== "boolean") {
    throw new Error(m().host.request.bannerFields);
  }
  const size = field(source, "size");
  if (size !== undefined && typeof size !== "number") throw new Error(m().engine.banner.sizeRange(MIN_BANNER_SIZE, MAX_BANNER_SIZE));
  const at = parseBannerPlace(field(source, "at"));
  const banner: BannerOptions = { path, atSec, volume, pauseVideo, ...(size !== undefined ? { size } : {}), ...(at !== undefined ? { at } : {}) };
  checkBannerOptions(banner);
  return banner;
}

/** The picture of a caption: bytes within the limit that say they are a PNG,
 *  with sides and an area the engine will take. Only the header is read. */
function parseTextPicture(raw: unknown): Uint8Array {
  if (!(raw instanceof Uint8Array) || raw.byteLength > MAX_TEXT_PNG_BYTES) {
    throw new Error(m().host.request.textPng(MAX_TEXT_PNG_BYTES / (1024 * 1024)));
  }
  const size = pngSize(raw);
  if (!size) throw new Error(m().host.request.textPng(MAX_TEXT_PNG_BYTES / (1024 * 1024)));
  const side = (n: number): boolean => n >= 1 && n <= MAX_TEXT_SIDE;
  if (!side(size.w) || !side(size.h) || size.w * size.h > MAX_TEXT_PIXELS) {
    throw new Error(m().host.request.textPngSize(MAX_TEXT_SIDE, MAX_TEXT_PIXELS / 1e6));
  }
  return raw;
}

/** The captions of a batch, or none. Each is read as an untrusted value and
 *  rebuilt from its own fields. */
function parseTexts(raw: unknown): TextRequest[] | undefined {
  if (raw === undefined || raw === null) return undefined;
  if (!Array.isArray(raw)) throw new Error(m().host.request.textsList);
  if (raw.length > MAX_TEXTS) throw new Error(m().host.request.textsTooMany(MAX_TEXTS));
  const f = m().host.request.fields;
  const texts = raw.map((item): TextRequest => {
    const source = record(item, f.text);
    const png = parseTextPicture(field(source, "png"));
    const at = record(field(source, "at"), f.text);
    const fromSec = numberIn(field(source, "fromSec"), f.textStart, 0, MAX_BANNER_START_SEC);
    const end = field(source, "toSec");
    const toSec = end === null || end === undefined ? null : numberIn(end, f.textStop, 0, MAX_BANNER_START_SEC);
    if (toSec !== null && toSec <= fromSec) throw new Error(m().host.request.textEnd);
    return { png, at: { x: numberIn(field(at, "x"), f.textX, 0, 1), y: numberIn(field(at, "y"), f.textY, 0, 1) }, fromSec, toSec };
  });
  return texts.length > 0 ? texts : undefined;
}

/**
 * Reads the payload of a main-mode batch as the untrusted value it is, every
 * field of it, the options included. Throws a sentence for the first thing
 * wrong, which the caller reports as an error event.
 */
export function parseUniqueRequest(raw: unknown): Omit<UniqueStartRequest, "batchId"> {
  const source = record(raw, m().host.request.fields.request);
  const inputs = field(source, "inputs");
  if (!Array.isArray(inputs) || inputs.length === 0) throw new Error(m().engine.pickAtLeastOneFile);
  const paths: string[] = [];
  for (const input of inputs) {
    if (typeof input !== "string" || input === "") throw new Error(m().host.request.pathEmpty);
    paths.push(input);
  }
  const outDir = field(source, "outDir");
  if (typeof outDir !== "string" || outDir === "") throw new Error(m().host.request.noOutDir);
  const copies = field(source, "copies");
  if (typeof copies !== "number" || !Number.isInteger(copies) || copies < 1 || copies > MAX_COPIES) {
    throw new Error(m().host.request.copiesRange(MAX_COPIES));
  }
  if (paths.length * copies > MAX_BATCH_COPIES) {
    throw new Error(m().host.request.tooMany(paths.length * copies, MAX_BATCH_COPIES));
  }
  const o = field(source, "opts");
  if (typeof o !== "object" || o === null) throw new Error(m().host.request.noSettings);

  const get = (key: string) => field(o, key);
  const coverPath = get("coverPath");
  if (coverPath !== undefined && coverPath !== null && typeof coverPath !== "string") {
    throw new Error(m().host.request.coverPathText);
  }
  const firstFrame = get("firstFrame");
  const videoVolume = get("videoVolume");
  const frameDelaySec = get("frameDelaySec");
  const frameBackdrop = get("frameBackdrop");
  const distortionAxis = get("distortionAxis");
  const distortionStrength = get("distortionStrength");
  const f = m().host.request.fields;
  const allowMirror = flag(get("allowMirror"), f.mirror);
  if (allowMirror === undefined) throw new Error(m().host.request.yesNo(f.mirror));
  const opts: StartOptions = {
    strength: numberIn(get("strength"), f.strength, 0.01, 3),
    exportFormat: oneOf(EXPORT_FORMATS, get("exportFormat"), f.format),
    allowMirror,
    targetDistance: numberIn(get("targetDistance"), f.distance, 0, 256),
    identity: oneOf(IDENTITY_MODES, get("identity"), f.identity),
    edgeMode: oneOf(EDGE_MODES, get("edgeMode"), f.edges),
    capcutMark: flag(get("capcutMark"), f.capcut),
    uniquify: flag(get("uniquify"), f.uniquify),
    keepTrendAudio: flag(get("keepTrendAudio"), f.trendAudio),
    frame: flag(get("frame"), f.frame),
    distortion: flag(get("distortion"), f.distortion),
    banner: parseBanner(get("banner")),
    coverPath: coverPath ?? null,
    ...(firstFrame !== undefined ? { firstFrame: oneOf(FIRST_FRAME_MODES, firstFrame, f.firstFrame) } : {}),
    ...(frameBackdrop !== undefined ? { frameBackdrop: oneOf(FRAME_BACKDROPS, frameBackdrop, f.frameBackdrop) } : {}),
    ...(distortionAxis !== undefined ? { distortionAxis: oneOf(TILT_AXES, distortionAxis, f.axis) } : {}),
    ...(distortionStrength !== undefined ? { distortionStrength: numberIn(distortionStrength, f.distortionStrength, 0, 1) } : {}),
  };
  if (videoVolume !== undefined) opts.videoVolume = resolveVideoVolume(videoVolume);
  if (frameDelaySec !== undefined) opts.frameDelaySec = resolveFrameDelay(frameDelaySec);
  const texts = parseTexts(field(source, "texts"));
  return { inputs: paths, opts, copies, outDir, ...(texts ? { texts } : {}) };
}

/** The language the window asked the host to speak. */
export function parseLang(raw: unknown): Lang {
  if (!isLang(raw)) throw new Error("Language: expected one of en, ru.");
  return raw;
}

/**
 * Reads the payload of a metadata batch as the untrusted value it is: the
 * renderer is a separate process and an IPC argument is whatever it sent.
 * Throws a sentence for the first thing wrong, which the caller reports.
 */
export function parseMetaRequest(raw: unknown): { inputs: string[]; opts: MetaOptions; outDir: string } {
  if (typeof raw !== "object" || raw === null) throw new Error("Metadata batch: the request is not an object.");
  const inputs = field(raw, "inputs");
  const opts = field(raw, "opts");
  const outDir = field(raw, "outDir");
  if (!Array.isArray(inputs) || inputs.length === 0) {
    throw new Error("Metadata batch: pick at least one file.");
  }
  const paths: string[] = [];
  for (const input of inputs) {
    if (typeof input !== "string" || input === "") throw new Error("Metadata batch: a file path is empty.");
    paths.push(input);
  }
  if (typeof outDir !== "string" || outDir === "") throw new Error("Metadata batch: no output folder.");
  if (typeof opts !== "object" || opts === null) throw new Error("Metadata batch: the options are missing.");
  const identity = oneOf(WINDOW_IDENTITY_MODES, field(opts, "identity"), m().host.request.fields.identity);
  const capcutMark = field(opts, "capcutMark");
  if (capcutMark !== undefined && typeof capcutMark !== "boolean") {
    throw new Error("Metadata batch: capcutMark must be true or false.");
  }
  return {
    inputs: paths,
    opts: { identity, capcutMark: capcutMark ?? false },
    outDir,
  };
}
