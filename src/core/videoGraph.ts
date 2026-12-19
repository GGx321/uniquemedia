import { FRAGMENTS } from "./filters";
import { photoChain } from "./photo/filterGraph";
import { bannerKeyFilter } from "./bannerKey";
import { isBannerMoved, placeBanner, WHOLE_PICTURE, type BannerPlacement } from "./bannerPlace";
import { sourceToBt709 } from "./colour";
import { placeText } from "./textPlace";
import { FRAME_FADE_SEC, type Timeline } from "./timeline";
import { boundaries, bannerInput, heldFrame, num, splitLabels, textInput } from "./graphCommon";
import { backdropLine } from "./frameBackdrop";
import { EXPORT_DIMS, type FirstFrame, type MediaInfo, type Recipe, type ResolvedBanner } from "./types";

/** Spatial filter chain (everything except per-segment speed). Applied once to
 *  the source before it is split into time segments, and after the source is
 *  brought to BT.709 SDR limited 8-bit, which every op below assumes. */
function spatialChain(recipe: Recipe, info: MediaInfo, zscale: boolean): string {
  const parts: string[] = [];
  const toBt709 = sourceToBt709(info, zscale);
  if (toBt709) parts.push(toBt709);
  for (const op of recipe.video) {
    if (op.id === "encode") continue;
    const frag = FRAGMENTS[op.id]?.(op.params, info);
    if (frag) parts.push(frag);
  }
  // Frame mode over `original` fits the footage into its box later instead.
  if (recipe.exportFormat !== "original" && !recipe.frame?.fit) {
    const { w, h } = EXPORT_DIMS[recipe.exportFormat];
    parts.push(`scale=${w}:${h}:force_original_aspect_ratio=increase`);
    parts.push(`crop=${w}:${h}`);
  } else {
    // Keep native size but force even dimensions — libx264 (yuv420p) requires
    // width/height divisible by 2, and a source can be odd (e.g. 1081x1351).
    parts.push("crop=trunc(iw/2)*2:trunc(ih/2)*2");
  }
  parts.push("setsar=1");
  return parts.join(",");
}

/**
 * Paints the first output frame black. Goes on the concat OUTPUT so it is the
 * first frame of the file whatever speed the first segment runs at; `n` is the
 * frame index within this filter and restarts at 0 after the concat.
 *
 * The `fps=` in front of it is not optional. The encode applies `-r <fps>
 * -fps_mode cfr` after the graph, and on a source slower than the target that
 * duplicates frames to reach CFR — a black frame among them would be duplicated
 * into two or three. Converting to the target rate inside the graph makes `n`
 * count output frames, and leaves the `-r` that follows nothing to duplicate.
 */
const blackFirstFrame = (fps: number): string =>
  `,fps=${fps},drawbox=x=0:y=0:w=iw:h=ih:color=black:t=fill:enable='eq(n,0)'`;

/**
 * Fits the cover to the video: the smallest same-aspect frame that covers the
 * video's, so the overlay's centring crops the excess off two opposite edges
 * and never leaves a bar. Zero crop when the aspects already match.
 *
 * `scale2ref` rather than a `scale=W:H` with a number computed here, because
 * the video's size is not always a number this module knows. `reels`/`feed`/
 * `square` are EXPORT_DIMS, but `original` is whatever `rotate`'s `ow=rotw`
 * left after the even-crop — measured 1082x1920 from a 1080x1920 source at
 * 0.05°, the top of the baseline draw — and a cover fitted to 1080 would leave
 * a sliver of footage down one side of frame 0. Reading the size off the
 * stream is the one way to reuse the spatial chain's answer without
 * re-deriving ffmpeg's rounding.
 *
 * Mind scale2ref's naming: `iw`/`ih` are the REFERENCE (the video) and
 * `main_w`/`main_h` the input being scaled (the cover). The products are exact
 * integers, so a same-aspect cover comes out at the video's size exactly.
 */
const COVER_FIT =
  "scale2ref=w='max(iw,ceil(ih*main_w/main_h))':h='max(ih,ceil(iw*main_h/main_w))'";

/**
 * Lays the fitted cover over frame 0 and nothing else. Centred, so a cover
 * larger than the frame (the fit's excess) is cropped evenly. `eof_action=
 * repeat` keeps a one-frame input alive for the whole clip; `enable` decides
 * where it shows, and `n` is the main input's frame index — the concat output
 * at the target rate, which is what the `fps=` in front is for.
 */
