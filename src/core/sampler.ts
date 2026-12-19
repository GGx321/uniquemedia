import { m } from "../i18n";
import { makeRng, type Rng } from "./rng";
import { PARAMS } from "./presets";
import { round, clamp } from "./util";
import { samplePhotoRecipe } from "./photo/sampler";
import { captionsNeedSec, nominalOf, openEnds } from "./captionFit";
import { REVEAL_MIN_SEC, timelineMisfit, type Timeline } from "./timeline";
import { BACKDROP_SIGMA_MAX, BACKDROP_SIGMA_MIN } from "./frameBackdrop";
import {
  EXPORT_DIMS,
  type ExportFormat,
  type FirstFrame,
  type FrameSpec,
  type Operation,
  type Recipe,
  type ResolvedBanner,
  type ResolvedCopyOptions,
  type SpeedSegment,
} from "./types";

function dev(rng: Rng, key: keyof typeof PARAMS, scalar: number, oneSided = false): number {
  const spec = PARAMS[key];
  const mag = (oneSided ? rng() : rng() * 2 - 1) * spec.dev * scalar;
  return spec.neutral + mag;
}

const FPS_CHOICES = [24, 25, 30] as const;
const GOP_SECONDS = [2, 3, 4] as const;
// Slower presets compress better at equal quality; the random pick stays
// because the preset is part of the encoder fingerprint (x264's only: the
// Apple encoder an iphone copy may get on a Mac takes no preset).
const PRESET_CHOICES = ["medium", "slow"] as const;
const AUDIO_KBPS_CHOICES = [160, 192, 224] as const;
const SEGMENT_COUNTS = [3, 4, 5] as const;

function pick<T>(rng: Rng, arr: readonly T[]): T {
  return arr[Math.floor(rng() * arr.length)];
}

/**
 * What frame 0 will be. The mode is copied; the cover, when there is one, is
 * DRAWN — by the photo sampler, from the same seed and intensity as the copy,
 * on an rng instance of its own. That is what lets every copy open on a
 * different rendition of the same picture while the video draws stay exactly
 * what they are with the mode off: the cover consumes nothing from the video's
 * generator. (Seeded the same, the two instances replay one sequence, so the
 * cover's first draws are correlated with the video's first draws. That is a
 * known property, not independence — the invariant pinned in the tests is
 * only that the video recipe does not move.)
 *
 * The cover's options are not the video's. It is never mirrored (a flipped
 * cover flips its text) and it keeps its own framing (`original`): the graph
 * fits it to the video afterwards, and sampling it to EXPORT_DIMS first would
 * crop it twice. Strength and edge are the video's and the route's.
 */
function firstFrameOf(opts: ResolvedCopyOptions, seed: number, intensity: number): FirstFrame {
  const ff = opts.firstFrame;
  if (ff.mode !== "photo") return { mode: ff.mode };
  const { path, edge, info } = ff.cover;
  const recipe = samplePhotoRecipe(
    {
      strength: opts.strength,
      exportFormat: "original",
      allowMirror: false,
      targetDistance: opts.targetDistance,
      identity: opts.identity,
      edge,
    },
    seed,
    intensity
  );
  return { mode: "photo", path, info, recipe };
}

/** Frame mode's own stream, so enabling it moves no other draw. */
const FRAME_RNG_SALT = 0x46524d45;
const FRAME_MIN_SCALE = 0.9;
const FRAME_MAX_SCALE = 0.95;

/** Distortion's own stream, for the same reason. */
const TILT_RNG_SALT = 0x54494c54;
/** The lean at slider 1, as a keystone fraction. */
const MAX_TILT = 0.1;

const evenRound = (v: number): number => 2 * Math.round(v / 2);

/**
 * An even offset on one axis, drawn from the middle half of the free space so
 * the gap on both sides is at least a quarter of it: the video never touches
 * an edge or a corner.
 */
function middleHalfOffset(rng: Rng, free: number): number {
  const lo = 2 * Math.ceil(Math.ceil(free / 4) / 2);
  const hi = 2 * Math.floor(Math.floor((3 * free) / 4) / 2);
  return lo + 2 * Math.floor(rng() * ((hi - lo) / 2 + 1));
}

/**
 * Where the video sits in a frame: 90-95% of the canvas, at a random offset
 * from the middle half of the free space, over a background picked from the
 * pack or over its own footage blurred. The canvas is the export format's
 * size, and `original` has none, so it becomes reels (9:16).
 */
