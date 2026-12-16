import { spawn } from "node:child_process";
import { MediaFileError } from "./mediaFileError";
import { rmSync, statSync } from "node:fs";
import { rename, rm } from "node:fs/promises";
import { buildArgs, maxCopyBytes, type VideoEncoder } from "../core/filterGraph";
import { sourceToBt709 } from "../core/colour";
import { audioLagSec, copyLengthSec, footageSec } from "../core/timeline";
import { FFMPEG, FFPROBE, runBinary } from "./ffmpegRun";
import { parseFfprobeJson, type ProbeResult } from "./ffprobeJson";
import type { RenderExecutor } from "../core/executor";
import type { IdentityMode, MediaInfo, Recipe } from "../core/types";
import type { DeviceProfile } from "../core/deviceProfile";
import { parseProgressFraction } from "./ffmpegProgress";
import { capcutArtworkJson, capcutVideoId } from "./capcutMark";
import { markAppleContainer, matchAppleMoovLayout, scrubMovSignature, stampMovCreationTimes } from "./movSignature";

/**
 * Turns a parsed ffprobe payload into the `MediaInfo` the video pipeline runs
 * on, or says which file it could not make sense of.
 *
 * Separate from `probe` because it is the half worth testing: the shapes that
 * hurt (no streams, a truncated payload, a stream with no dimensions, a "N/A"
 * duration) are exactly the ones a spawned ffprobe will not produce on demand.
 * It reads a `ProbeResult` rather than raw JSON, so nothing here has to assume
 * a shape — that job belongs to `parseFfprobeJson`, and it does it defensively.
 *
 * `durationSec` comes from the format block alone, NOT from `longestDuration`.
 * The frame sampler places its PDQ probes at fractions of this number, so
 * taking the longest stream instead would move every sample point and shift the
 * verification metric of footage whose bytes have not changed.
 */
export function videoInfoFromProbe(probe: ProbeResult, input: string): MediaInfo {
  const video = probe.streams.find((s) => s.codecType === "video");
  if (!video || video.width === null || video.height === null) {
    throw new MediaFileError("no-video", `Cannot probe ${input}: no video stream with usable dimensions.`);
  }
  const audio = probe.streams.find((s) => s.codecType === "audio");
  const durationSec = probe.formatDurationSec ?? 0;
  const pictureSec = video.durationSec ?? video.tagDurationSec;
  // ffmpeg turns a clip with a rotation upright when it decodes it, so the
  // frames every filter sees have the display's sides, not the coded ones.
  const lag = audio ? audioLagSec(video.startSec, audio.startSec) : undefined;
  const turned = video.rotation === 90 || video.rotation === 270;
  return {
    kind: "video",
    durationSec,
    // Only a picture that ends before the container does is worth stating;
    // one that matches it is what `durationSec` already says.
    ...(pictureSec !== null && pictureSec > 0 && pictureSec < durationSec ? { pictureSec } : {}),
    width: turned ? video.height : video.width,
    height: turned ? video.width : video.height,
    hasAudio: audio !== undefined,
    color: {
      ...(video.pixFmt === "" && video.codecName === "av1" ? { depthUnknown: true } : {}),
      pixFmt: video.pixFmt,
      space: video.colorSpace,
      transfer: video.colorTransfer,
      primaries: video.colorPrimaries,
      range: video.colorRange,
    },
    ...(video.frameRate !== null ? { fps: video.frameRate } : {}),
    ...(audio?.sampleRate != null ? { audioSampleRate: audio.sampleRate } : {}),
    ...(audio?.channels != null ? { audioChannels: audio.channels } : {}),
    ...(lag !== undefined ? { audioLagSec: lag } : {}),
  };
}

/**
 * Filter names off `ffmpeg -filters` output, asked through `list`, remembered
 * once an answer comes. A failed listing reports none for that call and is
 * forgotten, so one failed spawn does not leave the process believing the
 * filters are missing. Separate from the binary so this can be tested without
 * one.
 */
export function cachedFilters(list: () => Promise<Buffer>): () => Promise<Set<string>> {
  let names: Promise<Set<string>> | null = null;
  return () => {
    names ??= list().then(
      (out) => new Set(out.toString().split("\n").map((line) => line.trim().split(/\s+/)[1] ?? "")),
      () => {
        names = null;
        return new Set<string>();
      }
    );
    return names;
  };
}

/**
 * The filters the running ffmpeg has, asked once per process. Both bundled
 * builds have zscale and tonemap (libzimg), and a test pins that; this is for
 * the build that does not, so it degrades as `sourceToBt709` says instead of
 * failing on an unknown filter name. A binary that cannot even list its
 * filters reports none, and its render fails on its own.
 */
export const ffmpegFilters = cachedFilters(() => runBinary(FFMPEG, ["-hide_banner", "-filters"]));

const hasZscale = async (): Promise<boolean> => (await ffmpegFilters()).has("zscale");