const COVER_OVERLAY = "overlay=x=(W-w)/2:y=(H-h)/2:eof_action=repeat:enable='eq(n,0)'";

/**
 * The cover branch: the concat output is rated (the same duplication trap as
 * the black frame), the cover goes through the photo chain at its own size on
 * `[1:v]`, is fitted against the rated stream and laid over its first frame.
 */
function coverFirstFrame(
  cover: Extract<FirstFrame, { mode: "photo" }>,
  fps: number
): { tail: string; lines: string[] } {
  return {
    tail: `,fps=${fps}[vc]`,
    lines: [
      `[1:v]${photoChain(cover.recipe, cover.info)},scale=out_color_matrix=bt709:out_range=tv,format=yuv420p[c0]`,
      `[c0][vc]${COVER_FIT}[cover][vref]`,
      `[vref][cover]${COVER_OVERLAY}[outv]`,
    ],
  };
}

/**
 * A video stream under construction: a filter chain whose output has no label
 * yet. `inline` says the chain can simply go on with `,filter` (the speed
 * concat can; a composed picture's overlay is closed with a label first, as it
 * always was). `rated` says its frames are already at the output rate, so a
 * later stage does not have to rate them again.
 */
interface Chain {
  text: string;
  inline: boolean;
  rated: boolean;
}

/** Closes the chain with `name` and returns the label. */
function closeAs(c: Chain, name: string, lines: string[]): string {
  lines.push(`${c.text}[${name}]`);
  return name;
}

/** The chain with `filters` after it; a chain that is not inline is closed as
 *  `via` first. */
function extend(c: Chain, filters: string, via: string, lines: string[]): string {
  return c.inline ? `${c.text},${filters}` : `[${closeAs(c, via, lines)}]${filters}`;
}

/** The frame the banner is fitted inside. */
export function outputSize(recipe: Recipe, info: MediaInfo): { w: number; h: number } {
  if (recipe.exportFormat !== "original" || recipe.frame) {
    return EXPORT_DIMS[recipe.exportFormat === "original" ? "reels" : recipe.exportFormat];
  }
  return { w: Math.trunc(info.width / 2) * 2, h: Math.trunc(info.height / 2) * 2 };
}

/** Where a moved banner lands, in the frame the recipe renders. */
function bannerPlacement(recipe: Recipe, banner: ResolvedBanner, info: MediaInfo): BannerPlacement {
  const picture = { w: banner.info.width, h: banner.info.height };
  // A moved banner with no card is a programming error; the whole picture is the safe reading.
  return placeBanner(outputSize(recipe, info), picture, banner.box ?? WHOLE_PICTURE, banner);
}

/** `+12` or `-12`, so an offset reads as part of the centring expression. */
const offset = (n: number): string => `${n < 0 ? "-" : "+"}${Math.abs(n)}`;

/**
 * The banner's picture, brought to BT.709 like the footage, cut out of its
 * backdrop and timed to appear at `startSec` of the finished copy. It is keyed
 * AFTER the downscale, so a fringe the scaling makes is inside the key. No
 * `despill`: it turns gold orange.
 *
 * An alpha banner keeps its alpha through the colour conversion by taking it
 * off and putting it back: the conversion ends in an opaque format.
 */
function bannerVideo(
  recipe: Recipe,
  banner: ResolvedBanner,
  info: MediaInfo,
  fps: number,
  zscale: boolean,
  startSec: number,
  placed: BannerPlacement | null,
  lines: string[]
): void {
  const i = bannerInput(recipe);
  const { w, h } = outputSize(recipe, info);
  const toBt709 = sourceToBt709(banner.info, zscale);
  const key = banner.key;
  // A moved banner is scaled once, straight to the size it is laid at.
  const fit = placed
    ? `fps=${fps},scale=${placed.w}:${placed.h}:flags=lanczos`
    : `fps=${fps},scale=${w}:${h}:force_original_aspect_ratio=decrease:force_divisible_by=2:flags=lanczos`;
  const tail = `setpts=PTS-STARTPTS+${num(startSec)}/TB[bn]`;
  if (key.mode === "alpha") {
    let src = `[${i}:v]`;
    if (toBt709) {
      lines.push(`${src}format=yuva420p,split[bc][ba]`, `[ba]alphaextract[bal]`, `[bc]${toBt709}[bcc]`);
      src = "[bcc][bal]alphamerge,";
    }
    lines.push(`${src}${fit},format=yuva420p,${tail}`);
  } else {
    const keyFilter = bannerKeyFilter(key);
    const keyed = keyFilter ? `,${keyFilter}` : "";
    lines.push(`[${i}:v]${toBt709 ? toBt709 + "," : ""}${fit}${keyed},${tail}`);
  }
}

