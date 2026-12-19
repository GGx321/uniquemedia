import { copyLengthSec, recipeTimeline } from "./timeline";
import { audioComplex, outputAudioChannels, outputAudioRate } from "./audioGraph";
import { outputSize, videoComplex } from "./videoGraph";
import type { MediaInfo, Recipe } from "./types";

// The ffmpeg argument list of a video copy. The picture graph is in
// `videoGraph.ts`, the sound graph in `audioGraph.ts`; what they share is in
// `graphCommon.ts`. This file puts them together with the encoder's settings.

/** The banner is the graph's last input; an alpha one names the decoder that
 *  keeps its transparency, which has to come before its `-i`. */
function bannerInputArgs(recipe: Recipe): string[] {
  const b = recipe.banner;
  if (!b) return [];
  const decoder = b.key.mode === "alpha" ? b.key.decoder : null;
  return [...(decoder ? ["-c:v", decoder] : []), "-i", b.path];
}

/** The captions follow the banner, one single-frame picture each. */
function textInputArgs(recipe: Recipe): string[] {
  return (recipe.texts ?? []).flatMap((t) => ["-i", t.path]);
}

/** A size cap of our own choosing, not a platform limit (Instagram takes far
 *  larger uploads): copies are kept small to move and store, so the bitrate
 *  is capped so that the encode can't exceed it. */
const MAX_FILE_MB = 50;

/**
 * Hard ceiling on the video bitrate, in kbit/s. It was lifted to 12000 once to
 * test whether a higher bitrate earns more views; it does not, and the files
 * got heavier, so the ceiling is back at 4000. Constrained CRF: a static scene
 * still gets only what it needs, and the ceiling catches motion. Long clips are
 * held lower still by the 50 MB file cap below.
 */
const MAX_VIDEO_KBPS = 4000;

/** Audio bitrate used when the recipe carries none: normal stereo AAC. */
const DEFAULT_AUDIO_KBPS = 192;

/** VBV window in seconds: `-bufsize` is `-maxrate` times this. */
const VBV_WINDOW_SEC = 2;

/** Macroblocks in the encoded frame: what H.264 levels are measured in. Sized
 *  by `outputSize`, the way the graph sizes its output. (A
 *  rotate's `ow=rotw` can add a pixel or two to that; it moves the count by a
 *  macroblock row at most, and only at the very edge of the 4.1 window.) */
function outputMacroblocks(recipe: Recipe, info: MediaInfo): number {
  const { w, h } = outputSize(recipe, info);
  return Math.ceil(w / 16) * Math.ceil(h / 16);
}

/** MB counts bounding level 4.1 for the frames CapCut writes it for: above 720p
 *  (3600 MBs, level 3.1's frame cap) up to 1920x1080 (8192, level 4.1's cap). */
const LEVEL_41_MIN_MBS_EXCLUSIVE = 3600;
const LEVEL_41_MAX_MBS = 8192;

/** Keyframe spacing of a CapCut-for-Mac export, in frames, at 30 and 59.94 fps. */
const CAPCUT_KEYFRAME_INTERVAL = 30;

/** The video media timescale of the reference, in ticks a second. */
const IPHONE_VIDEO_TIMESCALE = 600;

/** Which encoder makes the video. The Apple one only takes effect for the
 *  `iphone` identity: the file it copies was written by VideoToolbox. */
export type VideoEncoder = "x264" | "apple";

/** What the recipe and the source leave of the encoder's budget. */
function encodeBudget(recipe: Recipe, info: MediaInfo) {
  const enc = recipe.video.find((o) => o.id === "encode")?.params ?? {};
  const fps = Number(enc.fps ?? 30);
  const aBitrate = Number(enc.audioKbps ?? DEFAULT_AUDIO_KBPS);

  // Two ceilings, the lower one wins. The 50 MB bound: total bits for ~46 MB
  // (8% safety margin) minus the audio track, per second — it only binds on a
  // clip long enough for 4000k to overflow the file cap (from roughly 90 s).
  const tl = recipeTimeline(recipe, info);
  const audio = audioComplex(recipe, info, fps, tl);
  const audioKbps = audio !== null ? aBitrate : 0;
  // No floor: the cap wins for any duration, or a very long clip would
  // overflow 50 MB (1 kbit/s only keeps the flag valid when audio eats it all).
  const fileCapKbps = Math.max(
    1,
    Math.floor((MAX_FILE_MB * 1024 * 8 * 0.92) / Math.max(1, copyLengthSec(recipe, info))) - audioKbps
  );
  const capKbps = Math.min(MAX_VIDEO_KBPS, fileCapKbps);
  return { enc, fps, aBitrate, tl, audio, audioKbps, capKbps };
}

/** How far above its target VideoToolbox may land over a long clip, container
 *  included. Real footage stays within 5 % or so. */
const APPLE_OVERSHOOT = 1.1;

/** The size above which an Apple copy is made again with x264: its rate with a
 *  little to spare and one VBV buffer for a short clip, and never more than the
 *  50 MB. Bigger means the encoder ignored its target, as it does on noise. */
