import { test, expect, describe } from "bun:test";
import {
  FRAME_FADE_SEC,
  REVEAL_MIN_SEC,
  bannerFit,
  copyLengthSec,
  copyTimeOf,
  nominalTimeline,
  planTimeline,
  recipeTimeline,
  stateAt,
  timelineMisfit,
} from "./timeline";
import type { MediaInfo, Recipe, ResolvedBanner } from "./types";

const banner = (atSec: number, durationSec: number, pauseVideo: boolean) => ({ atSec, durationSec, pauseVideo });

describe("planTimeline", () => {
  test("a copy with nothing added is as long as the footage", () => {
    const t = planTimeline({ revealSec: 0, mainSec: 10, banner: null });
    expect(t).toEqual({ revealSec: 0, mainSec: 10, banner: null, totalSec: 10 });
  });

  test("the delay adds nothing: the footage runs under it", () => {
    expect(planTimeline({ revealSec: 2, mainSec: 10, banner: null }).totalSec).toBe(10);
  });

  test("a pausing banner adds its length, a plain one adds nothing", () => {
    expect(planTimeline({ revealSec: 2, mainSec: 10, banner: banner(5, 4, true) }).totalSec).toBe(14);
    expect(planTimeline({ revealSec: 2, mainSec: 10, banner: banner(5, 4, false) }).totalSec).toBe(10);
  });
});

describe("captions on the timeline", () => {
  test("a caption with no end runs to the end of the copy, and one past it is cut there", () => {
    const t = planTimeline({
      revealSec: 0, mainSec: 10, banner: null,
      texts: [{ fromSec: 2, toSec: null }, { fromSec: 3, toSec: 99 }, { fromSec: 4, toSec: 6 }],
    });
    expect(t.texts).toEqual([{ startSec: 2, endSec: 10 }, { startSec: 3, endSec: 10 }, { startSec: 4, endSec: 6 }]);
  });

  test("the end of the copy includes a pausing banner's length", () => {
    const t = planTimeline({ revealSec: 0, mainSec: 10, banner: banner(5, 4, true), texts: [{ fromSec: 1, toSec: null }] });
    expect(t.texts).toEqual([{ startSec: 1, endSec: 14 }]);
  });

  test("with no captions the timeline has no field for them", () => {
    expect("texts" in planTimeline({ revealSec: 0, mainSec: 10, banner: null, texts: [] })).toBe(false);
  });

  test("the nominal timeline carries the captions the settings name", () => {
    const t = nominalTimeline(10, { texts: [{ fromSec: 1, toSec: 3 }] }, 0);
    expect(t.texts).toEqual([{ startSec: 1, endSec: 3 }]);
  });
});

describe("text misfit", () => {
  const withText = (fromSec: number) => planTimeline({ revealSec: 0, mainSec: 10, banner: null, texts: [{ fromSec, toSec: null }] });

  test("a caption that starts before the copy ends fits, one that starts at its end never shows", () => {
    expect(timelineMisfit(withText(9.99))).toBeNull();
    expect(timelineMisfit(withText(10))?.kind).toBe("text");
  });

  test("says when the text appears and how long the video is", () => {
    expect(timelineMisfit(withText(12))?.message).toBe("The text appears at 12 s, but the video is only 10 s long.");
  });

  test("a banner that does not fit is named before a caption that does not", () => {
    const t = planTimeline({ revealSec: 0, mainSec: 10, banner: banner(9, 4, false), texts: [{ fromSec: 11, toSec: null }] });
    expect(timelineMisfit(t)?.kind).toBe("banner");
  });

  test("the text is the one named when it is the only thing that does not fit", () => {
    const t = planTimeline({ revealSec: 0, mainSec: 10, banner: banner(1, 2, false), texts: [{ fromSec: 3, toSec: null }, { fromSec: 11, toSec: null }] });
    expect(timelineMisfit(t)?.kind).toBe("text");
  });
});

