import { test, expect, describe } from "bun:test";
import { FRAME_FADE_SEC } from "./timeline";
import { sampleMoments } from "./sampleMoments";
import type { MediaInfo, Recipe, ResolvedBanner, TextLayer } from "./types";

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

  describe("captions over the picture", () => {
    const text = (fromSec: number, toSec: number | null): TextLayer => ({
      path: "/t.png", w: 10, h: 10, at: { x: 0.5, y: 0.5 }, fromSec, toSec,
    });
    const inside = (t: number, from: number, to: number): boolean => t >= from && t < to;
    const delayed = (delaySec: number): Recipe => ({
      ...base, frame: { background: "/bg.jpg", w: 2, h: 2, x: 0, y: 0, fit: false, delaySec },
    });

    test("samples that would fall under a caption are read outside its time instead", () => {
      const m = sampleMoments({ ...base, texts: [text(2, 5)] }, info, 4); // default moments 1, 3, 5, 7: the second is under it
      expect(m?.copySec).toHaveLength(4);
      expect(m?.copySec.some((t) => inside(t, 2, 5))).toBe(false);
    });

    test("a caption over the whole video changes nothing about where frames are read", () => {
      expect(sampleMoments({ ...base, texts: [text(0, null)] }, info, 4)).toBeUndefined();
    });

    test("a caption over most of the video is read under, in every copy, rather than crowd the moments into what is left", () => {
      for (const speed of [0.95, 1, 1.05]) {
        const copy = { ...base, segments: [{ fraction: 1, speed }], texts: [text(0.5, null)] };
        expect(sampleMoments(copy, info, 4)).toBeUndefined();
      }
    });

    test("a caption is on the footage's clock after a pause: the copy's time is moved back by its length", () => {
      const paused: ResolvedBanner = {
        path: "/b.mov", atSec: 3, volume: 1, pauseVideo: true,
        info: { kind: "video", durationSec: 5, width: 2, height: 2, hasAudio: false }, key: { mode: "opaque" },
      };
      // Footage 3..8 plays in copy 8..13: a caption at copy 9..11 is on footage 4..6, which holds the default moment 5.
      const m = sampleMoments({ ...base, banner: paused, texts: [text(9, 11)] }, info, 4);
      expect(m?.copySec).toHaveLength(4);
      expect(m?.copySec.some((t) => inside(t, 9, 11))).toBe(false);
      expect(m?.sourceSec?.some((s) => inside(s, 4, 6))).toBe(false);
    });

    test("when captions and a banner leave nothing, the captions are dropped first", () => {
      const plain: ResolvedBanner = {
        path: "/b.mov", atSec: 0, volume: 1, pauseVideo: false,
        info: { kind: "video", durationSec: 3, width: 2, height: 2, hasAudio: false }, key: { mode: "opaque" },
      };
      const m = sampleMoments({ ...base, banner: plain, texts: [text(3, null)] }, info, 4); // banner 0..3.1, caption 3..8
      expect(m?.copySec).toHaveLength(4);
      m!.copySec.forEach((c) => expect(inside(c, 0, 3)).toBe(false));
      expect(m!.copySec.some((c) => c > 4)).toBe(true);
    });

    test("when captions and a delay leave nothing, the hidden stretch is still avoided", () => {
      const m = sampleMoments({ ...delayed(3), texts: [text(3, null)] }, info, 4);
      expect(m?.copySec).toHaveLength(4);
      m!.copySec.forEach((c) => expect(c).toBeGreaterThanOrEqual(3 + FRAME_FADE_SEC));
    });
  });
});
