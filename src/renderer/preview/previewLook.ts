import type { Size } from "../../core/bannerPlace";
import { FRAGMENTS } from "../../core/filters";
import { plainRecipe } from "../../core/passthrough";
import { sampleRecipe } from "../../core/sampler";
import {
  EXPORT_DIMS,
  type CopyOptions,
  type ExportFormat,
  type FrameBlur,
  type MediaInfo,
  type Recipe,
  type ResolvedCopyOptions,
} from "../../core/types";
import { evalCorner, homographyOf, matrix3d, type Homography } from "./homography";

/*
 * The picture a copy gets, as CSS. The recipe is the real sampler's, so the
 * same seed draws the same numbers the render would; this module only says
 * where those numbers put the pixels.
 *
 * Shown: contrast, saturation, the zoom-crop, rotation, the tilt (the true
 * homography of ffmpeg's `perspective` corners), the mirror, the export
 * format's crop and frame mode's box and background, blurred footage included.
 * Not shown, on purpose: noise, lens correction, the tiny `perspective` op
 * and the +-5% speed changes. They are invisible at a glance and the
 * preview plays at speed 1.
 * Approximate: contrast pivots on mid-grey per channel (CSS) where the render
 * pivots on luma only, and the saturation curves differ slightly.
 */

const even = (v: number): number => 2 * Math.floor(v / 2);

export interface Rect extends Size {
  x: number;
  y: number;
}

export interface PreviewLook {
  /** The output frame, in output pixels: everything below is in these units. */
  out: Size;
  /** The file name of the frame-mode background, or null. */
  background: string | null;
  /** Frame mode over the footage itself, blurred, or null. */
  backdrop: FrameBlur | null;
  /** Where the footage's canvas lands in the output frame. */
  place: Rect;
  /** The footage canvas in its own pixels, scaled by `scale` onto `place`. */
  canvas: Size;
  scale: { x: number; y: number };
  mirror: boolean;
  /** The frame the rotation leaves: the source's bounding box. */
  frame: Size;
  /** Frame -> canvas: the cover scale and the offset that centres it. */
  fit: { s: number; x: number; y: number };
  /** `matrix3d(...)` of the tilt in frame pixels, or null without one. */
  tilt: string | null;
  rotateDeg: number;
  zoom: number;
  filter: string;
}

export interface PreviewOptionsInput {
  options: CopyOptions;
  /** File names from `api.previewBackgrounds()`. */
  backgrounds: string[];
}

/** The settings the sampler takes: nothing resolved from files, no banner and
 *  no first frame, because the player lays those over the footage itself. */
function resolveOptions(options: CopyOptions, backgrounds: string[]): ResolvedCopyOptions {
  const { firstFrame: _f, coverPath: _c, frame, frameDelaySec, frameBackdrop = "nature", banner: _b, ...rest } = options;
  const backdrop = frameBackdrop !== "nature" ? { backdrop: frameBackdrop } : {};
  return {
    ...rest,
    firstFrame: { mode: "off" },
    ...(frame ? { frame: { backgrounds, delaySec: frameDelaySec ?? 0, ...backdrop } } : {}),
  };
}

/** A copy's recipe for the preview. Throws the sampler's own message when frame
 *  mode has no background to draw. */
export function previewRecipe(input: PreviewOptionsInput, info: MediaInfo, seed: number): Recipe {
  const resolved = resolveOptions(input.options, input.backgrounds);
  return input.options.uniquify === false
    ? plainRecipe(resolved, info, seed)
    : sampleRecipe(resolved, seed, 1, info.durationSec);
}

/** Whether another seed would show anything different. */
export function hasRandomLook(options: CopyOptions): boolean {
  return options.uniquify !== false || options.frame || (options.distortion && options.distortionStrength > 0);
}

/** The output frame's shape before a recipe exists: for the empty stage. */
export function outputAspect(options: CopyOptions, info: MediaInfo | null): number {
  const fmt: ExportFormat = options.frame && options.exportFormat === "original" ? "reels" : options.exportFormat;
  if (fmt !== "original") return EXPORT_DIMS[fmt].w / EXPORT_DIMS[fmt].h;
  return info && info.width > 0 && info.height > 0 ? info.width / info.height : 9 / 16;
}