/** How far before the end an explicitly requested frame is kept. */
const LAST_FRAME_MARGIN_SEC = 0.1;

/** What a test may replace: the machine the executor believes it runs on, and
 *  the argument builder (to make the Apple attempt fail or overshoot on any
 *  machine). */
export interface FfmpegExecutorOptions {
  platform?: NodeJS.Platform;
  build?: typeof buildArgs;
}

export class FfmpegExecutor implements RenderExecutor {
  private active = new Map<ReturnType<typeof spawn>, string>(); // child -> output path
  /** Counts the stops. A render that began before one must not start another
   *  ffmpeg: `cancel` can only kill a child that is already running. */
  private stops = 0;
  private readonly platform: NodeJS.Platform;
  private readonly build: typeof buildArgs;

  constructor(options: FfmpegExecutorOptions = {}) {
    this.platform = options.platform ?? process.platform;
    this.build = options.build ?? buildArgs;
  }

  /**
   * Kills whatever is rendering and removes the file it was writing. The path
   * is always the one handed to `render`, and the pipeline guarantees that a
   * copy already reported done is never that path: during the inter-copy
   * post-pass the child writes a staged sibling (see `replace`), so Stop can
   * only ever take a half-written file with it.
   */
  cancel(): void {
    this.stops++;
    for (const [child, out] of this.active) {
      child.kill("SIGKILL");
      try { rmSync(out, { force: true }); } catch { /* ignore */ }
    }
    this.active.clear();
  }

  /** The post-pass swap: a verified regeneration over the copy it replaces.
   *  `rename` is atomic on one volume, and the staged file is a sibling by
   *  construction, so the finished copy is either the old one or the new one —
   *  never a partial. */
  async replace(from: string, to: string): Promise<void> {
    await rename(from, to);
  }

  async discard(path: string): Promise<void> {
    await rm(path, { force: true });
  }

  async probe(input: string, signal?: AbortSignal): Promise<MediaInfo> {
    const raw = await runBinary(FFPROBE, [
      "-v", "quiet", "-print_format", "json", "-show_format", "-show_streams", input,
    ], signal);
    const info = videoInfoFromProbe(parseFfprobeJson(raw.toString()), input);
    // Here rather than at the first render: a source this ffmpeg cannot bring
    // to BT.709 (HDR without zscale) stops the batch before any copy starts.
    // It also settles the filter list before `render` reads it.
    sourceToBt709(info, await hasZscale());
    return info;
  }

  /**
   * An `iphone` copy on a Mac is encoded by Apple's own encoder, as the file it
   * copies was. That encoder may be missing (a virtual Mac), refuse a picture
   * (8K) or ignore its target on noisy footage, so a failed or oversized first
   * try is made again with x264 into the same path. A stopped render never
   * starts the second try.
   */
  async render(
    input: string,
    info: MediaInfo,
    recipe: Recipe,
    output: string,
    onProgress?: (fraction: number) => void
  ): Promise<void> {
    const stopsAtStart = this.stops;
    const zscale = await hasZscale();
    const attempt = (encoder: VideoEncoder) =>
      this.encode(input, info, recipe, output, this.build(recipe, info, zscale, encoder), stopsAtStart, onProgress);

    if (this.platform !== "darwin" || recipe.identity !== "iphone") return attempt("x264");
    try {
      await attempt("apple");
      if (statSync(output).size <= maxCopyBytes(recipe, info)) return;
    } catch (e) {
      if (this.stops !== stopsAtStart) throw e;
    }
    return attempt("x264");
  }

  private encode(
    input: string,
    info: MediaInfo,
    recipe: Recipe,
    output: string,
    buildArgsList: string[],
    stopsAtStart: number,
    onProgress?: (fraction: number) => void
  ): Promise<void> {
    const args = ["-y", "-i", input, ...buildArgsList];
    if (onProgress) args.push("-progress", "pipe:1", "-nostats");
    args.push(output);

    // Progress is read against the copy's own length: a pause makes it
    // longer than the source, and the bar would run past full.
    const lengthSec = copyLengthSec(recipe, info);
    return new Promise<void>((resolve, reject) => {
      // A stop that landed before this child existed had nothing to kill, and
      // an abandoned first try may have left its file at this path.
      if (this.stops !== stopsAtStart) {
        rmSync(output, { force: true });
        return reject(new Error("ffmpeg stopped"));
      }
      const child = spawn(FFMPEG, args);
      this.active.set(child, output);
      const err: Buffer[] = [];
      child.stderr.on("data", (d) => err.push(d));
      if (onProgress) {
        child.stdout.on("data", (d) => {
          const f = parseProgressFraction(d.toString(), lengthSec);
          if (f !== null) onProgress(f);
        });
      }
      child.on("error", (e) => { this.active.delete(child); reject(e); });
      child.on("close", (code) => {
        this.active.delete(child);
        if (code === 0) resolve();
        else reject(new Error(`ffmpeg exited ${code}: ${Buffer.concat(err).toString().slice(-500)}`));
      });
    });
  }