export function drawFrame(
  opts: ResolvedCopyOptions,
  canvasFormat: Exclude<ExportFormat, "original">,
  seed: number
): FrameSpec | undefined {
  if (!opts.frame) return undefined;
  const { backgrounds, backdrop } = opts.frame;
  if (!backdrop && backgrounds.length === 0) {
    throw new Error(m().engine.noBackgrounds);
  }
  const rng = makeRng((seed ^ FRAME_RNG_SALT) >>> 0);
  const { w: W, h: H } = EXPORT_DIMS[canvasFormat];
  const scale = FRAME_MIN_SCALE + rng() * (FRAME_MAX_SCALE - FRAME_MIN_SCALE);
  const w = evenRound(W * scale);
  const h = evenRound(H * scale);
  const x = middleHalfOffset(rng, W - w);
  const y = middleHalfOffset(rng, H - h);
  const delaySec = opts.frame.delaySec ?? 0;
  const box = { w, h, x, y, fit: opts.exportFormat === "original", ...(delaySec > 0 ? { delaySec } : {}) };
  // The blur is drawn where nature picks its picture, the frame stream's last
  // draw: the box is the same in every mode, and nature's draws do not move.
  if (backdrop) {
    const sigma = round(BACKDROP_SIGMA_MIN + rng() * (BACKDROP_SIGMA_MAX - BACKDROP_SIGMA_MIN), 1);
    return { ...box, blur: { source: backdrop, sigma } };
  }
  return { background: pick(rng, backgrounds), ...box };
}

/**
 * The user-controlled distortion, as the operation it adds to a recipe, or
 * undefined when it is off. Its own stream, so switching it on or off moves no
 * other draw, and its size ignores the visual-change budget: the slider is an
 * absolute setting. Shared with the recipe of a copy that is not uniquified,
 * which keeps this and the frame as they are.
 */
export function drawTilt(opts: ResolvedCopyOptions, seed: number): Operation | undefined {
  if (!opts.distortion || opts.distortionStrength <= 0) return undefined;
  const rngT = makeRng((seed ^ TILT_RNG_SALT) >>> 0);
  const nominal = clamp(opts.distortionStrength, 0, 1) * MAX_TILT;
  const axis = opts.distortionAxis;
  const draw = () => (rngT() < 0.5 ? -1 : 1) * nominal * (0.7 + 0.3 * rngT());
  const h = axis === "h" || axis === "both" ? round(draw(), 4) : 0;
  const v = axis === "v" || axis === "both" ? round(draw(), 4) : 0;
  return { id: "tilt", params: { h, v } };
}

/**
 * Brings the drawn speeds back to what the copy needs of the footage's nominal
 * length: a banner that fits it, a delay that still leaves the picture time to
 * show, a caption near the end that is still seen. The draw can shorten the footage by a few percent, enough to leave a
 * banner that ends with the footage hanging past it; every segment's speed is
 * then scaled by the same factor, down, until the footage is as long as the
 * largest of the needs. Nothing else moves and nothing is padded. Speeds are
 * cut to four decimals downwards so the cut never shortens what was just
 * lengthened. What does not fit nominally is left alone: that file is skipped.
 */
function fitSpeedsToTimeline(
  segments: SpeedSegment[],
  nominal: Timeline,
  banner: ResolvedBanner | undefined
): SpeedSegment[] {
  if (timelineMisfit(nominal)) return segments;
  const { mainSec: footageSec, revealSec } = nominal;
  const drawn = segments.reduce((sum, seg) => sum + (seg.fraction * footageSec) / seg.speed, 0);
  // A pausing banner needs the footage to run past its start; a plain one to
  // reach its end. A delay needs its picture time after it.
  const forBanner = !banner ? 0 : banner.pauseVideo ? banner.atSec + PAUSE_START_MARGIN_SEC : banner.atSec + banner.info.durationSec;
  const needed = Math.max(forBanner, revealSec > 0 ? revealSec + REVEAL_MIN_SEC : 0, captionsNeedSec(nominal));
  if (drawn >= needed) return segments;
  const k = drawn / needed;
  return segments.map((seg) => ({ ...seg, speed: Math.floor(seg.speed * k * 1e4) / 1e4 }));
}

/** How far past a pausing banner's start the footage is kept, so the pause
 *  point is never the very last frame. */
const PAUSE_START_MARGIN_SEC = 0.05;

/**
 * `footageSec` is the source's duration. It is only read when there is a
 * banner, a delay or a caption, to keep one that fits the footage fitting
 * after the speeds are drawn.
 */
