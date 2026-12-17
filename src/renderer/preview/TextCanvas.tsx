import { memo, useEffect, useRef } from "react";
import type { TextPlacement } from "../../core/textPlace";
import { drawLayout, type DrawStyle, type TextLayout } from "../text/drawText";

/** One caption on the stage: where it lands, from the same function the render
 *  uses, and what it is drawn with. */
export interface SceneText {
  id: string;
  layout: TextLayout;
  place: TextPlacement;
  style: DrawStyle;
}

/**
 * A caption's canvas. It sits in the scaled world, so its CSS size is the
 * frame's pixels, while its bitmap has as many pixels as the screen shows it
 * with (times the device pixel ratio). The bitmap is drawn again only when
 * the layout, the look or that size changes, never when the caption is moved.
 */
export const TextCanvas = memo(function TextCanvas({
  layout,
  place,
  style,
  k,
}: {
  layout: TextLayout;
  place: TextPlacement;
  style: DrawStyle;
  /** The stage's scale: screen pixels per frame pixel. */
  k: number;
}) {
  const ref = useRef<HTMLCanvasElement | null>(null);
  const dpr = typeof window === "undefined" ? 1 : window.devicePixelRatio || 1;
  const w = Math.max(1, Math.ceil(place.w * k * dpr));
  const h = Math.max(1, Math.ceil(place.h * k * dpr));
  const { key, color, backing } = style;
  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    drawLayout(canvas, layout, { key, color, backing }, w / layout.w, h / layout.h);
  }, [layout, key, color, backing, w, h]);
  return (
    <canvas
      ref={ref}
      className="pv-text"
      width={w}
      height={h}
      style={{ left: `${place.card.x}px`, top: `${place.card.y}px`, width: `${place.w}px`, height: `${place.h}px` }}
    />
  );
});
