import { afterEach, beforeEach, expect, test } from "bun:test";
import { cleanup, render } from "@testing-library/react";
import { placeBanner, WHOLE_PICTURE } from "../../core/bannerPlace";
import { placeText } from "../../core/textPlace";
import { passthroughRecipe } from "../../core/passthrough";
import { planTimeline, stateAt } from "../../core/timeline";
import type { MediaInfo } from "../../core/types";
import type { CardEdit } from "./CardHandles";
import { buildLook } from "./previewLook";
import { PreviewStage, type CardSpec, type Scene } from "./PreviewStage";

const info: MediaInfo = { kind: "video", durationSec: 10, width: 1080, height: 1920, hasAudio: false };
const timeline = planTimeline({ revealSec: 0, mainSec: 10, banner: { atSec: 2, durationSec: 3, pauseVideo: false } });
const edit: CardEdit = { size: 0.5, minSize: 0.2, maxSize: 2, onChange: () => {}, scrub: { begin: () => {}, end: () => {} }, playing: false };

const original = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "clientWidth");
beforeEach(() => {
  // Half the frame's width: a stage scale of 0.5.
  Object.defineProperty(HTMLElement.prototype, "clientWidth", { configurable: true, get: () => 540 });
});
afterEach(() => {
  cleanup();
  if (original) Object.defineProperty(HTMLElement.prototype, "clientWidth", original);
});

const cardOf = (place: { card: { x: number; y: number; w: number; h: number } }): CardSpec => ({
  key: "banner",
  card: place.card,
  edit,
  label: "Banner",
  selected: true,
  onSelect: () => {},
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
    texts: [],
    firstFrame: null,
    main: { current: null },
    banner: { current: null },
  };
}

test("the banner sits where placeBanner puts it, and its outline follows it at the stage's scale", () => {
  const scene = sceneAt(3);
  const place = scene.bannerPlace;
  if (!place) throw new Error("no placement");
  const view = render(<PreviewStage aspect={9 / 16} scene={scene} cards={[cardOf(place)]} />);
  const video = view.container.querySelector<HTMLElement>(".pv-banner");
  expect(video?.style.width).toBe(`${place.w}px`);
  expect(video?.style.top).toBe(`${(1920 - place.h) / 2 + place.dy}px`);
  const card = view.getByRole("group");
  expect(card.style.left).toBe(`${place.card.x * 0.5}px`);
  expect(card.style.width).toBe(`${place.card.w * 0.5}px`);
});

test("nothing is offered without cards", () => {
  const without = render(<PreviewStage aspect={9 / 16} scene={sceneAt(3)} />);
  expect(without.queryByRole("group")).toBeNull();
});

test("a caption is a canvas in the world at the card placeText gave it, and moving it draws nothing again", () => {
  const look = buildLook(passthroughRecipe(info, "engine", 1), info);
  const layout = { w: 400, h: 120, fontPx: 100, lines: [], plates: [], stroke: 0 };
  const style = { key: "montserrat" as const, color: "#ffffff", backing: "none" as const };
  const at = (x: number, y: number) => ({ ...sceneAt(3), texts: [{ id: "t", layout, place: placeText(look.out, layout, { x, y }), style }] });
  const draws: number[] = [];
  const original = HTMLCanvasElement.prototype.getContext;
  HTMLCanvasElement.prototype.getContext = (() => (draws.push(1), null)) as unknown as typeof original;
  try {
    const first = at(0.5, 0.2);
    const view = render(<PreviewStage aspect={9 / 16} scene={first} />);
    const canvas = view.container.querySelector<HTMLCanvasElement>("canvas.pv-text");
    const place = first.texts[0]?.place;
    if (!canvas || !place) throw new Error("no caption canvas");
    expect(canvas.style.left).toBe(`${place.card.x}px`);
    expect(canvas.style.width).toBe(`${place.w}px`);
    expect(draws.length).toBe(1);
    view.rerender(<PreviewStage aspect={9 / 16} scene={{ ...at(0.5, 0.6), texts: [{ ...at(0.5, 0.6).texts[0]!, layout }] }} />);
    expect(canvas.style.top).toBe(`${at(0.5, 0.6).texts[0]?.place.card.y}px`);
    expect(draws.length).toBe(1);
  } finally {
    HTMLCanvasElement.prototype.getContext = original;
  }
});
