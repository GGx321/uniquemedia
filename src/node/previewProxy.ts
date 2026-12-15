import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { bannerKeyFilter } from "../core/bannerKey";
import { sourceToBt709 } from "../core/colour";
import { ffmpegFilters } from "./ffmpegExecutor";
import { FFMPEG, runBinary } from "./ffmpegRun";
import type { MediaInfo, ResolvedBanner } from "../core/types";

/**
 * What the live preview plays. A browser cannot be relied on for HEVC, ProRes,
 * MKV, HDR or 4K, so the app plays small copies it makes itself: a few seconds
 * of work once per file, then scrubbing and settings changes are instant.
 */
export interface Proxy {
  bytes: Uint8Array;
  /** The size of the picture in pixels. */
  width: number;
  height: number;
}

const LONG_SIDE = 960;
const MAX_FPS = 30;

/**
 * The picture's rate follows the clip's length: a short clip is soft at 450
 * kbit/s, so it gets up to 2500, and the file as a whole is held to about 40 MB
 * (sound included), which is what the longest accepted clip, ten minutes, needs
 * about 450 for.
 */
const SOURCE_MAX_KBPS = 2500;
const SOURCE_MIN_KBPS = 200;
const SOURCE_BUDGET_KBIT = 40 * 8 * 1000;
const SOURCE_AUDIO_KBPS = 48;
const SOURCE_AUDIO_BITRATE = `${SOURCE_AUDIO_KBPS}k`;

export function sourceMaxrateKbps(durationSec: number): number {
  const fits = Math.floor(SOURCE_BUDGET_KBIT / Math.max(1, durationSec)) - SOURCE_AUDIO_KBPS;
  return Math.min(SOURCE_MAX_KBPS, Math.max(SOURCE_MIN_KBPS, fits));
}
/** A keyframe about every half second, so a click on the timeline lands close. */
const SOURCE_GOP = 15;

/** Fits the long side into 960 without enlarging, and keeps both sides even
 *  (yuv420 needs it): an odd size loses its last pixel row, never gains one. */
function proxySize(info: MediaInfo): { width: number; height: number } {
  const scale = Math.min(1, LONG_SIDE / Math.max(info.width, info.height));
  const even = (n: number) => Math.max(2, 2 * Math.floor(n / 2));
  return { width: even(info.width * scale), height: even(info.height * scale) };
}

/** `fps=30` only for what is above it; a slower clip keeps its own rate. */
const capFps = (info: MediaInfo): string[] => (info.fps !== undefined && info.fps > MAX_FPS ? [`fps=${MAX_FPS}`] : []);

async function toBt709(info: MediaInfo): Promise<string[]> {
  const chain = sourceToBt709(info, (await ffmpegFilters()).has("zscale"));
  return chain ? [chain] : [];
}

/**
 * Runs `build` with the path of a temp folder of its own and removes the folder
 * whatever happens, including a stop that kills ffmpeg half-way.
 */
async function withTempDir<T>(build: (dir: string) => Promise<T>): Promise<T> {
  const dir = await mkdtemp(join(tmpdir(), "unique-proxy-"));
  try {
    return await build(dir);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

/**
 * The footage as the preview plays it: H.264 in an MP4, BT.709, at most 960
 * pixels on the long side and 30 fps, with AAC sound if the clip has any.
 */
export async function renderSourceProxy(input: string, info: MediaInfo, signal?: AbortSignal): Promise<Proxy> {
  const { width, height } = proxySize(info);
  const maxrate = sourceMaxrateKbps(info.durationSec);
  // Shrunk first, converted after: the conversion (tone-mapping for HDR) then
  // works on a fraction of the pixels.
  const filters = [...capFps(info), `scale=${width}:${height}:flags=bilinear`, ...(await toBt709(info)), "format=yuv420p"];
  return withTempDir(async (dir) => {
    const output = join(dir, "source.mp4");
    await runBinary(
      FFMPEG,
      [
        "-v", "error", "-y", "-i", input,
        "-map", "0:v:0", ...(info.hasAudio ? ["-map", "0:a:0?"] : []), "-sn", "-dn",
        "-vf", filters.join(","),
        "-c:v", "libx264", "-preset", "veryfast", "-crf", "28", "-maxrate", `${maxrate}k`, "-bufsize", `${2 * maxrate}k`,
        "-g", String(SOURCE_GOP), "-pix_fmt", "yuv420p",
        "-colorspace", "bt709", "-color_primaries", "bt709", "-color_trc", "bt709", "-color_range", "tv",
        ...(info.hasAudio ? ["-c:a", "aac", "-b:a", SOURCE_AUDIO_BITRATE, "-ac", "2"] : ["-an"]),
        "-movflags", "+faststart",
        output,
      ],
      signal
    );
    return { bytes: new Uint8Array(await readFile(output)), width, height };
  });
}

/**
 * The banner as the preview lays it over the footage: VP9 in a WebM WITH an
 * alpha plane, its backdrop already removed by the key the copy uses, so the
 * player only has to composite. Realtime settings: it is made while the user
 * waits, and it is only looked at.
 */
export async function renderBannerProxy(banner: ResolvedBanner, signal?: AbortSignal): Promise<Proxy> {
  const { info, key } = banner;
  const { width, height } = proxySize(info);
  const keyFilter = bannerKeyFilter(key);
  const convert = await toBt709(info);
  const head = [...capFps(info), `scale=${width}:${height}:flags=bilinear`];
  // The conversion ends in a format with no alpha, so an alpha file's plane is
  // set aside and put back after it.
  const graph =
    key.mode === "alpha" && convert.length > 0
      ? `[0:v:0]${[...head, "format=yuva420p"].join(",")},split[c][a];` +
        `[c]${[...convert, "format=yuv420p"].join(",")}[c2];[a]alphaextract[a2];[c2][a2]alphamerge,format=yuva420p[v]`
      : // The key reads the chroma of a 4:2:0 frame.
        `[0:v:0]${[...head, ...convert, ...(keyFilter ? ["format=yuv420p", keyFilter] : []), "format=yuva420p"].join(",")}[v]`;
  const decoder = key.mode === "alpha" && key.decoder ? ["-c:v", key.decoder] : [];
  return withTempDir(async (dir) => {
    const output = join(dir, "banner.webm");
    await runBinary(
      FFMPEG,
      [
        "-v", "error", "-y", ...decoder, "-i", banner.path,
        "-filter_complex", graph, "-map", "[v]", ...(info.hasAudio ? ["-map", "0:a:0?"] : []), "-sn", "-dn",
        "-c:v", "libvpx-vp9", "-pix_fmt", "yuva420p", "-auto-alt-ref", "0",
        "-b:v", "1M", "-crf", "34", "-deadline", "realtime", "-cpu-used", "8", "-row-mt", "1", "-g", "30",
        ...(info.hasAudio ? ["-c:a", "libopus", "-b:a", "48k"] : ["-an"]),
        output,
      ],
      signal
    );
    return { bytes: new Uint8Array(await readFile(output)), width, height };
  });
}
