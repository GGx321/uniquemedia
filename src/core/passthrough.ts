import { nominalOf, openEnds } from "./captionFit";
import { JPEG_QUALITIES } from "./photo/presets";
import type { PhotoRecipe } from "./photo/types";
import { drawFrame, drawTilt } from "./sampler";
import { footageSec } from "./timeline";
import type {
  ExportFormat,
  FirstFrame,
  IdentityMode,
  MediaInfo,
  Operation,
  Recipe,
  ResolvedCopyOptions,
} from "./types";

/** What a clip with no stated rate is encoded at: the rate most phones shoot. */
const FALLBACK_FPS = 30;
/** Above this a source is a slow-motion capture; the encoder's own ceiling for
 *  the signature it writes is the same, so a 1:1 copy never exceeds it. */
const MAX_FPS = 60;

/**
 * The frame rate a 1:1 copy is written at: the source's own, rounded, because
 * the encoder takes an integer and a copy that changed cadence would not be
 * the same footage. The sampler's 24/25/30 lottery is deliberately not used.
 */
function sourceFps(info: MediaInfo): number {
  const fps = info.fps;
  if (fps === undefined || !Number.isFinite(fps) || fps <= 0) return FALLBACK_FPS;
  return Math.min(MAX_FPS, Math.max(1, Math.round(fps)));
}

/**
 * The recipe of a metadata-only copy: it is run through OUR encoder — the
 * identity contract (encoder tag, MOV container, timescale, byte patches) only
 * holds for files our muxer wrote — but nothing is done to the picture or the
 * sound. One segment at speed 1, no visual op, no first frame, no frame, no
 * audio EQ, the original framing.
 *
 * Nothing here is drawn, so `seed` only labels the recipe.
 */
export function passthroughRecipe(info: MediaInfo, identity: IdentityMode, seed: number): Recipe {
  const fps = sourceFps(info);
  return {
    seed,
    intensity: 1,
    exportFormat: "original",
    keepTrendAudio: true,
    identity,
    firstFrame: { mode: "off" },
    segments: [{ fraction: 1, speed: 1 }],
    video: [
      {
        id: "encode",
        params: { crf: 18, preset: "medium", fps, gop: fps * 2, keyintMin: fps, audioKbps: 192 },
      },
    ],
    audio: [],
  };
}

/** The still counterpart: no op, the original framing, and the finest JPEG
 *  quantisation at 4:2:0 so the re-encode costs the picture as little as it can. */
export function passthroughPhotoRecipe(seed: number): PhotoRecipe {
  return {
    seed,
    intensity: 1,
    exportFormat: "original",
    ops: [],
    // `-q:v` counts down: the smallest value is the best quality.
    encode: { quality: Math.min(...JPEG_QUALITIES), subsampling: "420" },
  };
}

/**
 * The recipe of a copy with «Уникализация» off: it is the 1:1 recipe above, so
 * nothing is drawn to make the copy differ — no filter, no speed change, no EQ,
 * no mirror — plus what the user asked for by name: the format, the frame (the
 * same draw as a uniquified copy gets, its delay included), the first frame, the
 * distortion (same draw), the banner, the captions and the volume.
 *
 * A cover is laid as it is: its recipe is the still's 1:1 one, so it carries no
 * uniquifying operation either. The format `original` becomes reels in frame
 * mode, as the sampler does, because the frame has a canvas to sit on.
 */
export function plainRecipe(opts: ResolvedCopyOptions, info: MediaInfo, seed: number): Recipe {
  const base = passthroughRecipe(info, opts.identity, seed);
  const exportFormat: ExportFormat = opts.frame && opts.exportFormat === "original" ? "reels" : opts.exportFormat;
  const frame = drawFrame(opts, exportFormat === "original" ? "reels" : exportFormat, seed);
  const tilt = drawTilt(opts, seed);
  const ff = opts.firstFrame;
  const firstFrame: FirstFrame =
    ff.mode === "photo"
      ? { mode: "photo", path: ff.cover.path, info: ff.cover.info, recipe: passthroughPhotoRecipe(seed) }
      : { mode: ff.mode };
  const encode: Operation[] = base.video;
  return {
    ...base,
    exportFormat,
    firstFrame,
    ...(frame ? { frame } : {}),
    ...(opts.banner ? { banner: opts.banner } : {}),
    ...(opts.texts && opts.texts.length > 0 ? { texts: openEnds(opts.texts, nominalOf(opts, footageSec(info))) } : {}),
    ...(opts.videoVolume !== undefined && opts.videoVolume !== 1 ? { videoVolume: opts.videoVolume } : {}),
    video: tilt ? [tilt, ...encode] : encode,
  };
}

/** The still counterpart: the 1:1 recipe in the format the user chose. */
export function plainPhotoRecipe(opts: { exportFormat: ExportFormat }, seed: number): PhotoRecipe {
  return { ...passthroughPhotoRecipe(seed), exportFormat: opts.exportFormat };
}
