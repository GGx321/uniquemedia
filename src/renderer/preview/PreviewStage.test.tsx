import { afterEach, beforeEach, expect, test } from "bun:test";
import { cleanup, render } from "@testing-library/react";
import { placeBanner, WHOLE_PICTURE } from "../../core/bannerPlace";
import { passthroughRecipe } from "../../core/passthrough";
import { planTimeline, stateAt } from "../../core/timeline";
import type { MediaInfo } from "../../core/types";
import type { BannerEdit } from "./BannerHandles";
import { buildLook } from "./previewLook";
import { PreviewStage, type Scene } from "./PreviewStage";

const info: MediaInfo = { kind: "video", durationSec: 10, width: 1080, height: 1920, hasAudio: false };
const timeline = planTimeline({ revealSec: 0, mainSec: 10, banner: { atSec: 2, durationSec: 3, pauseVideo: false } });
const edit: BannerEdit = { size: 0.5, minSize: 0.2, maxSize: 2, onChange: () => {}, scrub: { begin: () => {}, end: () => {} }, playing: false };

const original = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "clientWidth");
beforeEach(() => {
  // Half the frame's width: a stage scale of 0.5.
  Object.defineProperty(HTMLElement.prototype, "clientWidth", { configurable: true, get: () => 540 });
});
afterEach(() => {
  cleanup();
  if (original) Object.defineProperty(HTMLElement.prototype, "clientWidth", original);
});

function sceneAt(sec: number): Scene {
  const look = buildLook(passthroughRecipe(info, "engine", 1), info);
  return {
    look,
    src: { width: info.width, height: info.height },
    state: stateAt(timeline, sec),
    mainUrl: "main.mp4",
    bannerUrl: "banner.webm",
    bannerPlace: placeBanner(look.out, { w: 1080, h: 1920 }, WHOLE_PICTURE, { size: 0.5, at: { x: 0.5, y: 0.25 } }),
    firstFrame: null,
    main: { current: null },
    banner: { current: null },
  };
}

test("the banner sits where placeBanner puts it, and its outline follows it at the stage's scale", () => {
  const scene = sceneAt(3);
  const view = render(<PreviewStage aspect={9 / 16} scene={scene} bannerEdit={edit} />);
  const place = scene.bannerPlace;
  if (!place) throw new Error("no placement");
  const video = view.container.querySelector<HTMLElement>(".pv-banner");
  expect(video?.style.width).toBe(`${place.w}px`);
  expect(video?.style.top).toBe(`${(1920 - place.h) / 2 + place.dy}px`);
  const card = view.getByRole("group");
  expect(card.style.left).toBe(`${place.card.x * 0.5}px`);
  expect(card.style.width).toBe(`${place.card.w * 0.5}px`);
});

test("nothing is offered without the callback, nor while the banner is off the picture", () => {
  const without = render(<PreviewStage aspect={9 / 16} scene={sceneAt(3)} />);
  expect(without.queryByRole("group")).toBeNull();
  cleanup();
  const early = render(<PreviewStage aspect={9 / 16} scene={sceneAt(1)} bannerEdit={edit} />);
  expect(early.queryByRole("group")).toBeNull();
});
