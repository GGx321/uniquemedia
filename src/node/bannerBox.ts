import { m } from "../i18n";
import { bannerKeyFilter } from "../core/bannerKey";
import { cardBoxOfAlpha } from "../core/bannerCard";
import { WHOLE_PICTURE } from "../core/bannerPlace";
import { sourceToBt709 } from "../core/colour";
import { ffmpegFilters } from "./ffmpegExecutor";
import { FFMPEG, runBinary } from "./ffmpegRun";
import type { BannerKey, MediaInfo, PictureBox } from "../core/types";

/** The long side the alpha is read at: the card's edge is found to within a
 *  few thousandths of the picture, which is far below a pixel of the output. */
const LONG_SIDE = 480;
const MAX_FPS = 10;
/** About 13 MB of gray frames at the size above, however long the banner is. */
const MAX_FRAMES = 100;
/** A longer banner is judged by its beginning: decoding minutes of 4K to find a
 *  card that is there from the start would hold the pick for a quarter of a minute. */
const MAX_READ_SEC = 20;

/**
 * Where the visible card of a banner is inside its picture, in fractions of
 * it. Size and place are about the card, not the file's canvas: a green screen
 * clip is often a full 9:16 picture whose card takes only its middle.
 *
 * The alpha is made as the copy makes it, by the same conversion and the same
 * key, only on a small picture and a few frames a second, and counted by
 * `cardBoxOfAlpha`. A banner with no backdrop is all card and nothing is read.
 */
export async function findBannerBox(path: string, info: MediaInfo, key: BannerKey, signal?: AbortSignal): Promise<PictureBox> {
  if (key.mode === "opaque") return WHOLE_PICTURE;
  const k = Math.min(1, LONG_SIDE / Math.max(info.width, info.height));
  const w = Math.max(1, Math.round(info.width * k));
  const h = Math.max(1, Math.round(info.height * k));
  // Never more than MAX_FRAMES in all.
  const fps = Math.min(MAX_FPS, Math.ceil(MAX_FRAMES / Math.min(MAX_READ_SEC, Math.max(info.durationSec, 0.1))));
  const head = `fps=${fps},scale=${w}:${h}:flags=bilinear`;
  let chain: string;
  if (key.mode === "chroma") {
    // The copy keys a 4:2:0 BT.709 frame after the downscale; so does this.
    const toBt709 = sourceToBt709(info, (await ffmpegFilters()).has("zscale"));
    const keyFilter = bannerKeyFilter(key);
    chain = [head, ...(toBt709 ? [toBt709] : []), "format=yuv420p", ...(keyFilter ? [keyFilter] : []), "format=yuva420p", "alphaextract"].join(",");
  } else {
    chain = [head, "format=yuva420p", "alphaextract"].join(",");
  }
  // A decoder that keeps the alpha plane has to be named before the input.
  const decoder = key.mode === "alpha" && key.decoder ? ["-c:v", key.decoder] : [];
  const gray = await runBinary(
    FFMPEG,
    [
      "-v", "error", ...decoder, "-t", String(MAX_READ_SEC), "-i", path, "-an", "-sn", "-dn",
      "-vf", chain, "-frames:v", String(MAX_FRAMES), "-pix_fmt", "gray", "-f", "rawvideo", "-",
    ],
    signal
  ).catch((err: unknown) => {
    if (signal?.aborted) throw err;
    throw new Error(m().engine.banner.unreadable);
  });
  return cardBoxOfAlpha(gray, w, h) ?? WHOLE_PICTURE;
}