export function maxCopyBytes(recipe: Recipe, info: MediaInfo): number {
  const { audioKbps, capKbps } = encodeBudget(recipe, info);
  const seconds = Math.max(1, copyLengthSec(recipe, info));
  const kbit = (capKbps + audioKbps) * seconds * APPLE_OVERSHOOT + capKbps * VBV_WINDOW_SEC;
  return Math.min(MAX_FILE_MB * 1024 * 1024, Math.floor((kbit * 1000) / 8));
}

/** VideoToolbox has no constant quality under a ceiling, only an average rate.
 *  It gets the ceiling from 720p (3600 MBs) up, where x264 uses it on footage
 *  with motion, and less below: a 480p copy at 4000k weighs twice what x264
 *  makes of the same quality. */
const APPLE_FULL_RATE_MBS = 3600;
const APPLE_SIZE_EXPONENT = 0.75;

/** More than two channels do not survive `aac_at` in this ffmpeg: the rear pair
 *  of a four-channel sound comes out silent, 7.1 loses its bass channel. */
const APPLE_MAX_CHANNELS = 2;

function appleTargetKbps(mbs: number, capKbps: number): number {
  const scaled = MAX_VIDEO_KBPS * Math.pow(Math.min(1, mbs / APPLE_FULL_RATE_MBS), APPLE_SIZE_EXPONENT);
  return Math.max(1, Math.floor(Math.min(scaled, capKbps)));
}

/**
 * `zscale` says whether the running ffmpeg has the zscale filter, which the
 * conversion of a non-BT.709 source uses (see `sourceToBt709`). Both bundled
 * builds have it; the executor asks the binary rather than assuming.
 */
