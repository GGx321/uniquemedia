import { m } from "../i18n";
import { detectMediaKind } from "./detectKind";
import { isBannerMoved } from "../core/bannerPlace";
import { MAX_BANNER_SIZE, MAX_BANNER_START_SEC, MIN_BANNER_SIZE } from "../core/limits";
import { findBannerBox } from "./bannerBox";
import { ffmpegFilters } from "./ffmpegExecutor";
import { FFMPEG, FFPROBE, runBinary } from "./ffmpegRun";
import { hevcExtraLayerKind } from "./hevcLayers";
import { parseFfprobeJson } from "./ffprobeJson";
import { sourceToBt709 } from "../core/colour";
import type { BannerKey, BannerOptions, MediaInfo, ResolvedBanner } from "../core/types";

/** Opens the file the way the app opens footage; the real one is the executor's. */
export type ProbeFn = (path: string) => Promise<MediaInfo>;

/** The file is a picture: told apart by its class, never by its text, which
 *  depends on the language. */
class NotAVideoError extends Error {}

// A second HEVC layer that the file does not call transparency (Apple's spatial
// video is one) gets its own text, which has to be true whichever it is.

/**
 * The banner a user chose, with what only its file can say: the probe and how
 * its backdrop is taken away. Refuses, in a sentence that says what to do,
 * anything the render could not honour — the numbers first, because they cost
 * nothing to check and say nothing about the file.
 */
export async function resolveBanner(opts: BannerOptions, probe: ProbeFn, signal?: AbortSignal): Promise<ResolvedBanner> {
  checkBannerOptions(opts);
  const { info, key } = await inspectBanner(opts.path, probe, signal);
  const resolved: ResolvedBanner = { path: opts.path, atSec: opts.atSec, volume: opts.volume, pauseVideo: opts.pauseVideo, info, key };
  if (opts.size !== undefined) resolved.size = opts.size;
  if (opts.at !== undefined) resolved.at = opts.at;
  // The card is looked for only when it matters: a banner that is neither
  // resized nor moved renders as it always did.
  if (isBannerMoved(opts)) resolved.box = await findBannerBox(opts.path, info, key, signal);
  return resolved;
}

/** The part of a banner request that needs no file: what a host can refuse as
 *  soon as the request arrives, whatever the files turn out to be. */
export function checkBannerOptions(opts: BannerOptions): void {
  if (typeof opts.path !== "string" || opts.path === "") throw new Error(m().engine.banner.chooseFile);
  if (typeof opts.atSec !== "number" || !Number.isFinite(opts.atSec) || opts.atSec < 0) {
    throw new Error(m().engine.banner.startNumber);
  }
  if (opts.atSec > MAX_BANNER_START_SEC) {
    throw new Error(m().engine.banner.startMax(MAX_BANNER_START_SEC));
  }
  if (typeof opts.volume !== "number" || !(opts.volume >= 0 && opts.volume <= 1)) {
    throw new Error(m().engine.banner.volumeRange);
  }
  if (typeof opts.pauseVideo !== "boolean") throw new Error(m().engine.banner.pauseMissing);
  if (opts.size !== undefined && !(typeof opts.size === "number" && opts.size >= MIN_BANNER_SIZE && opts.size <= MAX_BANNER_SIZE)) {
    throw new Error(m().engine.banner.sizeRange(MIN_BANNER_SIZE, MAX_BANNER_SIZE));
  }
  const at = opts.at;
  if (at !== undefined && at !== null && !(isFraction(at.x) && isFraction(at.y))) {
    throw new Error(m().engine.banner.positionRange);
  }
}

const isFraction = (n: unknown): boolean => typeof n === "number" && n >= 0 && n <= 1;

/**
 * What the file is: its probe and the way its backdrop is removed. This is the
 * part the pick step can run on its own, before the user has set a time.
 */
export async function inspectBanner(path: string, probe: ProbeFn, signal?: AbortSignal): Promise<{ info: MediaInfo; key: BannerKey }> {
  let info: MediaInfo;
  try {
    if ((await detectMediaKind(path, signal)) === "photo") throw new NotAVideoError(m().engine.banner.notAVideo);
    info = await probe(path);
  } catch (err) {
    if (err instanceof NotAVideoError) throw err;
    throw new Error(m().engine.banner.unreadable);
  }
  if (!Number.isFinite(info.durationSec) || info.durationSec <= 0) throw new Error(m().engine.banner.noDuration);
  return { info, key: await keyOf(path, info, signal) };
}

interface VideoFacts { codec: string; pixFmt: string; alphaMode: boolean }

/** Pixel formats that carry transparency: planar YUVA, GBRA, gray+alpha and the packed ones. */
const ALPHA_PIX_FMT = /^(yuva|gbrap|ya\d|rgba|bgra|argb|abgr)/;

