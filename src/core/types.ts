import type { PhotoRecipe, ResolvedEdge } from "./photo/types";

export type MediaKind = "video" | "photo";

export interface MediaInfo {
  kind: MediaKind;
  durationSec: number; // 0 for photos
  width: number;
  height: number;
  hasAudio: boolean; // false for photos
  /** The picture's own length, when its stream states one. `durationSec` is the
   *  container's, which the sound often outlasts; anything that places the
   *  picture in time reads `footageSec(info)`, never this directly. */
  pictureSec?: number;
  /** How a video's numbers are to be read, as its stream states it. Set by
   *  the video probe; absent on a still and on an info built by hand, which
   *  the graph reads as BT.709, limited range, 8-bit — the form it ships. */
  color?: VideoColor;
  /** The source's frame rate, when the probe states one. Absent on a still and
   *  on an info built by hand; the metadata-only batch keeps it so a 1:1 copy
   *  does not change the cadence. */
  fps?: number;
  /** The first audio stream's sample rate in Hz, when the probe states a usable
   *  one. Absent on a still, on a clip without audio and on an info built by
   *  hand. The graph never resamples, so the output AAC keeps this rate, and the
   *  `iphone` identity writes it as the movie timescale the way CapCut does. */
  audioSampleRate?: number;
  /** The first audio stream's channel count, when the probe states it. Mixing
   *  two sounds needs it: a mono one is spread over both sides at full level
   *  instead of the 3 dB lower ffmpeg's own upmix gives. */
  audioChannels?: number;
  /** How long after the picture the first audio stream starts, in seconds, when
   *  it starts more than `AUDIO_LAG_MIN_SEC` late. Absent for sound that starts
   *  with the picture (or early, or within AAC priming), so a clip like that
   *  keeps the graph it always had. The graph pads the sound's head with it;
   *  without it a track that starts at 0.5 s would play 0.5 s early. */
  audioLagSec?: number;
}

/**
 * A video stream's colour description, in ffprobe's own names (`bt709`,
 * `smpte170m`, `arib-std-b67`, `tv`, `yuv420p10le`, ...). Each field is ""
 * when the stream does not state it, which is common: a file ffmpeg wrote
 * itself often carries no colour tags at all.
 */
export interface VideoColor {
  /** True when the probe could not state the pixel format of a codec that is
   *  often 10-bit (AV1: ffprobe 7 on macOS reports none). Absent otherwise. */
  depthUnknown?: boolean;
  pixFmt: string;
  space: string;
  transfer: string;
  primaries: string;
  range: string;
}

/** The type is derived from the list rather than written beside it, so a format
 *  can never exist in one and be missing from the other — which is what lets a
 *  host validate a `--format` argument against the real set. */
export const EXPORT_FORMATS = ["original", "reels", "feed", "square"] as const;

export type ExportFormat = (typeof EXPORT_FORMATS)[number];

export const EXPORT_DIMS: Record<Exclude<ExportFormat, "original">, { w: number; h: number }> = {
  reels: { w: 1080, h: 1920 },
  feed: { w: 1080, h: 1350 },
  square: { w: 1080, h: 1080 },
};

/**
 * How a still carries its hash shift at the frame edge.
 *
 * `crop` takes an off-centre window and scales it back up: the picture keeps
 * its texture everywhere, but 3-5% of it is gone. On a photograph that is
 * invisible; on a graphic whose content runs to the edge it is a defect — a
 * measured copy of a 1080x1920 story read "NEVER GONNA MAKE I" where the
 * original said "NEVER GONNA MAKE IT.", at a passing PDQ distance of 54,
 * because a hash cannot see that a word lost its last letter.
 *
 * `fit` shrinks the picture and pads it back to full size instead. The hash
 * moves just as far (measured 46 at 0.97 and 62 at 0.96 against the crop's 38
 * at 0.98) and nothing is lost, but on a photograph whose content reaches the
 * edge the padding reads as a visible border.
 *
 * `auto` decides from the picture. Same list-first shape as EXPORT_FORMATS, so
 * a host can validate a `--edges` argument against the real set.
 */
export const EDGE_MODES = ["crop", "fit", "auto"] as const;

export type EdgeMode = (typeof EDGE_MODES)[number];

/**
 * What a shipped file says about itself, once the source's own metadata has
 * been stripped (every graph passes `-map_metadata -1`).
 *
 * `engine` leaves the encoder's honest signature where ffmpeg puts it: `Lavf`
 * on the container, `Lavc libx264` as the compressor name, the x264 option
 * string as an SEI in the stream; JFIF plus a `Lavc` comment on a JPEG.
 * `iphone` replaces all of that with a capture identity — model, iOS, place,
 * date, lens — and scrubs every trace of the encoder, because the two side by
 * side are a stronger tell than either alone. `clean` is neither: no source
 * metadata, no device, no encoder — a file that says nothing at all.
 *
 * Same list-first shape as EXPORT_FORMATS, so a host can validate an
 * `--identity` argument against the real set.
 */
