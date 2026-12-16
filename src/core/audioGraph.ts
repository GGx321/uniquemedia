import { AUDIO_LAG_MIN_SEC, type Timeline } from "./timeline";
import { bannerInput, boundaries, heldFrame, num, splitLabels } from "./graphCommon";
import type { MediaInfo, Recipe } from "./types";

/** The audio's segment stage: optional EQ -> asplit -> per-segment atrim+atempo
 *  -> concat, as lines and the open chain that ends it. Same boundaries as
 *  video so A/V stays in sync. */
function segmentedAudio(recipe: Recipe, info: MediaInfo): { lines: string[]; chain: string } {
  const n = recipe.segments.length;
  const b = boundaries(recipe, info);
  const eq = recipe.audio.find((o) => o.id === "aeq");
  const gain = eq ? Number(eq.params.gain) : 0;
  const pre = gain !== 0 ? `equalizer=f=3000:t=q:w=1:g=${gain},` : "";
  // A sound that starts after the picture would otherwise be rebased to 0
  // along with it by the segments' `asetpts` and play early by the difference.
  // Padding its head with silence puts it back; the second `asetpts` makes the
  // padded stream start at 0, as `atrim` below reads times from there.
  const lag = info.audioLagSec;
  const late = lag !== undefined && lag >= AUDIO_LAG_MIN_SEC ? `adelay=${Math.round(lag * 1000)}:all=1,asetpts=PTS-STARTPTS,` : "";
  const lines = [`[0:a]${pre}${late}asplit=${n}${splitLabels("a", n)}`];
  recipe.segments.forEach((seg, i) => {
    lines.push(
      `[a${i}]atrim=start=${b[i].toFixed(3)}:end=${b[i + 1].toFixed(3)},` +
        `asetpts=PTS-STARTPTS,atempo=${seg.speed}[b${i}]`
    );
  });
  return { lines, chain: `${splitLabels("b", n)}concat=n=${n}:v=0:a=1` };
}

/** Used when a mix has to be written at some rate and neither side states one. */
const FALLBACK_AUDIO_RATE = 44100;

/**
 * The sample rate the copy's sound is written at: the footage's, or the
 * banner's when the footage has none. Undefined only when the footage's own
 * rate is unknown and nothing is mixed in, so nothing is resampled.
 */
export function outputAudioRate(recipe: Recipe, info: MediaInfo): number | undefined {
  const b = recipe.banner;
  if (!b?.info.hasAudio) return info.hasAudio ? info.audioSampleRate : undefined;
  return (info.hasAudio ? info.audioSampleRate : b.info.audioSampleRate) ?? FALLBACK_AUDIO_RATE;
}

/** How many channels the copy's sound has: the footage's own, or two as soon as
 *  a banner's sound is in it. Undefined when the footage does not say. */
export function outputAudioChannels(recipe: Recipe, info: MediaInfo): number | undefined {
  return recipe.banner?.info.hasAudio ? 2 : info.audioChannels;
}

/**
 * Mono to both sides at full level. Left to `aformat`, ffmpeg's own upmix puts
 * a mono channel on the two sides 3 dB down, so a sound that is mixed with
 * another would play quieter than its slider says. Only mixing needs it: a
 * sound that goes out alone keeps what it always did.
 */
const MONO_TO_STEREO = "pan=stereo|c0=c0|c1=c0";
const upmix = (info: MediaInfo): string[] => (info.audioChannels === 1 ? [MONO_TO_STEREO] : []);

/** Two sounds at full volume sum past full scale; a limiter keeps the mix whole. */
const MIX_LIMIT = 0.95;

/**
 * Audio graph, ending in [outa], or null when neither the footage nor the
 * banner has sound. The footage's sound goes: segments -> volume -> pause.
 * The banner's sound is brought to the same rate, set to its volume and
 * delayed to its start; where there are two they are mixed, and a banner's
 * sound over footage with none is the copy's sound on its own. Whatever is
 * timed ends exactly at the copy's end, so picture and sound stop together.
 */
export function audioComplex(recipe: Recipe, info: MediaInfo, fps: number, tl: Timeline): string | null {
  const banner = recipe.banner;
  const bannerSound = banner?.info.hasAudio === true;
  if (!info.hasAudio && !bannerSound) return null;
  const volume = recipe.videoVolume !== undefined && recipe.videoVolume !== 1 ? recipe.videoVolume : undefined;
  const timed = banner !== undefined;
  if (!timed && volume === undefined) {
    const seg = segmentedAudio(recipe, info);
    return [...seg.lines, `${seg.chain}[outa]`].join(";");
  }

  const rate = outputAudioRate(recipe, info);
  const mixing = info.hasAudio && bannerSound;
  const lines: string[] = [];
  let foot: string | null = null;
  if (info.hasAudio) {
    const seg = segmentedAudio(recipe, info);
    lines.push(...seg.lines);
    const parts = [seg.chain];
    if (volume !== undefined) parts.push(`volume=${num(volume)}`);
    if (mixing) {
      if (info.audioSampleRate === undefined) parts.push(`aresample=${rate}`);
      parts.push(...upmix(info), "aformat=channel_layouts=stereo");
    }
    foot = parts.join(",");
    const bt = tl.banner;
    if (bt?.pauses) {
      const at = heldFrame(bt.startSec, tl, fps) / fps;
      const hold = Math.round(bt.durationSec * fps) / fps;
      lines.push(
        `${foot},asplit=2[pa0][pa1]`,
        // Padded to the whole length rather than by the hold alone: a sound
        // that ends before the pause point must not move the silence.
        `[pa0]atrim=0:${num(at)},apad=whole_dur=${num(at + hold)}[pp0]`,
        `[pa1]atrim=start=${num(at)},asetpts=PTS-STARTPTS[pp1]`
      );
      foot = "[pp0][pp1]concat=n=2:v=0:a=1";
    }
  }

  let sound = foot ?? "";
  if (banner && bannerSound) {
    const startMs = Math.round((Math.round(banner.atSec * fps) / fps) * 1000);
    const own = [
      `[${bannerInput(recipe)}:a]aresample=${rate}`,
      ...(foot !== null ? upmix(banner.info) : []),
      "aformat=channel_layouts=stereo",
    ];
    if (banner.volume !== 1) own.push(`volume=${num(banner.volume)}`);
    if (startMs > 0) own.push(`adelay=${startMs}:all=1`);
    if (foot !== null) {
      lines.push(`${foot}[afoot]`, `${own.join(",")}[ab]`);
      sound = `[afoot][ab]amix=inputs=2:duration=longest:normalize=0,alimiter=limit=${MIX_LIMIT}:level=0`;
    } else {
      sound = own.join(",");
    }
  }
  const end = timed ? `,apad=whole_dur=${num(tl.totalSec)},atrim=end=${num(tl.totalSec)}` : "";
  lines.push(`${sound}${end}[outa]`);
  return lines.join(";");
}
