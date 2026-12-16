import { test, expect, describe, afterEach } from "bun:test";
import { setLang } from "../i18n";
import { bannerFit, bannerMisfitMessage, footageSec, nominalTimeline, recipeTimeline } from "./timeline";
import type { MediaInfo, Recipe, ResolvedBanner } from "./types";

/** A container 3.02 s long whose picture stops at 3 s: the sound runs on. */
const info = (over: Partial<MediaInfo> = {}): MediaInfo => ({
  kind: "video", durationSec: 3.02, width: 320, height: 240, hasAudio: true, ...over,
});

describe("footageSec", () => {
  test("is the picture's own length when the probe stated one", () => {
    expect(footageSec(info({ pictureSec: 3 }))).toBe(3);
  });

  test("falls back to the container's length when the probe stated none", () => {
    expect(footageSec(info())).toBe(3.02);
  });

  test("never exceeds the container's length", () => {
    expect(footageSec(info({ pictureSec: 9 }))).toBe(3.02);
  });

  test("ignores a picture length that is not a positive number", () => {
    expect(footageSec(info({ pictureSec: 0 }))).toBe(3.02);
    expect(footageSec(info({ pictureSec: Number.NaN }))).toBe(3.02);
  });
});

describe("a banner is judged against the picture, not the container", () => {
  const opts = { banner: { atSec: 3, pauseVideo: true } };

  test("a pausing banner at the picture's end does not fit although the container runs on", () => {
    const fit = bannerFit(nominalTimeline(footageSec(info({ pictureSec: 3 })), opts, 2));
    expect(fit).toEqual({ fits: false, needSec: 3, haveSec: 3 });
  });

  test("a plain banner that ends inside the container but past the picture does not fit", () => {
    const fit = bannerFit(nominalTimeline(footageSec(info({ pictureSec: 3 })), { banner: { atSec: 1.4, pauseVideo: false } }, 2));
    expect(fit.fits).toBe(false);
  });
});

describe("recipeTimeline", () => {
  const bannerInfo: MediaInfo = { kind: "video", durationSec: 2, width: 100, height: 100, hasAudio: false };
  const resolved: ResolvedBanner = { path: "/b.mov", atSec: 1, volume: 1, pauseVideo: false, info: bannerInfo, key: { mode: "opaque" } };
  const base: Recipe = {
    seed: 1, intensity: 1, exportFormat: "reels", keepTrendAudio: false, identity: "engine",
    firstFrame: { mode: "off" }, segments: [{ fraction: 1, speed: 1 }], video: [], audio: [],
  };

  test("the footage in the copy is the picture's length, which ends the copy with it", () => {
    expect(recipeTimeline({ ...base, banner: resolved }, info({ pictureSec: 3 })).mainSec).toBeCloseTo(3, 9);
  });

  test("a segment that lies wholly past the picture adds nothing", () => {
    const two: Recipe = { ...base, banner: resolved, segments: [{ fraction: 0.5, speed: 1 }, { fraction: 0.5, speed: 1 }] };
    // Boundaries sit at 0, 1.51 and 3.02: the picture (3 s) cuts the second one short.
    expect(recipeTimeline(two, info({ pictureSec: 3 })).mainSec).toBeCloseTo(3, 9);
  });

  test("an info without the picture's length gives the segments' sum as it always did", () => {
    expect(recipeTimeline({ ...base, banner: resolved }, info()).mainSec).toBeCloseTo(3.02, 9);
  });
});

describe("bannerMisfitMessage", () => {
  afterEach(() => setLang("en"));
  const fit = { fits: false as const, needSec: 10, haveSec: 10 };

  test("a plain banner is told it does not fit, with both lengths", () => {
    expect(bannerMisfitMessage({ ...fit, needSec: 12 })).toBe("The banner does not fit: it needs 12 s, but the video is only 10 s long.");
  });

  test("the engine refuses in the chosen language, with its decimal separator", () => {
    setLang("ru");
    expect(bannerMisfitMessage({ ...fit, needSec: 12.5 })).toBe("Баннер не помещается: нужно 12,5 с, а ролик длится 10 с.");
  });

  test("a pausing banner is told to start earlier, not that it needs the length it has", () => {
    expect(bannerMisfitMessage(fit, { pauses: true })).toBe(
      "The banner must start before the video ends: it starts at 10 s, but the video is only 10 s long."
    );
  });
});