export const IDENTITY_MODES = ["engine", "iphone", "clean"] as const;

export type IdentityMode = (typeof IDENTITY_MODES)[number];

/** The modes the window offers. `engine` is for the command line only: it
 *  leaves ffmpeg's signature in the file, which no user of the app wants. */
export const WINDOW_IDENTITY_MODES = ["iphone", "clean"] as const satisfies readonly IdentityMode[];

export type WindowIdentityMode = (typeof WINDOW_IDENTITY_MODES)[number];

/** The settings of a metadata-only batch: nothing but what a file says about
 *  itself. The picture and the sound go through unchanged. */
export interface MetaOptions {
  identity: WindowIdentityMode;
  /** Video `iphone` only: also stamp a CapCut export mark. Ignored otherwise. */
  capcutMark: boolean;
}

/**
 * What the first frame of a video copy is.
 *
 * `off` leaves the footage as it is. `black` paints frame 0 pure black. `photo`
 * puts a picture there — the same picture for every copy, but run through the
 * photo recipe with the copy's own seed, so no two copies open on the same
 * bytes. Video only: a still has one frame, and replacing it would be the
 * whole picture. Same list-first shape as EXPORT_FORMATS, so a host can
 * validate a `--first-frame` argument against the real set.
 */
export const FIRST_FRAME_MODES = ["off", "black", "photo"] as const;

export type FirstFrameMode = (typeof FIRST_FRAME_MODES)[number];

/**
 * Which way the user-controlled distortion leans the picture: `h` turns it
 * around its vertical axis, `v` around its horizontal one, `both` does both.
 * Same list-first shape as EXPORT_FORMATS, so a host can validate a
 * `--distort-axis` argument against the real set.
 */
export const TILT_AXES = ["h", "v", "both"] as const;

export type TiltAxis = (typeof TILT_AXES)[number];

/**
 * What frame mode lays under the footage: `nature`, a picture drawn from the
 * bundled pack; `firstFrame`, the copy's own first frame, blurred and held;
 * `video`, the copy's own footage, blurred and playing. Same list-first shape
 * as EXPORT_FORMATS, so a host can validate the choice against the real set.
 */
export const FRAME_BACKDROPS = ["nature", "firstFrame", "video"] as const;

export type FrameBackdrop = (typeof FRAME_BACKDROPS)[number];

/** What the pipeline itself needs, regardless of media type. */
export interface UniquifyOptions {
  targetDistance: number; // Hamming distance (0..256) the copy must exceed
  identity: IdentityMode;
  /** Video `iphone` only: also stamp a CapCut/vicut export mark. Absent means off. */
  capcutMark?: boolean;
}

/** Options shared by photo and video. */
export interface PhotoCopyOptions extends UniquifyOptions {
  /**
   * «Уникализация». Absent means on. Off, nothing is drawn to make the copy
   * differ: no filters, no speed changes, no mirror, and no distance check —
   * `strength`, `allowMirror` and `targetDistance` are not read. What the user
   * asked for by name (banner, frame, first frame, distortion, format,
   * identity) still applies.
   */
  uniquify?: boolean;
  strength: number; // visual-change multiplier, ~0.5..1.5, default 1.0
  exportFormat: ExportFormat;
  allowMirror: boolean;
  edgeMode: EdgeMode;
}

