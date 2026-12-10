import { JPEG_QUALITIES } from "./photo/presets";
import type { PhotoRecipe } from "./photo/types";
import type { IdentityMode, MediaInfo, Recipe } from "./types";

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
