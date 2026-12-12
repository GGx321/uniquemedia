/**
 * Defensive reader for `ffprobe -print_format json` output.
 *
 * ffprobe output crosses a trust boundary: it is JSON produced by another
 * process, every key is optional, every number arrives as a string, and a
 * failed probe can emit `{}` or nothing at all. Nothing here assumes a shape
 * and nothing is cast into one — a malformed payload yields an empty result,
 * never a throw and never a half-built value.
 */

export interface ProbeStream {
  codecType: string; // "video" | "audio" | ... ; "" when absent
  codecName: string; // "mjpeg", "h264", ... ; "" when absent
  width: number | null; // null, not 0 — 0 would read as a real 0x0 image
  height: number | null;
  durationSec: number | null;
  // How the numbers are to be read, in ffprobe's own names; "" when the
  // stream does not say, which the bundled ffprobe shows by omitting the key.
  pixFmt: string; // "yuv420p", "yuv420p10le", "yuvj420p", ...
  colorSpace: string; // "bt709", "smpte170m", "bt2020nc", ...
  colorTransfer: string; // "bt709", "arib-std-b67", "smpte2084", ...
  colorPrimaries: string; // "bt709", "bt2020", ...
  colorRange: string; // "tv" | "pc"
  /** Frames per second, from `avg_frame_rate` and then `r_frame_rate`; null
   *  when neither is a usable positive rate (ffprobe writes "0/0" for none). */
  frameRate: number | null;
  /** Hz, from `sample_rate`; null unless it is a positive whole number (ffprobe
   *  omits it or writes "N/A" for a stream it could not read). */
  sampleRate: number | null;
}

export interface ProbeResult {
  streams: ProbeStream[];
  formatDurationSec: number | null;
}

const EMPTY: ProbeResult = { streams: [], formatDurationSec: null };

/** True only for a plain object we may read own properties from. */
function isRecord(value: unknown): value is object {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Own properties only: a payload naming `__proto__` must not be able to reach
 *  the prototype chain and fake a field. */
function own(source: object, key: string): unknown {
  return Object.prototype.hasOwnProperty.call(source, key)
    ? Object.getOwnPropertyDescriptor(source, key)?.value
    : undefined;
}

function asString(value: unknown): string {
  return typeof value === "string" ? value : "";
}

/** Numbers arrive as strings ("640", "2.008000"), and "N/A" arrives too. */
function asFiniteNumber(value: unknown): number | null {
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  if (typeof value !== "string" || value.trim() === "") return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

/** A rational such as "30000/1001". Anything that is not two finite numbers
 *  with a positive quotient is no rate at all — "0/0" is how ffprobe says so. */
function asFrameRate(value: unknown): number | null {
  if (typeof value !== "string") return null;
  const [num, den, ...rest] = value.split("/");
  if (rest.length > 0) return null;
  const n = asFiniteNumber(num);
  const d = den === undefined ? 1 : asFiniteNumber(den);
  if (n === null || d === null || d === 0) return null;
  const rate = n / d;
  return Number.isFinite(rate) && rate > 0 ? rate : null;
}

/** A sample rate is a whole number of Hz; anything else is no rate. */
function asSampleRate(value: unknown): number | null {
  const n = asFiniteNumber(value);
  return n !== null && Number.isInteger(n) && n > 0 ? n : null;
}

export function parseFfprobeJson(stdout: string): ProbeResult {
  let parsed: unknown;
  try {
    parsed = JSON.parse(stdout);
  } catch {
    return EMPTY;
  }
  if (!isRecord(parsed)) return EMPTY;

  const rawStreams = own(parsed, "streams");
  const streams: ProbeStream[] = Array.isArray(rawStreams)
    ? rawStreams.map((raw: unknown) =>
        isRecord(raw)
          ? {
              codecType: asString(own(raw, "codec_type")),
              codecName: asString(own(raw, "codec_name")),
              width: asFiniteNumber(own(raw, "width")),
              height: asFiniteNumber(own(raw, "height")),
              durationSec: asFiniteNumber(own(raw, "duration")),
              pixFmt: asString(own(raw, "pix_fmt")),
              colorSpace: asString(own(raw, "color_space")),
              colorTransfer: asString(own(raw, "color_transfer")),
              colorPrimaries: asString(own(raw, "color_primaries")),
              colorRange: asString(own(raw, "color_range")),
              frameRate: asFrameRate(own(raw, "avg_frame_rate")) ?? asFrameRate(own(raw, "r_frame_rate")),
              sampleRate: asSampleRate(own(raw, "sample_rate")),
            }
          : {
              codecType: "", codecName: "", width: null, height: null, durationSec: null,
              pixFmt: "", colorSpace: "", colorTransfer: "", colorPrimaries: "", colorRange: "",
              frameRate: null, sampleRate: null,
            }
      )
    : [];

  const rawFormat = own(parsed, "format");
  return {
    streams,
    formatDurationSec: isRecord(rawFormat) ? asFiniteNumber(own(rawFormat, "duration")) : null,
  };
}

/** The longest duration stated anywhere in the probe, or 0 when none is. */
export function longestDuration(probe: ProbeResult): number {
  let longest = probe.formatDurationSec ?? 0;
  for (const stream of probe.streams) {
    if (stream.durationSec !== null && stream.durationSec > longest) longest = stream.durationSec;
  }
  return longest;
}