export function sampleRecipe(opts: ResolvedCopyOptions, seed: number, intensity = 1, footageSec?: number): Recipe {
  const rng = makeRng(seed);
  const s = opts.strength * intensity;

  // No hue shift, no brightness or gamma, no vignette: those read as a colour
  // cast or a darker picture. Contrast and saturation are drawn one-sided (up
  // only), so no copy comes out flatter or duller than its source.
  const video: Operation[] = [
    {
      id: "eq",
      params: {
        contrast: round(dev(rng, "contrast", s, true)),
        saturation: round(dev(rng, "saturation", s, true)),
      },
    },
  ];

  // Always apply a small zoom-crop (~3%) — visually a thin edge crop but shifts
  // the PDQ hash meaningfully via spatial resampling.
  const zoomPct = round(dev(rng, "zoomPct", s, true));
  video.push({ id: "zoomcrop", params: { zoomPct } });

  video.push(
    { id: "rotate", params: { deg: round(dev(rng, "rotateDeg", s)) } },
    { id: "perspective", params: { off: round(dev(rng, "perspective", s, true)) } },
    { id: "lenscorrection", params: { k1: round(dev(rng, "lens", s)) } },
  );

  // User-controlled distortion. Its own stream, so switching it on or off moves
  // no other draw, and its size ignores `s`: the slider is an absolute setting,
  // not part of the visual-change budget. It sits before `noise` so the grain
  // stays the last spatial op.
  const tilt = drawTilt(opts, seed);
  if (tilt) video.push(tilt);

  video.push({ id: "noise", params: { strength: Math.round(dev(rng, "noise", s, true)) } });

  // Determinism invariant: same seed + same opts => same recipe. The mirror draw
  // below is conditional, so changing `allowMirror` shifts the rng stream for the
  // speed/crf/eqGain draws — that's intentional and acceptable.
  if (opts.allowMirror && rng() < 0.5) {
    video.push({ id: "hflip", params: { on: true } });
  }

  // Per-segment speed changes break the temporal fingerprint. Non-uniform
  // fractions so segment boundaries aren't a fixed pattern and no segment is
  // vanishingly small; each keeps the subtle PARAMS.speed spread (~±5%).
  const segCount = pick(rng, SEGMENT_COUNTS);
  const weights = Array.from({ length: segCount }, () => 0.5 + rng());
  const weightSum = weights.reduce((a, b) => a + b, 0);
  const drawnSegments = weights.map((w) => ({
    fraction: w / weightSum,
    speed: round(clamp(dev(rng, "speed", s), 0.9, 1.1)),
  }));
  const crf = Math.round(clamp(dev(rng, "crf", s), 17, 20));

  // Container/bitstream signature spread. Drawn here (before the conditional
  // audio draw) so they stay independent of `keepTrendAudio`, and they ignore
  // `s` so the encoder fingerprint is decoupled from the visual-change budget.
  const fps = pick(rng, FPS_CHOICES);
  const gop = fps * pick(rng, GOP_SECONDS);
  const keyintMin = fps;
  const preset = pick(rng, PRESET_CHOICES);
  const audioKbps = pick(rng, AUDIO_KBPS_CHOICES);

  const audio: Operation[] = opts.keepTrendAudio
    ? []
    : [{ id: "aeq", params: { gain: round(dev(rng, "eqGain", s)) } }];

  const exportFormat: ExportFormat =
    opts.frame && opts.exportFormat === "original" ? "reels" : opts.exportFormat;
  const frame = drawFrame(opts, exportFormat === "original" ? "reels" : exportFormat, seed);
  const captioned = opts.texts !== undefined && opts.texts.length > 0;
  const nominal =
    (opts.banner || (opts.frame?.delaySec ?? 0) > 0 || captioned) && footageSec !== undefined ? nominalOf(opts, footageSec) : null;
  const segments = nominal ? fitSpeedsToTimeline(drawnSegments, nominal, opts.banner) : drawnSegments;

  return {
    seed,
    intensity,
    exportFormat,
    keepTrendAudio: opts.keepTrendAudio,
    identity: opts.identity,
    firstFrame: firstFrameOf(opts, seed, intensity),
    ...(frame ? { frame } : {}),
    ...(opts.banner ? { banner: opts.banner } : {}),
    ...(captioned && opts.texts ? { texts: nominal ? openEnds(opts.texts, nominal) : opts.texts } : {}),
    ...(opts.videoVolume !== undefined && opts.videoVolume !== 1 ? { videoVolume: opts.videoVolume } : {}),
    segments,
    video: [...video, { id: "encode", params: { crf, fps, gop, keyintMin, preset, audioKbps } }],
    audio,
  };
}
