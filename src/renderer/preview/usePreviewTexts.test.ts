import { expect, test } from "bun:test";
import { planTimeline } from "../../core/timeline";
import { newText, textTimes, type TextValue } from "../text/textLayer";
import { textPeekItems } from "./usePreviewTexts";

const caption = (patch: Partial<TextValue>): TextValue => ({ ...newText(0), text: "x", ...patch });

test("only a timed caption is looked at: one on for the whole video never moves the clock", () => {
  const usable = [caption({ id: "whole" }), caption({ id: "timed", fromSec: 2, toSec: 5 }), caption({ id: "late", fromSec: 12, toSec: 14 })];
  const timeline = planTimeline({ revealSec: 0, mainSec: 10, banner: null, texts: textTimes(usable) });
  expect(textPeekItems(usable, timeline).map((i) => [i.key, i.startSec, i.durationSec])).toEqual([["timed", 2, 3]]);
});
