import { useEffect, useRef, type RefObject } from "react";
import type { Size } from "../../core/bannerPlace";
import { BACKDROP_BRIGHTNESS, BACKDROP_DOWNSCALE, backdropSize } from "../../core/frameBackdrop";
import type { FrameBlur } from "../../core/types";

/*
 * Frame mode's blurred backdrop, the way the render makes it: the footage
 * cover-fitted to the output frame, drawn at an eighth of its size, stretched
 * back over the whole frame and blurred by the copy's own sigma, mirrored and
 * coloured like the footage, darkened a little.
 * Left out on purpose: the zoom-crop, the small rotation and the tilt. Under a
 * blur this wide they cannot be seen.
 */

const px = (n: number): string => `${Number(n.toFixed(3))}px`;

/**
 * Draws the middle of the video that covers `size` into the canvas, `m` in from
 * each side, and repeats its outermost pixels into that margin. CSS blur reads
 * transparency past an element's edge and would darken the frame's edges; the
 * render's blur repeats the edge instead, and this margin gives it that.
 */
function paint(ctx: CanvasRenderingContext2D, v: HTMLVideoElement, size: Size, m: number): void {
  const vw = v.videoWidth;
  const vh = v.videoHeight;
  if (v.readyState < 2 || vw === 0 || vh === 0) return;
  const s = Math.max(size.w / vw, size.h / vh);
  const sw = size.w / s;
  const sh = size.h / s;
  ctx.imageSmoothingEnabled = true;
  ctx.drawImage(v, (vw - sw) / 2, (vh - sh) / 2, sw, sh, m, m, size.w, size.h);
  // Nearest pixel, or the one-pixel strips would mix in the empty margin.
  ctx.imageSmoothingEnabled = false;
  const c = ctx.canvas;
  const full = size.w + 2 * m;
  ctx.drawImage(c, m, m, 1, size.h, 0, m, m, size.h);
  ctx.drawImage(c, m + size.w - 1, m, 1, size.h, m + size.w, m, m, size.h);
  ctx.drawImage(c, 0, m, full, 1, 0, 0, full, m);
  ctx.drawImage(c, 0, m + size.h - 1, full, 1, 0, m + size.h, full, m);
}

/** Calls `draw` for every frame `v` shows (seeks and pauses included), until the returned stop. */
function everyFrame(v: HTMLVideoElement, draw: () => void): () => void {
  let handle = 0;
  let frame = 0;
  if (typeof v.requestVideoFrameCallback === "function") {
    const tick = (): void => {
      draw();
      handle = v.requestVideoFrameCallback(tick);
    };
    handle = v.requestVideoFrameCallback(tick);
  } else {
    const tick = (): void => {
      draw();
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
  }
  v.addEventListener("loadeddata", draw);
  v.addEventListener("seeked", draw);
  draw();
  return () => {
    v.removeEventListener("loadeddata", draw);
    v.removeEventListener("seeked", draw);
    if (handle) v.cancelVideoFrameCallback(handle);
    if (frame) cancelAnimationFrame(frame);
  };
}

/** Draws frame 0 of `url` once, from a video element of its own that is never shown. */
function firstFrame(url: string, draw: (v: HTMLVideoElement) => void): () => void {
  const v = document.createElement("video");
  v.muted = true;
  v.playsInline = true;
  v.preload = "auto";
  const toStart = (): void => {
    v.currentTime = 0;
  };
  const once = (): void => draw(v);
  v.addEventListener("loadedmetadata", toStart);
  v.addEventListener("loadeddata", once);
  v.addEventListener("seeked", once);
  v.src = url;
  return () => {
    v.removeEventListener("loadedmetadata", toStart);
    v.removeEventListener("loadeddata", once);
    v.removeEventListener("seeked", once);
    v.removeAttribute("src");
    v.load();
  };
}

export function BlurBackdrop({
  blur,
  out,
  mirror,
  filter,
  main,
  mainUrl,
}: {
  blur: FrameBlur;
  /** The output frame, in output pixels, which the stage's world is laid out in. */
  out: Size;
  mirror: boolean;
  /** The footage's colour, as CSS. */
  filter: string;
  /** The player's own video: the backdrop follows what it shows, hidden or not. */
  main: RefObject<HTMLVideoElement | null>;
  mainUrl: string;
}) {
  const ref = useRef<HTMLCanvasElement | null>(null);
  const size = backdropSize(out);
  const margin = Math.ceil((3 * blur.sigma) / BACKDROP_DOWNSCALE);
  const source = blur.source;

  useEffect(() => {
    const ctx = ref.current?.getContext("2d");
    if (!ctx) return;
    const at = { w: size.w, h: size.h };
    if (source === "firstFrame") return firstFrame(mainUrl, (v) => paint(ctx, v, at, margin));
    const v = main.current;
    if (!v) return;
    return everyFrame(v, () => paint(ctx, v, at, margin));
  }, [source, mainUrl, main, size.w, size.h, margin]);

  const kx = out.w / size.w;
  const ky = out.h / size.h;
  return (
    <canvas
      ref={ref}
      className="pv-backdrop"
      width={size.w + 2 * margin}
      height={size.h + 2 * margin}
      aria-hidden
      style={{
        left: px(-margin * kx),
        top: px(-margin * ky),
        width: px((size.w + 2 * margin) * kx),
        height: px((size.h + 2 * margin) * ky),
        transform: mirror ? "scaleX(-1)" : undefined,
        filter: `${filter ? `${filter} ` : ""}blur(${blur.sigma}px) brightness(${BACKDROP_BRIGHTNESS})`,
      }}
    />
  );
}
