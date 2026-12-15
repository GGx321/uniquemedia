import type { BannerKey } from "./types";

/**
 * The filter that takes a banner's flat backdrop away, or null when the banner
 * needs none. Shared by the copy's graph and the preview proxy so the two
 * cannot disagree about what the banner looks like.
 *
 * 0.25 / 0.08 is measured on both sides: a tighter similarity (0.22) leaves a
 * green fringe on the banner's edges, a looser one (0.28) lets the footage show
 * through pale gold (#ffe680 came out at alpha 175, #d4af37 at 216). `despill`
 * is left out on purpose: it turns the gold orange.
 */
export function bannerKeyFilter(key: BannerKey): string | null {
  return key.mode === "chroma" ? `chromakey=${key.color}:0.25:0.08` : null;
}