/**
 * One caption, brought to the picture's colours and scaled to the size it is
 * laid at. The PNG is full-range RGB with straight alpha. Two things go wrong
 * if it is left to the defaults:
 *  - the conversion to YUV takes BT.601 and full range, and a #ff3b30 caption
 *    comes out another red; it has to say BT.709 limited range;
 *  - scaling straight alpha mixes in the black of the transparent pixels and
 *    leaves a dark outline round the letters, so the colour is multiplied by
 *    its alpha before the scale and divided again after it (both want `gbrap`).
 */
function textVideo(input: number, size: { w: number; h: number }, label: string, lines: string[]): void {
  lines.push(
    `[${input}:v]format=gbrap,premultiply=inplace=1,scale=${size.w}:${size.h}:flags=lanczos,unpremultiply=inplace=1,` +
      `scale=out_color_matrix=bt709:out_range=tv,format=yuva420p[${label}]`
  );
}

/**
 * The captions over the finished picture, in their order. Each is one more
 * input held for the whole copy (`eof_action=repeat`) and shown only in its
 * time, `[from, to)`; one that is on for the whole copy has no `enable`.
 * Placed from the centre, like the banner, so that a rotated «original» frame
 * a pixel wider than `outputSize` does not move it.
 */
function overCaptions(recipe: Recipe, info: MediaInfo, tl: Timeline, start: Chain, lines: string[]): Chain {
  let cur = start;
  (recipe.texts ?? []).forEach((text, k) => {
    const base = closeAs(cur, `vt${k}`, lines);
    const { w, h, dx, dy } = placeText(outputSize(recipe, info), { w: text.w, h: text.h }, text.at);
    const picture = `tp${k}`;
    textVideo(textInput(recipe, k), { w, h }, picture, lines);
    const time = tl.texts?.[k];
    const always = !time || (time.startSec <= 0 && time.endSec >= tl.totalSec);
    const enable = always ? "" : `:enable='gte(t,${num(time.startSec)})*lt(t,${num(time.endSec)})'`;
    cur = {
      text: `[${base}][${picture}]overlay=x=(W-w)/2${offset(dx)}:y=(H-h)/2${offset(dy)}:eof_action=repeat${enable}`,
      inline: false,
      rated: cur.rated,
    };
  });
  return cur;
}

/**
 * Video graph, in stages: speed segments -> frame composition (delay + fade) ->
 * pause -> banner -> captions -> first frame. The first frame comes LAST: a pause upstream
 * of it would hold the black or cover frame for the banner's whole length.
 * Each stage takes the chain before it and hands back the one it makes, so a
 * recipe that uses none of the later stages gets the lines it always had.
 */