/** A part of a picture, in fractions of it (0..1). */
export interface PictureBox {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** A clip laid over the finished picture: what the user chooses about it. */
export interface BannerOptions {
  path: string;
  /** When it appears, in seconds from the start of the FINISHED copy. */
  atSec: number;
  /** Loudness of the banner's own sound, 0..1. */
  volume: number;
  /** Hold the footage — picture and sound — while the banner is on screen; the
   *  copy is longer by the banner's length then. */
  pauseVideo: boolean;
  /** Size against the one fitted inside the frame. Absent means 1. */
  size?: number;
  /** Where the middle of the visible card goes, in fractions of the frame.
   *  Absent or null: where the file has it. */
  at?: { x: number; y: number } | null;
}

/**
 * How the part of a banner that is not the banner is taken away. `alpha`: the
 * file has transparency; `decoder` names the decoder that reads it when
 * ffmpeg's default one would drop it. `chroma`: a flat backdrop of `color`
 * (`0xRRGGBB`) is keyed out. `opaque`: neither, the frame is laid as it is.
 */
export type BannerKey =
  | { mode: "alpha"; decoder: "libvpx-vp9" | "libvpx" | null }
  | { mode: "chroma"; color: string }
  | { mode: "opaque" };

/** The banner with everything only its file can tell. */
export interface ResolvedBanner extends BannerOptions {
  info: MediaInfo;
  key: BannerKey;
  /** The visible card inside the banner's picture; set when the banner is moved or resized. */
  box?: PictureBox;
}

/** A caption laid over the finished picture. */
export interface TextLayer {
  /** A PNG with transparency, drawn for a frame whose shorter side is TEXT_REF_SIDE. */
  path: string;
  /** The picture's own pixels. */
  w: number;
  h: number;
  at: { x: number; y: number }; // its middle, fractions of the frame
  /** Seconds from the start of the FINISHED copy; `toSec` null: to the end. */
  fromSec: number;
  toSec: number | null;
}

/** A caption as the window sends it: the picture itself, not yet a file. */
export interface TextRequest {
  /** A PNG with transparency, drawn for a frame whose shorter side is TEXT_REF_SIDE. */
  png: Uint8Array;
  at: { x: number; y: number };
  fromSec: number;
  toSec: number | null;
}

export interface CopyOptions extends PhotoCopyOptions {
  keepTrendAudio: boolean;
  firstFrame: FirstFrameMode;
  /**
   * The picture `firstFrame: "photo"` puts on frame 0. Null in the other two
   * modes; in `photo` mode it has to be a path, and that is checked where the
   * options enter — the CLI parser, the batch handler, the route — rather
   * than encoded in the type, because a host builds these from a form whose
   * cover field can legitimately be empty until the mode asks for it.
   */
  coverPath: string | null;
  /** Put each copy in a frame over a background (`frameBackdrop`). */
  frame: boolean;
  /** Frame mode only: seconds of the footage's own time during which only the
   *  background is seen. The footage and its sound run from the start of the
   *  copy, hidden, and the picture fades in at this moment from wherever it
   *  has got to; the copy is no longer for it. Absent means 0: no delay and
   *  no fade. */
  frameDelaySec?: number;
  /** Frame mode only: what is under the footage. Absent means `nature`. */
  frameBackdrop?: FrameBackdrop;
  /** Video only: the footage's own loudness over the whole copy, 0..1.
   *  Absent means 1. The banner's sound is not affected by it. */
  videoVolume?: number;
  /** Video only: a promo clip laid over the copy. Absent or null means none. */
  banner?: BannerOptions | null;
  /** Video only: captions laid over the finished picture, in their order. */
  texts?: TextLayer[];
  /** Video only: lean every copy in perspective («distortion»). Off leaves the
   *  recipe exactly as it is without the mode. */
  distortion: boolean;
  /** Which axis the lean is on. Read only when `distortion` is on. */
  distortionAxis: TiltAxis;
  /** The slider, 0..1: the fraction of the maximum lean. The sign (which edge
   *  recedes) and a 70-100% spread are drawn per copy from the seed. */
  distortionStrength: number;
}

/**
 * The cover with everything the sampler cannot find out for itself: the edge
 * mode decided from the pixels (`auto` is answered where the image is, exactly
 * as it is for a photo batch) and the image's own dimensions, which the cover's
 * spatial chain is built against.
 */
export interface ResolvedCover {
  path: string;
  edge: ResolvedEdge;
  info: MediaInfo;
}

export type ResolvedFirstFrame =
  | { mode: "off" }
  | { mode: "black" }
  | { mode: "photo"; cover: ResolvedCover };

/**
 * What the video sampler actually takes. `firstFrame` and `coverPath` are
 * replaced by the resolved form rather than carried beside it, for the same
 * reason `ResolvedPhotoOptions` replaces `edgeMode`: the sampler is a pure
 * function of numbers that never opens a file, and a mode that still needs a
 * file read cannot reach it by mistake.
 */
export interface ResolvedCopyOptions
  extends Omit<CopyOptions, "firstFrame" | "coverPath" | "frame" | "frameDelaySec" | "frameBackdrop" | "banner"> {
  firstFrame: ResolvedFirstFrame;
  banner?: ResolvedBanner;
  /** Present when the copies go "in a frame": the pack the sampler draws each
   *  copy's background from. Absent means frame mode is off. */
  frame?: ResolvedFrame;
}

/** The background images frame mode draws from, listed where the files are. */
export interface ResolvedFrame {
  /** Listed for `nature` only; the blurred backdrops read no pack and leave it empty. */
  backgrounds: string[];
  /** See `CopyOptions.frameDelaySec`; absent means 0. */
  delaySec?: number;
  /** Absent means `nature`: a background from `backgrounds`. */
  backdrop?: Exclude<FrameBackdrop, "nature">;
}

/** The copy's own footage under the frame, blurred. `sigma` is the Gaussian's
 *  spread in OUTPUT pixels at the full canvas size, however the graph gets
 *  there; the preview's CSS blur takes it in the same units. */
export interface FrameBlur {
  source: Exclude<FrameBackdrop, "nature">;
  sigma: number;
}

/**
 * Where the finished video sits in frame mode: scaled to `w`x`h` and placed at
 * `x`,`y` on the canvas (the export format's size), over `background` or over
 * its own footage blurred (`blur`), never both. All four numbers are even, and
 * `x + w`/`y + h` never pass the canvas.
 */
export type FrameSpec = FrameBox &
  ({ background: string; blur?: never } | { blur: FrameBlur; background?: never });

/** The part of a FrameSpec that is the same whatever lies under the footage. */
export interface FrameBox {
  w: number;
  h: number;
  x: number;
  y: number;
  /** True when the footage is fitted inside the box with no crop (the `original`
   *  format, whose picture has no 9:16 shape to be cropped to); false when it
   *  was already cropped to the canvas and just fills the box. */
  fit: boolean;
  /** Seconds of the footage's own time it stays hidden under the background
   *  before it fades in. Absent: none. */
  delaySec?: number;
}

/**
 * What a host (Electron IPC, the CLI) hands in to start a batch, before the
 * media kind has been decided from the file itself. `keepTrendAudio` is
 * optional because a still has no sound: the photo UI never produces it, and
 * should the file turn out to be footage after all, the video path resolves its
 * absence to a definite `false` rather than passing `undefined` to a sampler.
 */
export type StartOptions = PhotoCopyOptions & {
  keepTrendAudio?: boolean;
  firstFrame?: FirstFrameMode;
  coverPath?: string | null;
  /** Video only: put each copy in a frame over a background (`frameBackdrop`). */
  frame?: boolean;
  frameDelaySec?: number;
  frameBackdrop?: FrameBackdrop;
  videoVolume?: number;
  banner?: BannerOptions | null;
  texts?: TextLayer[];
  /** Video only: the distortion mode. Optional like the flags above; the video
   *  path resolves an absence to off, axis `h`, strength 0. */
  distortion?: boolean;
  distortionAxis?: TiltAxis;
  distortionStrength?: number;
};

export interface Operation {
  id: string;
  params: Record<string, number | boolean | string>;
}

export interface SpeedSegment {
  fraction: number; // portion of source duration; fractions sum to ~1
  speed: number;    // playback speed for this segment (ffmpeg-safe 0.5..2.0)
}

/**
 * What frame 0 of a rendered copy is, as the graph reads it.
 *
 * The `photo` arm carries the cover's own recipe: drawn by the photo sampler
 * from the copy's seed and intensity on an rng instance of its own, so it is
 * different for every copy and the video draws are not moved by it. It also
 * carries the cover's dimensions, so that the graph is a pure function of the
 * recipe and the source's info — the render does not go back to the file for
 * a number the route already read.
 */
export type FirstFrame =
  | { mode: "off" }
  | { mode: "black" }
  | { mode: "photo"; path: string; info: MediaInfo; recipe: PhotoRecipe };

export interface Recipe {
  seed: number;
  intensity: number; // 1.0 baseline; raised on auto-strengthen
  exportFormat: ExportFormat;
  keepTrendAudio: boolean;
  /** Copied straight from the options, never drawn — as `firstFrame`'s mode
   *  below is: two recipes from the same seed that differ in a setting
   *  differ in that field alone. */
  identity: IdentityMode;
  /** The mode is copied straight from the options, never drawn: a recipe
   *  with it off and one with it on differ in this field alone for the same
   *  seed. The cover recipe inside the `photo` arm is drawn — on its own rng
   *  stream, so the rest of the recipe stays what it was. */
  firstFrame: FirstFrame;
  /** Frame mode: set only when the mode is on. Drawn per copy on an rng of its
   *  own, so the rest of the recipe is what it is with the mode off. */
  frame?: FrameSpec;
  /** Set only when there is one, like `frame`: a recipe without it renders
   *  with exactly the arguments it always had. */
  banner?: ResolvedBanner;
  /** Set only when there are captions, for the same reason. */
  texts?: TextLayer[];
  /** Set only when it is not 1, for the same reason. */
  videoVolume?: number;
  segments: SpeedSegment[];
  video: Operation[];
  audio: Operation[];
}

export interface VerifyResult {
  minDistance: number;
  passed: boolean;
  perFrame: number[];
}
