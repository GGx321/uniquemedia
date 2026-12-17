import { fontShorthand, type TextFontKey } from "./fonts";

/**
 * Waits for the faces `text` needs. The font files are split by unicode range,
 * so a face is not there until something asks for the letters. A face that
 * cannot be loaded does not stop the drawing: the stack's next one is used.
 * One file's failure rejects at once, so the others are still waited for, or
 * the text would be measured before they come.
 */
export async function loadFace(key: TextFontKey, text: string): Promise<void> {
  try {
    await document.fonts?.load(fontShorthand(key, 100), text);
  } catch {
    await document.fonts?.ready;
  }
}
