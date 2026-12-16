import { test, expect, describe } from "bun:test";
import {
  FRAME_FADE_SEC,
  REVEAL_MIN_SEC,
  bannerFit,
  copyLengthSec,
  copyTimeOf,
  planTimeline,
  recipeTimeline,
  sampleMoments,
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
      message: "Видео не успеет появиться: после задержки 10 с должна остаться хотя бы 1 с, а ролик длится 8 с.",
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

describe("sampleMoments", () => {
  const info: MediaInfo = { kind: "video", durationSec: 8, width: 320, height: 240, hasAudio: true };
  const base: Recipe = {
    seed: 1, intensity: 1, exportFormat: "reels", keepTrendAudio: false, identity: "engine",
    firstFrame: { mode: "off" },
    segments: [{ fraction: 1, speed: 1 }],
    video: [], audio: [],
  };

  test("a copy as long as its footage is read at the default moments", () => {
    expect(sampleMoments(base, info, 4)).toBeUndefined();
  });

  describe("a delay hides the footage's first seconds", () => {
    const delayed = (delaySec: number): Recipe => ({
      ...base, frame: { background: "/bg.jpg", w: 2, h: 2, x: 0, y: 0, fit: false, delaySec },
    });

    test("moments are read where the picture is visible, evenly, and the source at the same footage moments", () => {
      const m = sampleMoments(delayed(3), info, 4); // hidden until 3 + the fade
      expect(m?.copySec).toHaveLength(4);
      m!.copySec.forEach((c) => expect(c).toBeGreaterThanOrEqual(3 + FRAME_FADE_SEC));
      expect(m?.sourceSec).toEqual(m?.copySec);
    });

    test("a delay that hides none of the default moments leaves them", () => {
      expect(sampleMoments(delayed(0.2), info, 4)?.copySec).toEqual([1, 3, 5, 7]);
    });

    test("with a pause as well, the moments are visible ones placed after the pause", () => {
      const paused: ResolvedBanner = {
        path: "/b.mov", atSec: 3, volume: 1, pauseVideo: true,
        info: { kind: "video", durationSec: 5, width: 2, height: 2, hasAudio: false }, key: { mode: "opaque" },
      };
      const m = sampleMoments({ ...delayed(2), banner: paused }, info, 4);
      m!.copySec.forEach((c) => expect(c).toBeGreaterThanOrEqual(2 + FRAME_FADE_SEC + 5));
    });
  });

  test("a pause moves the moments after it by the banner's length", () => {
    const banner: ResolvedBanner = {
      path: "/b.mov", atSec: 3, volume: 1, pauseVideo: true,
      info: { kind: "video", durationSec: 5, width: 2, height: 2, hasAudio: false }, key: { mode: "opaque" },
    };
    expect(sampleMoments({ ...base, banner }, info, 4)?.copySec).toEqual([1, 3, 10, 12]);
  });

  describe("a banner that does not pause the footage", () => {
    const plain = (atSec: number, durationSec: number): ResolvedBanner => ({
      path: "/b.mov", atSec, volume: 1, pauseVideo: false,
      info: { kind: "video", durationSec, width: 2, height: 2, hasAudio: false }, key: { mode: "opaque" },
    });
    const inside = (t: number, from: number, to: number): boolean => t >= from && t < to;

    test("samples that would fall under it are read outside its window instead", () => {
      const m = sampleMoments({ ...base, banner: plain(3, 2) }, info, 4);
      expect(m?.copySec).toHaveLength(4);
      expect(m?.copySec.some((t) => inside(t, 3, 5))).toBe(false);
    });

    test("the source is read at the same footage moments as the copy (speed 1, no delay)", () => {
      const m = sampleMoments({ ...base, banner: plain(3, 2) }, info, 4);
      expect(m?.sourceSec).toEqual(m?.copySec);
    });

    test("with a delay as well, the moments avoid both the hidden stretch and the banner", () => {
      const delayed: Recipe = { ...base, frame: { background: "/bg.jpg", w: 2, h: 2, x: 0, y: 0, fit: false, delaySec: 2 } };
      const a = sampleMoments({ ...delayed, banner: plain(5, 2) }, info, 4); // hidden 0..2.8, banner 5..7
      expect(a?.copySec).toHaveLength(4);
      a!.copySec.forEach((c) => {
        expect(inside(c, 0, 2 + FRAME_FADE_SEC)).toBe(false);
        expect(inside(c, 5, 7)).toBe(false);
      });
    });

    test("when the hidden stretch and the banner leave nothing, only the hidden stretch is avoided", () => {
      const delayed: Recipe = { ...base, frame: { background: "/bg.jpg", w: 2, h: 2, x: 0, y: 0, fit: false, delaySec: 3 } };
      const a = sampleMoments({ ...delayed, banner: plain(4, 4) }, info, 4); // hidden 0..3.8, banner 3.9..8
      expect(a?.copySec).toHaveLength(4);
      a!.copySec.forEach((c) => expect(c).toBeGreaterThanOrEqual(3 + FRAME_FADE_SEC));
    });

    test("speeds are undone: the source moment is the one that plays at the copy's moment", () => {
      // First half of the source at double speed: footage 0..4 plays in copy 0..2, 4..8 in 2..6.
      const fast: Recipe = { ...base, segments: [{ fraction: 0.5, speed: 2 }, { fraction: 0.5, speed: 1 }] };
      const m = sampleMoments({ ...fast, banner: plain(1, 2) }, info, 4); // window 1..3 of the copy
      expect(m).toBeDefined();
      m!.copySec.forEach((c, i) => {
        expect(inside(c, 1, 3)).toBe(false);
        const src = m!.sourceSec![i];
        expect(src < 4 ? src / 2 : 2 + (src - 4)).toBeCloseTo(c, 9);
      });
    });

    test("a banner away from every default sample changes nothing", () => {
      expect(sampleMoments({ ...base, banner: plain(7.5, 0.3) }, info, 4)).toBeUndefined();
    });

    test("a banner that covers the whole copy leaves the default moments, there is nowhere else to read", () => {
      expect(sampleMoments({ ...base, banner: plain(0, 8) }, info, 4)).toBeUndefined();
    });

    describe("copies of one batch drawn at different speeds", () => {
      const at = (speed: number, banner: ResolvedBanner): Recipe => ({ ...base, segments: [{ fraction: 1, speed }], banner });

      test("all avoid the banner when the nominal copy's default moments fall under it", () => {
        const b = plain(5, 1); // nominal moments 1, 3, 5, 7: the third is under it
        const unmoved = sampleMoments(at(1, b), info, 4);
        const fast = sampleMoments(at(2, b), info, 4); // 4 s long: its own default moments miss the banner
        expect(unmoved).toBeDefined();
        expect(fast).toBeDefined();
      });

      test("none avoid it when the nominal copy's default moments miss it", () => {
        const b = plain(7.4, 0.5); // nominal moments 1, 3, 5, 7: none under it
        const unmoved = sampleMoments(at(1, b), info, 4);
        const slow = sampleMoments(at(0.9, b), info, 4); // 8.9 s long: its last default moment lands under it
        expect(unmoved).toBeUndefined();
        expect(slow).toBeUndefined();
      });
    });
  });
});