export function buildArgs(recipe: Recipe, info: MediaInfo, zscale = true, encoder: VideoEncoder = "x264"): string[] {
  const { enc, fps, aBitrate, tl, audio, capKbps } = encodeBudget(recipe, info);
  const crf = String(enc.crf ?? 21);
  const preset = String(enc.preset ?? "medium");
  const gop = Number(enc.gop ?? 60);
  const keyintMin = Number(enc.keyintMin ?? 30);

  const video = videoComplex(recipe, info, fps, zscale, tl);
  const complex = audio !== null ? `${video};${audio}` : video;
  // The cover is the graph's second input, named here so the executor's
  // `-i <source>` is followed by `-i <cover>` and `[1:v]` means the still.
  // Frame mode's background is the next input after it, a single frame the
  // graph loops itself; a blurred backdrop is made of the footage and has none.
  const background = recipe.frame?.background;
  const inputs = [
    ...(recipe.firstFrame.mode === "photo" ? ["-i", recipe.firstFrame.path] : []),
    ...(background !== undefined ? ["-i", background] : []),
    ...bannerInputArgs(recipe),
    ...textInputArgs(recipe),
  ];
  const args: string[] = [...inputs, "-filter_complex", complex, "-map", "[outv]"];
  const iphone = recipe.identity === "iphone";
  const apple = iphone && encoder === "apple";

  if (audio !== null) {
    // The reference's sound was written by Apple's AAC encoder too; its priming
    // (2112 samples) is what `aac_at` leaves and the native encoder does not.
    const appleSound = apple && (outputAudioChannels(recipe, info) ?? Infinity) <= APPLE_MAX_CHANNELS;
    args.push("-map", "[outa]", "-c:a", appleSound ? "aac_at" : "aac", "-b:a", `${aBitrate}k`);
  } else {
    args.push("-an");
  }

  args.push(...(apple ? ["-c:v", "h264_videotoolbox"] : ["-c:v", "libx264", "-preset", preset]));

  const mbs = outputMacroblocks(recipe, info);
  if (iphone) {
    args.push("-profile:v", "high");
    // CapCut writes level 4.1 for every 1080p-class frame, at 59.94 fps too
    // (above the level's macroblock rate — x264 warns and still writes 41).
    // Left to itself x264 picks the lowest level that fits, which differs.
    if (mbs > LEVEL_41_MIN_MBS_EXCLUSIVE && mbs <= LEVEL_41_MAX_MBS) args.push("-level:v", "4.1");
  }
  if (apple) {
    // Two B-frames and a keyframe every 30 are what the reference carries. No
    // `-maxrate`/`-bufsize` (VideoToolbox then undershoots by 30 % and looks
    // worse), no `-crf`, `-preset`, `-keyint_min`, `-sc_threshold` (not its
    // options). `-a53cc 0` keeps the source's closed captions out of the copy.
    args.push(
      "-bf", "2",
      "-g", String(CAPCUT_KEYFRAME_INTERVAL),
      "-b:v", `${appleTargetKbps(mbs, capKbps)}k`,
      "-a53cc", "0",
    );
  }

  // What the graph made the picture, stated for every identity: the tags are
  // not an identity, they say how to read the numbers. Left out, the encoder
  // takes the frames' own tags, and in frame mode those are the background
  // JPEG's bt470bg — a player honouring them showed BT.709 green (30,190,40)
  // as (41,217,42).
  args.push(
    "-colorspace", "bt709",
    "-color_primaries", "bt709",
    "-color_trc", "bt709",
    "-color_range", "tv",
  );

  if (!apple) {
    args.push(
      "-crf", crf,
      "-maxrate", `${capKbps}k`,
      "-bufsize", `${capKbps * VBV_WINDOW_SEC}k`,
    );
  }
  args.push("-pix_fmt", "yuv420p", "-r", String(fps), "-fps_mode", "cfr");
  if (!iphone) {
    args.push("-g", String(gop), "-keyint_min", String(keyintMin), "-movflags", "+faststart");
  } else if (!apple) {
    // A CapCut export has a keyframe every 30 frames, strictly periodic: no
    // scene-cut IDRs (`-sc_threshold 0`) and no spread between a min and a max
    // GOP, so the recipe's own gop/keyintMin are ignored here. `-keyint_min`
    // stays under x264's clamp (it caps min at keyint/2 + 1 = 16) so it is not
    // silently rewritten, and is low enough to never hold a keyframe back.
    args.push(
      "-g", String(CAPCUT_KEYFRAME_INTERVAL),
      "-keyint_min", "16",
      "-sc_threshold", "0",
    );
  }
  // The iphone identity writes no faststart: CapCut writes ftyp, wide, mdat,
  // moov — moov last.
  // Chapters are not metadata to ffmpeg: it copies them from the source on its
  // own, names included, as a text track. `-map_metadata -1` leaves them in.
  args.push("-map_metadata", "-1", "-map_chapters", "-1");

  if (recipe.identity !== "engine") {
    // `-map_metadata -1` above strips what the SOURCE carried; ffmpeg's own
    // signature goes in after that and has to be turned off at each place it
    // is written — for `iphone` and `clean` alike:
    //  - muxer `bitexact`: no `encoder=Lavf<ver>` on the container;
    //  - video-encoder `bitexact`: the stream compressor name loses its
    //    version (`Lavc libx264`); the iphone branch's `encoder=H.264` tag
    //    replaces it, since in MOV the compressor name IS the track's
    //    `encoder` tag, and H.264 is what an iPhone writes there. `clean`
    //    writes nothing there, so the muxer's `Lavc libx264` is blanked after
    //    the render instead, in the executor's identity pass;
    //  - audio-encoder `bitexact`: the native AAC encoder otherwise embeds
    //    `Lavc<ver>` as a FIL element in the first frame — inside the coded
    //    audio, where no metadata flag reaches;
    //  - `filter_units`: x264 writes its full option string (crf, vbv, ...) as
    //    an SEI NAL (type 6) inside the H.264 stream. With no HRD signalling
    //    that is the only SEI x264 emits, so dropping the type loses nothing
    //    a decoder needs.
    // Measured on libx264: bitexact leaves the coded video byte-identical.
    // The `ftyp` minor version (0x200) and, in MOV mode, the `avc1` vendor
    // (`FFMP`) are hardcoded by the muxer and are patched after the render.
    args.push("-fflags", "+bitexact", "-flags:v", "+bitexact");
    if (audio !== null) args.push("-flags:a", "+bitexact");
    // VideoToolbox's own SEI (a UUID that starts 47564adc) is in the reference
    // too, so it stays there; only x264's option string is removed.
    if (!apple) args.push("-bsf:v", "filter_units=remove_types=6");
  }
  if (apple) {
    // ffmpeg starts VideoToolbox's decoding times one frame before the picture,
    // but its B-frames are reordered two deep. Every fourth frame then decodes
    // "after" it is shown, and the muxer mends that by moving the frame a tick.
    // One frame earlier, as in the reference, nothing has to move. Rounded up:
    // a tick short would bring the mending back. `pts` is named because setts
    // sets it to the decoding time otherwise.
    const frameTicks = Math.ceil(IPHONE_VIDEO_TIMESCALE / fps);
    args.push("-bsf:v", `setts=pts=PTS:dts=DTS-${frameTicks}`);
  }

  if (iphone) {
    // What the file says instead: Apple's handler names and compressor name,
    // in the QuickTime container an iPhone writes. `clean` says nothing and
    // stays in the MP4 the output extension asks for.
    args.push(
      "-metadata:s:v", "handler_name=Core Media Video",
      "-metadata:s:v", "encoder=H.264",
      // The reference's video media timescale. The muxer otherwise derives one
      // from the frame rate (12800 for 15 fps), which no iPhone-made file has.
      "-video_track_timescale", String(IPHONE_VIDEO_TIMESCALE),
    );
    // The movie timescale CapCut writes is the audio track's sample rate (the
    // graph never resamples, so the AAC keeps the source's); 600 with no audio.
    // With audio of an unknown rate nothing is better than a guess.
    const written = outputAudioRate(recipe, info);
    if (audio === null) args.push("-movie_timescale", "600");
    else if (written !== undefined) args.push("-movie_timescale", String(written));
    if (audio !== null) {
      args.push("-metadata:s:a", "handler_name=Core Media Audio");
    }
    args.push("-f", "mov");
  }

  return args;
}