describe("bannerFit", () => {
  test("a banner that ends before the footage does fits", () => {
    expect(bannerFit(planTimeline({ revealSec: 0, mainSec: 10, banner: banner(5, 4, false) }))).toEqual({ fits: true });
  });

  test("a banner that outlasts the footage does not, and says by how much", () => {
    const fit = bannerFit(planTimeline({ revealSec: 0, mainSec: 10, banner: banner(8, 4, false) }));
    expect(fit).toEqual({ fits: false, needSec: 12, haveSec: 10 });
  });

  test("a banner ending 0.05 s past the footage still fits, 0.06 s does not", () => {
    expect(bannerFit(planTimeline({ revealSec: 0, mainSec: 10, banner: banner(6, 4.05, false) })).fits).toBe(true);
    expect(bannerFit(planTimeline({ revealSec: 0, mainSec: 10, banner: banner(6, 4.06, false) })).fits).toBe(false);
  });

  test("the delay gives a banner no extra footage time", () => {
    const fit = bannerFit(planTimeline({ revealSec: 3, mainSec: 10, banner: banner(9, 4, false) }));
    expect(fit).toEqual({ fits: false, needSec: 13, haveSec: 10 });
  });

  test("a pausing banner only has to start while the footage still runs", () => {
    expect(bannerFit(planTimeline({ revealSec: 0, mainSec: 10, banner: banner(9.9, 30, true) })).fits).toBe(true);
    expect(bannerFit(planTimeline({ revealSec: 0, mainSec: 10, banner: banner(10, 3, true) }))).toEqual({
      fits: false,
      needSec: 10,
      haveSec: 10,
    });
  });

  test("no banner always fits", () => {
    expect(bannerFit(planTimeline({ revealSec: 0, mainSec: 10, banner: null }))).toEqual({ fits: true });
  });
});

describe("copyTimeOf", () => {
  const t = planTimeline({ revealSec: 2, mainSec: 10, banner: banner(5, 4, true) });

  test("footage before the pause stays at its own time, the delay moves nothing", () => {
    expect(copyTimeOf(t, 1)).toBe(1);
  });

  test("footage at the pause point is the held frame, still at the pause start", () => {
    expect(copyTimeOf(t, 5)).toBe(5);
  });

  test("footage after the pause moves by the banner's length", () => {
    expect(copyTimeOf(t, 7)).toBe(11);
  });

  test("without a pause the banner moves nothing", () => {
    const plain = planTimeline({ revealSec: 0, mainSec: 10, banner: banner(5, 4, false) });
    expect(copyTimeOf(plain, 7)).toBe(7);
  });
});

describe("stateAt", () => {
  const t = planTimeline({ revealSec: 2, mainSec: 10, banner: banner(6, 4, true) });

  test("in the delay the footage already runs, hidden", () => {
    expect(stateAt(t, 1)).toEqual({ mainSec: 1, mainOpacity: 0, mainRunning: true, bannerSec: null });
  });

  test("the footage fades in over the fade time from wherever it has got to", () => {
    const s = stateAt(t, 2 + FRAME_FADE_SEC / 2);
    expect(s.mainSec).toBeCloseTo(2 + FRAME_FADE_SEC / 2, 9);
    expect(s.mainOpacity).toBeCloseTo(0.5, 9);
    expect(s.mainRunning).toBe(true);
  });

  test("after the fade the footage is fully opaque", () => {
    expect(stateAt(t, 2 + FRAME_FADE_SEC).mainOpacity).toBeCloseTo(1, 9);
  });

  test("while the banner pauses, the footage holds its frame and the banner plays", () => {
    const s = stateAt(t, 7);
    expect(s).toEqual({ mainSec: 6, mainOpacity: 1, mainRunning: false, bannerSec: 1 });
  });

  test("after the pause the footage goes on from where it stopped", () => {
    const s = stateAt(t, 11);
    expect(s).toEqual({ mainSec: 7, mainOpacity: 1, mainRunning: true, bannerSec: null });
  });

  test("with no delay there is no fade", () => {
    const s = stateAt(planTimeline({ revealSec: 0, mainSec: 10, banner: null }), 0);
    expect(s).toEqual({ mainSec: 0, mainOpacity: 1, mainRunning: true, bannerSec: null });
  });

  test("a pause that starts before the reveal moves the reveal by the banner's length", () => {
    const early = planTimeline({ revealSec: 2, mainSec: 10, banner: banner(1, 3, true) });
    expect(stateAt(early, 2)).toEqual({ mainSec: 1, mainOpacity: 0, mainRunning: false, bannerSec: 1 });
    expect(stateAt(early, 5).mainOpacity).toBe(0); // the footage is at 2 s: the fade starts here
    expect(stateAt(early, 5 + FRAME_FADE_SEC).mainOpacity).toBeCloseTo(1, 9);
  });

  test("a banner without a pause shows over footage that keeps running", () => {
    const plain = planTimeline({ revealSec: 0, mainSec: 10, banner: banner(3, 2, false) });
    expect(stateAt(plain, 4)).toEqual({ mainSec: 4, mainOpacity: 1, mainRunning: true, bannerSec: 1 });
  });
});

