import { expect, test } from "bun:test";
import { renderHook } from "@testing-library/react";
import { planTimeline } from "../../core/timeline";
import { newText, textTimes, type TextValue } from "../text/textLayer";
import { textPeekItems, usePreviewTexts } from "./usePreviewTexts";

const caption = (patch: Partial<TextValue>): TextValue => ({ ...newText(0), text: "x", ...patch });

test("only a timed caption is looked at, and one the video does not reach has nothing to show", () => {
  const usable = [caption({ id: "whole" }), caption({ id: "timed", fromSec: 2, toSec: 5 }), caption({ id: "late", fromSec: 12, toSec: 14 })];
  const timeline = planTimeline({ revealSec: 0, mainSec: 10, banner: null, texts: textTimes(usable) });
  const items = textPeekItems(usable, timeline, false);
  expect(items.map((i) => [i.key, i.startSec, i.durationSec, i.laid !== null])).toEqual([["timed", 2, 3, true], ["late", 12, -2, false]]);
});

test("under a black or a cover first frame a whole-video caption is looked at right after that frame", () => {
  const usable = [caption({ id: "whole" })];
  const timeline = planTimeline({ revealSec: 0, mainSec: 10, banner: null, texts: textTimes(usable) });
  const [item] = textPeekItems(usable, timeline, true);
  expect(item?.startSec).toBeCloseTo(1 / 30, 9);
  expect(item?.lookAtSec).toBe(item?.startSec);
});

test("a caption is on the picture in its time only, and to the very end when it has none", () => {
  const usable = [caption({ id: "whole" }), caption({ id: "timed", fromSec: 2, toSec: 5 })];
  const timeline = planTimeline({ revealSec: 0, mainSec: 10, banner: null, texts: textTimes(usable) });
  const layout = { w: 400, h: 100, fontPx: 100, lines: [], plates: [], stroke: 0 };
  const layouts = new Map(usable.map((t) => [t.id, { layout, maxSize: 3 }]));
  const at = (t: number) =>
    renderHook(() =>
      usePreviewTexts({
        usable, layouts, timeline, out: { w: 1080, h: 1920 }, selection: null, onSelect: () => {},
        pb: { t, playing: false, toggle: () => {}, seek: () => {}, scrub: { begin: () => {}, end: () => {} } },
      })
    ).result.current.texts.map((x) => x.id);
  expect(at(1.9)).toEqual(["whole"]);
  expect(at(2)).toEqual(["whole", "timed"]);
  expect(at(5)).toEqual(["whole"]);
  expect(at(10)).toEqual(["whole"]);
});
