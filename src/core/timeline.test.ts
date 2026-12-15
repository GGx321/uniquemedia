import { test, expect, describe } from "bun:test";
import {
  FRAME_FADE_SEC,
  bannerFit,
  copyLengthSec,
  copyTimeOf,
  planTimeline,
  recipeTimeline,
  sampleMoments,
  stateAt,
} from "./timeline";
import type { MediaInfo, Recipe, ResolvedBanner } from "./types";

const banner = (atSec: number, durationSec: number, pauseVideo: boolean) => ({ atSec, durationSec, pauseVideo });

describe("planTimeline", () => {
  test("a copy with nothing added is as long as the footage", () => {
    const t = planTimeline({ introSec: 0, mainSec: 10, banner: null });
    expect(t).toEqual({ introSec: 0, mainSec: 10, banner: null, totalSec: 10 });
  });

  test("the delay makes the copy longer by its length", () => {
    expect(planTimeline({ introSec: 2, mainSec: 10, banner: null }).totalSec).toBe(12);
  });

  test("a pausing banner adds its length, a plain one adds nothing", () => {
    expect(planTimeline({ introSec: 2, mainSec: 10, banner: banner(5, 4, true) }).totalSec).toBe(16);
    expect(planTimeline({ introSec: 2, mainSec: 10, banner: banner(5, 4, false) }).totalSec).toBe(12);
  });
});

describe("bannerFit", () => {
  test("a banner that ends before the footage does fits", () => {
    expect(bannerFit(planTimeline({ introSec: 0, mainSec: 10, banner: banner(5, 4, false) }))).toEqual({ fits: true });
  });

  test("a banner that outlasts the footage does not, and says by how much", () => {
    const fit = bannerFit(planTimeline({ introSec: 0, mainSec: 10, banner: banner(8, 4, false) }));
    expect(fit).toEqual({ fits: false, needSec: 12, haveSec: 10 });
  });

  test("a banner ending 0.05 s past the footage still fits, 0.06 s does not", () => {
    expect(bannerFit(planTimeline({ introSec: 0, mainSec: 10, banner: banner(6, 4.05, false) })).fits).toBe(true);
    expect(bannerFit(planTimeline({ introSec: 0, mainSec: 10, banner: banner(6, 4.06, false) })).fits).toBe(false);
  });

  test("the delay counts as footage time for a banner that starts at the end of the copy", () => {
    expect(bannerFit(planTimeline({ introSec: 3, mainSec: 10, banner: banner(9, 4, false) })).fits).toBe(true);
  });

  test("a pausing banner only has to start while the footage still runs", () => {
    expect(bannerFit(planTimeline({ introSec: 0, mainSec: 10, banner: banner(9.9, 30, true) })).fits).toBe(true);
    expect(bannerFit(planTimeline({ introSec: 0, mainSec: 10, banner: banner(10, 3, true) }))).toEqual({
      fits: false,
      needSec: 10,
      haveSec: 10,
    });
  });

  test("no banner always fits", () => {
    expect(bannerFit(planTimeline({ introSec: 0, mainSec: 10, banner: null }))).toEqual({ fits: true });
  });
});

describe("copyTimeOf", () => {
  const t = planTimeline({ introSec: 2, mainSec: 10, banner: banner(5, 4, true) });

  test("footage before the pause moves by the delay alone", () => {
    expect(copyTimeOf(t, 1)).toBe(3);
  });

  test("footage at the pause point is the held frame, still at the pause start", () => {
    expect(copyTimeOf(t, 3)).toBe(5);
  });

  test("footage after the pause moves by the delay and the banner's length", () => {
    expect(copyTimeOf(t, 5)).toBe(11);
  });

  test("without a pause the banner moves nothing", () => {
    const plain = planTimeline({ introSec: 0, mainSec: 10, banner: banner(5, 4, false) });
    expect(copyTimeOf(plain, 7)).toBe(7);
  });
});

describe("stateAt", () => {
  const t = planTimeline({ introSec: 2, mainSec: 10, banner: banner(6, 4, true) });

  test("in the delay the footage is not there yet", () => {
    expect(stateAt(t, 1)).toEqual({ mainSec: null, mainOpacity: 0, mainRunning: false, bannerSec: null });
  });

  test("the footage fades in over the fade time from its first frame", () => {
    const s = stateAt(t, 2 + FRAME_FADE_SEC / 2);
    expect(s.mainSec).toBeCloseTo(FRAME_FADE_SEC / 2, 9);
    expect(s.mainOpacity).toBeCloseTo(0.5, 9);
    expect(s.mainRunning).toBe(true);
  });

  test("after the fade the footage is fully opaque", () => {
    expect(stateAt(t, 4).mainOpacity).toBe(1);
  });

  test("while the banner pauses, the footage holds its frame and the banner plays", () => {
    const s = stateAt(t, 7);
    expect(s).toEqual({ mainSec: 4, mainOpacity: 1, mainRunning: false, bannerSec: 1 });
  });

  test("after the pause the footage goes on from where it stopped", () => {
    const s = stateAt(t, 11);
    expect(s).toEqual({ mainSec: 5, mainOpacity: 1, mainRunning: true, bannerSec: null });
  });

  test("with no delay there is no fade", () => {
    const s = stateAt(planTimeline({ introSec: 0, mainSec: 10, banner: null }), 0);
    expect(s).toEqual({ mainSec: 0, mainOpacity: 1, mainRunning: true, bannerSec: null });
  });

  test("a banner that starts in the delay holds the delay, not the footage", () => {
    const early = planTimeline({ introSec: 2, mainSec: 10, banner: banner(1, 3, true) });
    expect(stateAt(early, 2)).toEqual({ mainSec: null, mainOpacity: 0, mainRunning: false, bannerSec: 1 });
    expect(stateAt(early, 5).mainSec).toBe(0);
  });

  test("a banner without a pause shows over footage that keeps running", () => {
    const plain = planTimeline({ introSec: 0, mainSec: 10, banner: banner(3, 2, false) });
    expect(stateAt(plain, 4)).toEqual({ mainSec: 4, mainOpacity: 1, mainRunning: true, bannerSec: 1 });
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
    expect(t.introSec).toBe(2);
    expect(t.banner).toEqual({ startSec: 5, durationSec: 4, pauses: true });
    expect(t.totalSec).toBeCloseTo(13.5, 9);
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

  test("a delay makes it the timeline's total", () => {
    const r: Recipe = { ...base, frame: { background: "/bg.jpg", w: 2, h: 2, x: 0, y: 0, fit: false, delaySec: 2 } };
    expect(copyLengthSec(r, info)).toBeCloseTo(10 / 1.1 + 2, 9);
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

  test("a delayed copy is read at the same footage fractions, moved by the delay", () => {
    const r: Recipe = { ...base, frame: { background: "/bg.jpg", w: 2, h: 2, x: 0, y: 0, fit: false, delaySec: 3 } };
    expect(sampleMoments(r, info, 4)?.copySec).toEqual([4, 6, 8, 10]);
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

    test("a delay moves the copy's moments but not the source's", () => {
      const delayed: Recipe = { ...base, frame: { background: "/bg.jpg", w: 2, h: 2, x: 0, y: 0, fit: false, delaySec: 2 } };
      const a = sampleMoments({ ...delayed, banner: plain(5, 2) }, info, 4); // window 5..7, footage 3..5
      expect(a?.copySec.some((t) => inside(t, 5, 7))).toBe(false);
      a!.copySec.forEach((c, i) => expect(c - 2).toBeCloseTo(a!.sourceSec![i], 9));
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