describe("timelineMisfit", () => {
  test("a delay that leaves the footage a second to show fits, a hair more does not", () => {
    expect(timelineMisfit(planTimeline({ revealSec: 10 - REVEAL_MIN_SEC + 0.05, mainSec: 10, banner: null }))).toBeNull();
    expect(timelineMisfit(planTimeline({ revealSec: 10 - REVEAL_MIN_SEC + 0.06, mainSec: 10, banner: null }))?.kind).toBe("reveal");
  });

  test("says what the user reads about a delay that does not fit", () => {
    expect(timelineMisfit(planTimeline({ revealSec: 10, mainSec: 8, banner: null }))).toEqual({
      kind: "reveal",
      message: "At least 1 s must be left after the 10 s delay, but the video is only 8 s long.",
    });
  });

  test("no delay never misfits, however short the footage", () => {
    expect(timelineMisfit(planTimeline({ revealSec: 0, mainSec: 0.5, banner: null }))).toBeNull();
  });

  test("the delay is named before the banner when both do not fit", () => {
    expect(timelineMisfit(planTimeline({ revealSec: 9.5, mainSec: 10, banner: banner(9, 4, false) }))?.kind).toBe("reveal");
  });

  test("a banner that does not fit is named when the delay does", () => {
    expect(timelineMisfit(planTimeline({ revealSec: 2, mainSec: 10, banner: banner(9, 4, false) }))?.kind).toBe("banner");
  });
});

describe("recipeTimeline", () => {
  const info: MediaInfo = { kind: "video", durationSec: 10, width: 320, height: 240, hasAudio: true };
  const bannerInfo: MediaInfo = { kind: "video", durationSec: 4, width: 100, height: 100, hasAudio: false };
  const resolved = (pauseVideo: boolean): ResolvedBanner => ({
    path: "/b.mov", atSec: 5, volume: 1, pauseVideo, info: bannerInfo, key: { mode: "opaque" },
  });
  const base: Recipe = {
    seed: 1, intensity: 1, exportFormat: "reels", keepTrendAudio: false, identity: "engine",
    firstFrame: { mode: "off" },
    segments: [{ fraction: 0.5, speed: 2 }, { fraction: 0.5, speed: 1 }],
    video: [], audio: [],
  };

  test("the footage length is the sum of its segments at their speeds", () => {
    expect(recipeTimeline(base, info).mainSec).toBeCloseTo(7.5, 9);
  });

  test("the captions come from the recipe", () => {
    const text = { path: "/t.png", w: 10, h: 10, at: { x: 0.5, y: 0.5 }, fromSec: 1, toSec: null };
    expect(recipeTimeline({ ...base, texts: [text] }, info).texts).toEqual([{ startSec: 1, endSec: 7.5 }]);
  });

  test("the delay and the banner come from the recipe", () => {
    const r: Recipe = {
      ...base,
      frame: { background: "/bg.jpg", w: 864, h: 1536, x: 100, y: 200, fit: false, delaySec: 2 },
      banner: resolved(true),
    };
    const t = recipeTimeline(r, info);
    expect(t.revealSec).toBe(2);
    expect(t.banner).toEqual({ startSec: 5, durationSec: 4, pauses: true });
    expect(t.totalSec).toBeCloseTo(11.5, 9);
  });
});

describe("copyLengthSec", () => {
  const info: MediaInfo = { kind: "video", durationSec: 10, width: 320, height: 240, hasAudio: true };
  const base: Recipe = {
    seed: 1, intensity: 1, exportFormat: "reels", keepTrendAudio: false, identity: "engine",
    firstFrame: { mode: "off" },
    segments: [{ fraction: 1, speed: 1.1 }],
    video: [], audio: [],
  };

  test("a recipe whose length nothing changes keeps the source's own duration", () => {
    expect(copyLengthSec(base, info)).toBe(10);
  });

  test("a pausing banner makes it the timeline's total", () => {
    const banner: ResolvedBanner = {
      path: "/b.mov", atSec: 5, volume: 1, pauseVideo: true,
      info: { kind: "video", durationSec: 4, width: 2, height: 2, hasAudio: false }, key: { mode: "opaque" },
    };
    expect(copyLengthSec({ ...base, banner }, info)).toBeCloseTo(10 / 1.1 + 4, 9);
  });

  test("a delay changes nothing: the copy is as long as the footage", () => {
    const r: Recipe = { ...base, frame: { background: "/bg.jpg", w: 2, h: 2, x: 0, y: 0, fit: false, delaySec: 2 } };
    expect(copyLengthSec(r, info)).toBe(10);
  });
});