const opParams = (recipe: Recipe, id: string) => recipe.video.find((o) => o.id === id)?.params;

/** The tilt as a homography of a frame of `size`, from the very corners the
 *  render's `perspective` filter is given: the quad of the input that is
 *  stretched onto the whole frame. Null without a tilt. */
export function tiltHomography(recipe: Recipe, info: MediaInfo, size: Size): Homography | null {
  const p = opParams(recipe, "tilt");
  const frag = p ? FRAGMENTS.tilt(p, info) : null;
  const m = frag?.match(/^perspective=([^:]+(?::[^:]+){7})/);
  if (!m) return null;
  const c = m[1].split(":").map((e) => evalCorner(e, size.w, size.h));
  const from = [0, 1, 2, 3].map((i) => ({ x: c[2 * i], y: c[2 * i + 1] }));
  const to = [{ x: 0, y: 0 }, { x: size.w, y: 0 }, { x: 0, y: size.h }, { x: size.w, y: size.h }];
  return homographyOf(from, to);
}

export function buildLook(recipe: Recipe, info: MediaInfo): PreviewLook {
  const eq = opParams(recipe, "eq");
  const filter = [
    eq && Number(eq.contrast) !== 1 && eq.contrast !== undefined ? `contrast(${Number(eq.contrast)})` : "",
    eq && Number(eq.saturation) !== 1 && eq.saturation !== undefined ? `saturate(${Number(eq.saturation)})` : "",
  ].filter(Boolean).join(" ");
  const zoomPct = Number(opParams(recipe, "zoomcrop")?.zoomPct ?? 0);
  const rotateDeg = Number(opParams(recipe, "rotate")?.deg ?? 0);
  const rad = (rotateDeg * Math.PI) / 180;
  // ffmpeg's rotw()/roth(): the box that holds the source turned by `rad`.
  const frame: Size = {
    w: Math.round(info.width * Math.abs(Math.cos(rad)) + info.height * Math.abs(Math.sin(rad))),
    h: Math.round(info.height * Math.abs(Math.cos(rad)) + info.width * Math.abs(Math.sin(rad))),
  };
  const fe: Size = { w: even(frame.w), h: even(frame.h) };
  const fr = recipe.frame;
  const fmt = recipe.exportFormat;
  const formatCanvas = fmt !== "original" && !fr?.fit;
  const canvas: Size = formatCanvas ? EXPORT_DIMS[fmt] : fe;
  const out: Size = fmt !== "original" || fr ? EXPORT_DIMS[fmt === "original" ? "reels" : fmt] : fe;
  // `scale=increase` then a centred crop for a format; 1:1 for `original`.
  const s = formatCanvas ? Math.max(canvas.w / frame.w, canvas.h / frame.h) : 1;

  let place: Rect = { x: 0, y: 0, ...canvas };
  let scale = { x: 1, y: 1 };
  if (fr && !fr.fit) {
    place = { x: fr.x, y: fr.y, w: fr.w, h: fr.h };
    scale = { x: fr.w / canvas.w, y: fr.h / canvas.h };
  } else if (fr) {
    // Fitted into the box, never enlarged past it, centred.
    const k = Math.min(fr.w / canvas.w, fr.h / canvas.h);
    const w = canvas.w * k;
    const h = canvas.h * k;
    place = { x: fr.x + (fr.w - w) / 2, y: fr.y + (fr.h - h) / 2, w, h };
    scale = { x: k, y: k };
  }
  return {
    out,
    background: fr?.background ?? null,
    backdrop: fr?.blur ?? null,
    place,
    canvas,
    scale,
    mirror: opParams(recipe, "hflip")?.on === true,
    frame,
    fit: { s, x: (canvas.w - frame.w * s) / 2, y: (canvas.h - frame.h * s) / 2 },
    tilt: ((h) => (h ? matrix3d(h) : null))(tiltHomography(recipe, info, frame)),
    rotateDeg,
    zoom: 1 + Math.max(0, zoomPct) / 100,
    filter,
  };
}
