import { MAX_TEXT_PIXELS, MAX_TEXT_PNG_BYTES, MAX_TEXT_SIDE } from "../../core/limits";
import { m } from "../../i18n";
import { canvasMeasure, drawLayout, layoutText, unitFrameWidth } from "./drawText";
import { loadFace } from "./fontsReady";
import type { TextValue } from "./textLayer";

/** A caption that cannot be drawn; the message is a sentence for the user. */
export class TextPictureError extends Error {}

/**
 * The caption as the file gets it: a PNG at full size, in the unit the engine
 * places it in. `aspect` is the previewed video's shape, the one the wrapping
 * was laid out for in the window.
 */
export async function renderTextPng(t: TextValue, aspect: number): Promise<Uint8Array> {
  await loadFace(t.font, t.text);
  const measure = canvasMeasure(t.font);
  if (!measure) throw new TextPictureError(m().text.notDrawn);
  const layout = layoutText({ text: t.text, size: t.size, frameW: unitFrameWidth(aspect), backing: t.backing, measure });
  if (layout.w <= 0 || layout.h <= 0) throw new TextPictureError(m().text.notDrawn);
  if (layout.w > MAX_TEXT_SIDE || layout.h > MAX_TEXT_SIDE || layout.w * layout.h > MAX_TEXT_PIXELS) {
    throw new TextPictureError(m().text.tooBig);
  }
  const canvas = document.createElement("canvas");
  canvas.width = layout.w;
  canvas.height = layout.h;
  drawLayout(canvas, layout, { key: t.font, color: t.color, backing: t.backing }, 1, 1);
  const blob = await new Promise<Blob | null>((done) => canvas.toBlob(done, "image/png"));
  if (!blob) throw new TextPictureError(m().text.notDrawn);
  if (blob.size > MAX_TEXT_PNG_BYTES) throw new TextPictureError(m().text.tooBig);
  return new Uint8Array(await blob.arrayBuffer());
}
