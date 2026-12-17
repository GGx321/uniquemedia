import type { TextRequest } from "../../core/types";
import { usableTexts, type TextValue } from "./textLayer";

/**
 * What a run sends for the captions: a picture each, for the ones that have
 * text, and only when the batch has a video. A picture that cannot be made
 * rejects, so the run stops rather than leave a caption out in silence.
 */
export async function textRequests(
  texts: readonly TextValue[],
  hasVideo: boolean,
  render: (t: TextValue) => Promise<Uint8Array>
): Promise<TextRequest[]> {
  if (!hasVideo) return [];
  const sent: TextRequest[] = [];
  for (const t of usableTexts(texts)) {
    sent.push({ png: await render(t), at: t.at, fromSec: t.fromSec, toSec: t.toSec });
  }
  return sent;
}