async function videoFacts(path: string, signal?: AbortSignal): Promise<VideoFacts> {
  const raw = await runBinary(FFPROBE, ["-v", "quiet", "-print_format", "json", "-show_streams", "-select_streams", "v:0", path], signal);
  const video = parseFfprobeJson(raw.toString()).streams.find((s) => s.codecType === "video");
  return { codec: video?.codecName ?? "", pixFmt: video?.pixFmt ?? "", alphaMode: video?.alphaMode ?? false };
}

async function keyOf(path: string, info: MediaInfo, signal?: AbortSignal): Promise<BannerKey> {
  const facts = await videoFacts(path, signal);
  // ffmpeg decodes only the base layer of HEVC with alpha: the picture comes
  // out opaque black. Nothing in ffprobe's output says so, the file has to be
  // looked into.
  if (facts.codec === "hevc") {
    const layer = await hevcExtraLayerKind(path);
    if (layer !== null) throw new Error(layer === "alpha" ? m().engine.banner.hevcAlpha : m().engine.banner.hevcLayers);
  }
  // ffmpeg's own VP8/VP9 decoders drop the alpha plane that the file keeps
  // beside the picture; the libvpx ones read it.
  if (facts.alphaMode && facts.codec === "vp9") return { mode: "alpha", decoder: "libvpx-vp9" };
  if (facts.alphaMode && facts.codec === "vp8") return { mode: "alpha", decoder: "libvpx" };
  if (ALPHA_PIX_FMT.test(facts.pixFmt)) return { mode: "alpha", decoder: null };
  const colour = await backdropColour(path, info);
  return colour === null ? { mode: "opaque" } : { mode: "chroma", color: colour };
}

const GRID = 64;
/** Corners must agree within this on every channel to be one backdrop. */
const CORNER_SPREAD = 24;
const MIN_CHANNEL = 100;
const MIN_LEAD = 50;

/**
 * Where in the clip the backdrop is looked for, in order: the start, a moment
 * after it and the middle. A green-screen file often opens dark (one black
 * frame, a fade-in), and a backdrop that is not there yet at frame 0 is no
 * reason to lay the whole clip over the footage in green.
 */
function lookTimes(durationSec: number): number[] {
  const soon = Math.min(0.5, durationSec / 4);
  return [0, soon, durationSec / 2].filter((t, i, all) => all.indexOf(t) === i);
}

/**
 * The backdrop colour when the four corners of a frame are one flat, clearly
 * green or blue colour, taken from the first of a few frames that has it;
 * otherwise null.
 *
 * The colour is read the way the key reads it. The frame goes through the same
 * conversion to BT.709 the banner gets in the graph, and the YUV numbers are
 * turned to RGB with the BT.601 matrix because that is the matrix ffmpeg's
 * `chromakey` turns its colour argument to U and V with: the hex that comes
 * out compares equal to the frame's own chroma, whatever the file's tags say.
 */
async function backdropColour(path: string, info: MediaInfo): Promise<string | null> {
  const toBt709 = sourceToBt709(info, (await ffmpegFilters()).has("zscale"));
  const filters = [
    ...(toBt709 ? [toBt709] : []),
    `scale=${GRID}:${GRID}:flags=area:in_color_matrix=bt601:in_range=tv:out_range=pc`,
    "format=rgb24",
  ].join(",");
  for (const at of lookTimes(info.durationSec)) {
    const colour = await backdropAt(path, at, filters);
    if (colour !== null) return colour;
  }
  return null;
}

async function backdropAt(path: string, atSec: number, filters: string): Promise<string | null> {
  // The seek is on the input: a 4K file is not decoded up to the moment looked at.
  const rgb = await runBinary(FFMPEG, ["-v", "error", "-ss", atSec.toFixed(3), "-i", path, "-frames:v", "1", "-vf", filters, "-f", "rawvideo", "-"]);
  if (rgb.length < GRID * GRID * 3) return null;
  const last = GRID - 1;
  const corners = [[0, 0], [last, 0], [0, last], [last, last]].map(([x, y]) => {
    const at = (y * GRID + x) * 3;
    return [rgb[at], rgb[at + 1], rgb[at + 2]];
  });
  for (let c = 0; c < 3; c++) {
    const values = corners.map((p) => p[c]);
    if (Math.max(...values) - Math.min(...values) > CORNER_SPREAD) return null;
  }
  const [r, g, b] = [0, 1, 2].map((c) => Math.round(corners.reduce((sum, p) => sum + p[c], 0) / corners.length));
  const green = g >= MIN_CHANNEL && g - Math.max(r, b) >= MIN_LEAD;
  const blue = b >= MIN_CHANNEL && b - Math.max(r, g) >= MIN_LEAD;
  if (!green && !blue) return null;
  return `0x${[r, g, b].map((v) => v.toString(16).padStart(2, "0")).join("")}`;
}