export function videoComplex(recipe: Recipe, info: MediaInfo, fps: number, zscale: boolean, tl: Timeline): string {
  const n = recipe.segments.length;
  const b = boundaries(recipe, info);
  const spatial = spatialChain(recipe, info, zscale);
  const lines = [`[0:v]${spatial ? spatial + "," : ""}split=${n}${splitLabels("v", n)}`];
  recipe.segments.forEach((seg, i) => {
    lines.push(
      `[v${i}]trim=start=${b[i].toFixed(3)}:end=${b[i + 1].toFixed(3)},` +
        `setpts=(PTS-STARTPTS)/${seg.speed}[s${i}]`
    );
  });
  const ff = recipe.firstFrame;
  let cur: Chain = { text: `${splitLabels("s", n)}concat=n=${n}:v=1:a=0`, inline: true, rated: false };

  const fr = recipe.frame;
  if (fr) {
    // The finished video is scaled down and laid over the background; the
    // first-frame branch then works on the composed picture. The background
    // input follows the cover's, if there is one.
    const { w: W, h: H } = EXPORT_DIMS[recipe.exportFormat === "original" ? "reels" : recipe.exportFormat];
    // Fitted footage is smaller than its box on one axis; centre it in the box
    // on even coordinates (the overlay's own w/h are the scaled footage's).
    const scaleTo = fr.fit
      ? `scale=${fr.w}:${fr.h}:force_original_aspect_ratio=decrease:force_divisible_by=2`
      : `scale=${fr.w}:${fr.h}`;
    const at = fr.fit
      ? `x=${fr.x}+floor((${fr.w}-w)/4)*2:y=${fr.y}+floor((${fr.h}-h)/4)*2`
      : `x=${fr.x}:y=${fr.y}`;
    // With a delay the footage runs from the start, hidden: it comes in on its
    // own alpha at the delay, from wherever it has got to (a fade keeps the
    // alpha at 0 before its start).
    const delayed =
      tl.revealSec > 0 ? `,format=yuva420p,fade=t=in:st=${num(tl.revealSec)}:d=${FRAME_FADE_SEC}:alpha=1` : "";
    const boxed = `${scaleTo},setsar=1${delayed}`;
    if (fr.blur) {
      // The footage is split once it is at the output rate: one branch is the
      // box, the other the blurred canvas under it (see `frameBackdrop.ts`).
      lines.push(
        `${extend(cur, `fps=${fps},split=2`, "vcat", lines)}[vfg][vbd]`,
        `[vfg]${boxed}[vsm]`,
        backdropLine(fr.blur, { w: W, h: H }, fps, "vbd", "bg")
      );
    } else {
      lines.push(
        `${extend(cur, `fps=${fps},${boxed}`, "vcat", lines)}[vsm]`,
        // The background is a JPEG (full-range BT.601); the video is BT.709
        // limited range, and the overlay would read the JPEG's numbers as
        // BT.709 and come out darker. It is scaled, converted and cached as ONE
        // frame (`loop` replays it) so the still is not decoded and scaled again
        // for every frame of the clip.
        `[${ff.mode === "photo" ? 2 : 1}:v]scale=${W}:${H}:force_original_aspect_ratio=increase:in_range=pc:in_color_matrix=bt601:out_range=tv:out_color_matrix=bt709,` +
          `crop=${W}:${H},setsar=1,format=yuv420p,loop=loop=-1:size=1,setpts=N/(${fps}*TB),fps=${fps}[bg]`
      );
    }
    cur = { text: `[bg][vsm]overlay=${at}:shortest=1`, inline: false, rated: true };
  }

  const rate = (c: Chain): Chain =>
    c.rated ? c : { text: extend(c, `fps=${fps}`, "vcat", lines), inline: true, rated: true };

  const banner = recipe.banner;
  const bt = tl.banner;
  if (banner && bt) {
    if (bt.pauses) {
      // Frame-snapped, so the held picture, the held sound and the banner agree.
      // `start` counts from 1: it holds the frame BEFORE the index it names, so
      // the frame shown at the pause point is the one held (measured).
      const hold = `loop=loop=${Math.round(bt.durationSec * fps)}:size=1:start=${heldFrame(bt.startSec, tl, fps) + 1}`;
      cur = { text: extend(rate(cur), `${hold},setpts=N/(${fps}*TB)`, "vbase", lines), inline: true, rated: true };
    }
    const main = closeAs(rate(cur), "vmain", lines);
    const placed = isBannerMoved(banner) ? bannerPlacement(recipe, banner, info) : null;
    bannerVideo(recipe, banner, info, fps, zscale, Math.round(bt.startSec * fps) / fps, placed, lines);
    // From the centre on purpose: a rotated «original» frame is a pixel or two
    // wider than `outputSize`, and an offset from the centre absorbs that.
    const pos = placed
      ? `x=(W-w)/2${offset(placed.dx)}:y=(H-h)/2${offset(placed.dy)}`
      : "x=(W-w)/2:y=(H-h)/2";
    cur = { text: `[${main}][bn]overlay=${pos}:eof_action=pass`, inline: false, rated: true };
  }

  // A caption with a time comes and goes on the output's own frames: switched
  // on the source's, it would be up to two frames late after the conversion.
  const timed = recipe.texts?.some((t) => t.fromSec > 0 || t.toSec !== null) ?? false;
  cur = overCaptions(recipe, info, tl, timed ? rate(cur) : cur, lines);

  if (ff.mode === "black") {
    lines.push(`${extend(cur, blackFirstFrame(fps).slice(1), "vfr", lines)}[outv]`);
  } else if (ff.mode === "photo") {
    // The chain is rated first (the same duplication trap as the black frame).
    lines.push(`${rate(cur).text}[vc]`, ...coverFirstFrame(ff, fps).lines);
  } else {
    lines.push(`${cur.text}[outv]`);
  }
  return lines.join(";");
}