  async extractGrayFrames(input: string, count: number, timesSec?: number[], signal?: AbortSignal): Promise<Uint8Array[]> {
    // The picture's length, not the container's: a sound that outlasts the
    // picture leaves nothing to read past it. Equal to the container's length
    // for every clip whose picture runs as long.
    const durationSec = footageSec(await this.probe(input, signal));
    const frames: Uint8Array[] = [];
    // Explicit moments are kept inside the file: a time past its end reads
    // nothing, and the last frame is as good as the one just after it.
    const moments =
      timesSec?.map((t) => Math.min(Math.max(0, t), Math.max(0, durationSec - LAST_FRAME_MARGIN_SEC))) ??
      Array.from({ length: count }, (_, i) => (durationSec * (i + 0.5)) / count);
    for (const t of moments) {
      const buf = await runBinary(FFMPEG, [
        "-ss", t.toFixed(3), "-i", input, "-frames:v", "1",
        "-vf", "scale=64:64,format=gray", "-f", "rawvideo", "-",
      ], signal);
      if (buf.length < 64 * 64) {
        throw new Error(
          `extractGrayFrames: expected 4096 bytes at t=${t.toFixed(3)}s, got ${buf.length}`
        );
      }
      frames.push(new Uint8Array(buf.subarray(0, 64 * 64)));
    }
    return frames;
  }

  async extractThumbnail(input: string, atSec = 0.5): Promise<string> {
    const buf = await runBinary(FFMPEG, [
      "-ss", String(atSec), "-i", input, "-frames:v", "1",
      "-vf", "scale=-2:180", "-f", "image2pipe", "-vcodec", "mjpeg", "-",
    ]);
    return "data:image/jpeg;base64," + buf.toString("base64");
  }

  async warmup(): Promise<void> {
    await Promise.allSettled([
      runBinary(FFMPEG, ["-version"]),
      runBinary(FFPROBE, ["-version"]),
    ]);
  }

  /**
   * What each identity mode does to a rendered clip, after the graph has
   * already stripped the source's metadata and (for every mode but `engine`)
   * turned off the encoder's signature at encode time:
   *
   *  - `engine`: nothing. The container is ffmpeg's honest MP4.
   *  - `iphone`: no handset keys (the reference has none), but the profile's
   *    own creation time and the MOV fields an iPhone file carries and the
   *    muxer does not, in `applyDeviceMetadata`.
   *  - `clean`: the real export time as creation time, and only those hardcoded fields — in MP4 mode the `avc1` vendor is
   *    already zeros, so that is the `ftyp` minor version and the compressor
   *    name `Lavc libx264`, which no encode-time flag reaches.
   */
  async applyIdentity(output: string, identity: IdentityMode, profile: DeviceProfile, capcutMark: boolean): Promise<void> {
    if (identity === "iphone") await this.applyDeviceMetadata(output, profile, capcutMark);
    else if (identity === "clean") {
      await scrubMovSignature(output);
      // The export time, UTC, in mvhd/tkhd/mdhd: bitexact leaves them at zero.
      await stampMovCreationTimes(output);
    }
  }

  async applyDeviceMetadata(output: string, profile: DeviceProfile, capcutMark = false): Promise<void> {
    // The reference this mode replicates carries no Make, Model, Software or GPS (the CapCut export stripped
    // them), so there is nothing for exiftool to write, and no Keys/meta box is added unless the CapCut mark
    // is on. That mark (`com.apple.quicktime.artwork`) is written by us, not by exiftool: exiftool rewrites
    // the file with moov first and drops `wide`, which breaks the reference box order (ftyp, wide, mdat, moov).
    //
    // The `ftyp` minor version and the `avc1` vendor are hardcoded by the muxer
    // (0x200 and `FFMP`) and are zeroed. The compressor name is `H.264` on this
    // path (set at encode time) and is left alone.
    await scrubMovSignature(output);
    // bitexact left the header times at zero; each copy gets its own capture
    // time, and the modification a couple of seconds after it.
    const created = new Date(profile.creationUtcMs);
    await stampMovCreationTimes(output, created, new Date(created.getTime() + 2000));
    // Apple handler vendor, `und` language, ditherCopy video header.
    await markAppleContainer(output);
    // Last, because it grows and shrinks boxes: the data handler (`alis` / "Core Media Data Handler"), `tapt`,
    // no `pasp`, Apple's `stbl` order and the artwork meta. That used to be a residual — growing a box inside a
    // moov that sits before mdat shifts every chunk offset — but the muxer now leaves moov LAST, so nothing points
    // into or past it and it can be rebuilt in place without touching a byte before it.
    await matchAppleMoovLayout(output, capcutMark ? capcutArtworkJson(capcutVideoId(profile.creationUtcMs)) : undefined);
  }
}
