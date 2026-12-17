import { TEXT_FRAME_SHARE, TEXT_REF_SIDE } from "../../core/textPlace";
import { fontShorthand, type TextFontKey } from "./fonts";
import { MAX_TEXT_SIZE, MIN_TEXT_SIZE, type TextBacking } from "./textLayer";

/**
 * A caption's picture, laid out in the unit the engine places it in: a frame
 * whose shorter side is `TEXT_REF_SIDE`. The layout is pure, with the
 * measuring passed in, and does not depend on the size the canvas is drawn at;
 * `drawLayout` only scales it.
 */

/** Letters at size 1, against the frame's shorter side. */
const TEXT_SIDE_SHARE = 0.075;
/** A line wider than this share of the frame's width is wrapped. */
const WRAP_SHARE = 0.88;
const LINE_HEIGHT_EM = 1.2;
/** From the middle of a line's box down to its baseline. */
const BASELINE_EM = 0.32;
const OUTLINE_EM = 0.16;
const PLATE_PAD_X_EM = 0.32;
const PLATE_RADIUS_EM = 0.3;
/** What a plate leaves above and below the ink: a «Й» is taller than a line. */
const PLATE_PAD_Y_EM = 0.08;
const MARGIN_PX = 2;

/** One line as the font draws it: the advance and how far the ink reaches
 *  from the point it is drawn at (left-aligned, on the baseline). */
export interface LineMetrics { width: number; left: number; right: number; ascent: number; descent: number }
export type Measure = (line: string, fontPx: number) => LineMetrics;

export interface TextLayout {
  /** The picture's size in whole pixels of the unit. */
  w: number;
  h: number;
  fontPx: number;
  /** Where each line is drawn: its left edge and baseline, in the picture. */
  lines: { text: string; x: number; y: number }[];
  /** Plates behind the non-blank lines; empty unless the backing is a plate. */
  plates: { x: number; y: number; w: number; h: number; r: number }[];
  /** Line width of the outline; 0 without one. */
  stroke: number;
}

/** The unit frame's width for a video of this shape (width over height). */
export const unitFrameWidth = (aspect: number): number => (aspect >= 1 ? TEXT_REF_SIDE * aspect : TEXT_REF_SIDE);
const unitFrameHeight = (aspect: number): number => unitFrameWidth(aspect) / aspect;

function wrap(text: string, widthOf: (s: string) => number, maxW: number): string[] {
  const out: string[] = [];
  for (const paragraph of text.replace(/\r\n?/g, "\n").split("\n")) {
    if (paragraph.trim() === "") {
      out.push("");
      continue;
    }
    let cur = "";
    for (const word of paragraph.split(" ")) {
      const next = cur === "" ? word : `${cur} ${word}`;
      if (cur !== "" && widthOf(next) > maxW) {
        out.push(cur.trimEnd());
        cur = word;
      } else cur = next;
    }
    out.push(cur.trimEnd());
  }
  return out;
}

export function layoutText(a: {
  text: string;
  size: number;
  frameW: number;
  backing: TextBacking;
  measure: Measure;
}): TextLayout {
  const fontPx = TEXT_SIDE_SHARE * TEXT_REF_SIDE * a.size;
  const lineH = LINE_HEIGHT_EM * fontPx;
  const stroke = a.backing === "outline" ? OUTLINE_EM * fontPx : 0;
  const padX = a.backing === "plate" ? PLATE_PAD_X_EM * fontPx : 0;
  // Big letters have a wide backing: it has to fit beside the line.
  const maxLineW = Math.min(WRAP_SHARE * a.frameW, TEXT_FRAME_SHARE * a.frameW - 2 * padX - stroke - 2 * MARGIN_PX);
  const lines = wrap(a.text, (s) => a.measure(s, fontPx).width, maxLineW).map((text, i) => {
    const m = a.measure(text, fontPx);
    const y = i * lineH + lineH / 2 + BASELINE_EM * fontPx;
    const padY = PLATE_PAD_Y_EM * fontPx;
    const top = Math.min(i * lineH, y - m.ascent - padY);
    const bottom = Math.max((i + 1) * lineH, y + m.descent + padY);
    return { text, m, x0: -m.width / 2, top, bottom, y, inked: text.trim() !== "" };
  });

  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  const grow = (x0: number, y0: number, x1: number, y1: number): void => {
    minX = Math.min(minX, x0);
    minY = Math.min(minY, y0);
    maxX = Math.max(maxX, x1);
    maxY = Math.max(maxY, y1);
  };
  for (const l of lines) {
    if (!l.inked) continue;
    const reach = stroke / 2;
    grow(l.x0 - l.m.left - reach, l.y - l.m.ascent - reach, l.x0 + l.m.right + reach, l.y + l.m.descent + reach);
    if (padX > 0) grow(l.x0 - padX, l.top, l.x0 + l.m.width + padX, l.bottom);
  }
  if (minX > maxX) return { w: 0, h: 0, fontPx, lines: [], plates: [], stroke };

  const originX = Math.floor(minX) - MARGIN_PX;
  const originY = Math.floor(minY) - MARGIN_PX;
  return {
    w: Math.ceil(maxX) + MARGIN_PX - originX,
    h: Math.ceil(maxY) + MARGIN_PX - originY,
    fontPx,
    lines: lines.map((l) => ({ text: l.text, x: l.x0 - originX, y: l.y - originY })),
    plates:
      padX > 0
        ? lines
            .filter((l) => l.inked)
            .map((l) => ({ x: l.x0 - padX - originX, y: l.top - originY, w: l.m.width + 2 * padX, h: l.bottom - l.top, r: PLATE_RADIUS_EM * fontPx }))
        : [],
    stroke,
  };
}

