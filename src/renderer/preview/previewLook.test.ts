import { describe, expect, test } from "bun:test";
import { passthroughRecipe } from "../../core/passthrough";
import type { CopyOptions, MediaInfo, Recipe } from "../../core/types";
import { apply, evalCorner } from "./homography";
import { buildLook, hasRandomLook, previewRecipe, tiltHomography } from "./previewLook";

const portrait: MediaInfo = { kind: "video", durationSec: 10, width: 1080, height: 1920, hasAudio: true };
const landscape: MediaInfo = { kind: "video", durationSec: 10, width: 1920, height: 1080, hasAudio: true };

const options = (over: Partial<CopyOptions> = {}): CopyOptions => ({
  targetDistance: 40,
  identity: "engine",
  uniquify: false,
  strength: 1,
  exportFormat: "reels",
  allowMirror: false,
  edgeMode: "auto",
  keepTrendAudio: true,
  firstFrame: "off",
  coverPath: null,
  frame: false,
  distortion: false,
  distortionAxis: "h",
  distortionStrength: 0,
  ...over,
});

const withVideo = (info: MediaInfo, video: Recipe["video"]): Recipe => ({ ...passthroughRecipe(info, "engine", 1), video });

describe("tilt", () => {
  test("stretches the inset quad ffmpeg is given onto the whole frame", () => {
    // h > 0 pulls the right edge in: its corners sit at 5% and 95% of the height.
    const size = { w: 1080, h: 1920 };
    const hom = tiltHomography(withVideo(portrait, [{ id: "tilt", params: { h: 0.1, v: 0 } }]), portrait, size);
    expect(hom).not.toBeNull();
    const at = (x: number, y: number) => apply(hom!, { x, y });
    const near = (p: { x: number; y: number }, x: number, y: number) => {
      expect(p.x).toBeCloseTo(x, 3);
      expect(p.y).toBeCloseTo(y, 3);
    };
    near(at(0, 0), 0, 0);
    near(at(0, 1920), 0, 1920);
    near(at(1080, 96), 1080, 0);
    near(at(1080, 1824), 1080, 1920);
  });

  test("a recipe without a tilt has none", () => {
    expect(tiltHomography(withVideo(portrait, []), portrait, { w: 1080, h: 1920 })).toBeNull();
  });

  test("reads the arithmetic of the corner expressions", () => {
    expect(evalCorner("W-W*0.04", 1000, 500)).toBeCloseTo(960);
    expect(evalCorner("H*0.025", 1000, 500)).toBeCloseTo(12.5);
    expect(() => evalCorner("W;rm", 1, 1)).toThrow();
  });
});

describe("box", () => {
  test("a landscape source fills a reels canvas by cover, centred", () => {
    const look = buildLook(previewRecipe({ options: options(), backgrounds: [] }, landscape, 1), landscape);
    expect(look.out).toEqual({ w: 1080, h: 1920 });
    expect(look.fit.s).toBeCloseTo(1920 / 1080, 5);
    expect(look.fit.x).toBeCloseTo((1080 - 1920 * (1920 / 1080)) / 2, 3);
    expect(look.place).toEqual({ x: 0, y: 0, w: 1080, h: 1920 });
  });

  test("the original format keeps the source's own size and aspect", () => {
    const look = buildLook(previewRecipe({ options: options({ exportFormat: "original" }), backgrounds: [] }, landscape, 1), landscape);
    expect(look.out).toEqual({ w: 1920, h: 1080 });
    expect(look.fit.s).toBe(1);
  });

  test("frame mode draws the box and the background from the recipe", () => {
    const recipe = previewRecipe({ options: options({ frame: true }), backgrounds: ["a.jpg", "b.jpg"] }, portrait, 7);
    const look = buildLook(recipe, portrait);
    expect(look.place).toEqual({ x: recipe.frame!.x, y: recipe.frame!.y, w: recipe.frame!.w, h: recipe.frame!.h });
    expect(look.background).toBe(recipe.frame!.background ?? "");
    expect(look.place.w).toBeLessThan(look.out.w);
  });

  test("frame mode over `original` fits the footage inside the box without a crop", () => {
    const recipe = previewRecipe({ options: options({ frame: true, exportFormat: "original" }), backgrounds: ["a.jpg"] }, landscape, 3);
    const look = buildLook(recipe, landscape);
    const box = recipe.frame!;
    expect(look.out).toEqual({ w: 1080, h: 1920 });
    expect(look.place.w / look.place.h).toBeCloseTo(1920 / 1080, 3);
    expect(look.place.x).toBeGreaterThanOrEqual(box.x - 1e-6);
    expect(look.place.x + look.place.w).toBeLessThanOrEqual(box.x + box.w + 1e-6);
    expect(look.place.y + look.place.h).toBeLessThanOrEqual(box.y + box.h + 1e-6);
  });

  test("a blurred backdrop needs no background and hands the look the recipe's blur", () => {
    const recipe = previewRecipe({ options: options({ frame: true, frameBackdrop: "video" }), backgrounds: [] }, portrait, 7);
    const look = buildLook(recipe, portrait);
    expect(look.background).toBeNull();
    expect(look.backdrop?.source).toBe("video");
    expect(look.backdrop?.sigma).toBe(recipe.frame?.blur?.sigma ?? -1);
  });

  test("frame mode without a background says so", () => {
    expect(() => previewRecipe({ options: options({ frame: true }), backgrounds: [] }, portrait, 1)).toThrow(/backgrounds/);
  });
});

test("another variant only exists when something is random", () => {
  expect(hasRandomLook(options())).toBe(false);
  expect(hasRandomLook(options({ uniquify: true }))).toBe(true);
  expect(hasRandomLook(options({ frame: true }))).toBe(true);
  expect(hasRandomLook(options({ distortion: true, distortionStrength: 0.4 }))).toBe(true);
});