/** A caption laid out for a video of some shape, and the largest size it can
 *  have there. */
export interface CaptionLayout {
  layout: TextLayout;
  maxSize: number;
}

/** The sizes are tried in hundredths, which is what the slider shows. */
const SIZE_STEP = 0.01;

/**
 * The caption at its size, or at the largest one that fits when that is
 * smaller: a word that cannot be wrapped stops growing at the frame's edge, and
 * the size field with it, instead of going on with nothing to show for it.
 */
export function layoutCaption(a: { text: string; size: number; aspect: number; backing: TextBacking; measure: Measure }): CaptionLayout {
  const frameW = unitFrameWidth(a.aspect);
  const at = (size: number): TextLayout => layoutText({ text: a.text, size, frameW, backing: a.backing, measure: a.measure });
  const fits = (size: number): boolean => {
    const l = at(size);
    return l.w <= TEXT_FRAME_SHARE * frameW && l.h <= TEXT_FRAME_SHARE * unitFrameHeight(a.aspect);
  };
  let lo = Math.round(MIN_TEXT_SIZE / SIZE_STEP);
  let hi = Math.round(MAX_TEXT_SIZE / SIZE_STEP);
  if (fits(MAX_TEXT_SIZE)) lo = hi;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (fits(mid * SIZE_STEP)) lo = mid;
    else hi = mid;
  }
  const maxSize = Math.round(lo * SIZE_STEP * 100) / 100;
  return { layout: at(Math.min(a.size, maxSize)), maxSize };
}

/** Black behind light letters, white behind dark ones. */
export function backingColour(hex: string): string {
  const n = Number.parseInt(hex.slice(1), 16);
  const luma = 0.299 * ((n >> 16) & 255) + 0.587 * ((n >> 8) & 255) + 0.114 * (n & 255);
  return luma > 140 ? "#000000" : "#ffffff";
}

export interface DrawStyle {
  key: TextFontKey;
  color: string;
  backing: TextBacking;
}

/**
 * Draws a layout on a canvas whose pixels are `sx` and `sy` times the unit's.
 * The canvas is cleared first, so an old picture never stays under a new one.
 */
export function drawLayout(canvas: HTMLCanvasElement, layout: TextLayout, style: DrawStyle, sx: number, sy: number): void {
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  ctx.setTransform(sx, 0, 0, sy, 0, 0);
  ctx.font = fontShorthand(style.key, layout.fontPx);
  ctx.textAlign = "left";
  ctx.textBaseline = "alphabetic";
  const back = backingColour(style.color);
  if (layout.plates.length > 0) {
    // One path, so that the plates of two lines meet without a seam.
    ctx.fillStyle = back;
    ctx.beginPath();
    for (const p of layout.plates) ctx.roundRect(p.x, p.y, p.w, p.h, p.r);
    ctx.fill();
  }
  if (layout.stroke > 0) {
    ctx.lineJoin = "round";
    ctx.lineWidth = layout.stroke;
    ctx.strokeStyle = back;
    for (const l of layout.lines) ctx.strokeText(l.text, l.x, l.y);
  }
  ctx.fillStyle = style.color;
  for (const l of layout.lines) ctx.fillText(l.text, l.x, l.y);
}

let probe: CanvasRenderingContext2D | null = null;

/** Measures with a canvas's own metrics; null where there is no canvas. */
export function canvasMeasure(key: TextFontKey): Measure | null {
  if (!probe) probe = document.createElement("canvas").getContext("2d");
  const ctx = probe;
  if (!ctx) return null;
  return (line, px) => {
    ctx.font = fontShorthand(key, px);
    const m = ctx.measureText(line);
    return {
      width: m.width,
      left: m.actualBoundingBoxLeft,
      right: m.actualBoundingBoxRight,
      ascent: m.actualBoundingBoxAscent,
      descent: m.actualBoundingBoxDescent,
    };
  };
}
