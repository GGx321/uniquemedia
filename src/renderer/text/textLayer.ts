import { MAX_BANNER_START_SEC } from "../../core/limits";
import type { TextTime } from "../../core/timeline";
import type { TextFontKey } from "./fonts";

export type TextBacking = "none" | "outline" | "plate";

export interface TextValue {
  id: string;
  text: string;
  font: TextFontKey;
  /** #rrggbb */
  color: string;
  backing: TextBacking;
  /** 1 is the usual letter size. */
  size: number;
  /** The middle, fractions of the frame. */
  at: { x: number; y: number };
  /** 0 with a null `toSec` is the whole video. */
  fromSec: number;
  /** Null: to the end. */
  toSec: number | null;
}

export const MIN_TEXT_SIZE = 0.4;
export const MAX_TEXT_SIZE = 3;
/** «To» is never closer to «From» than this. */
export const MIN_TEXT_SPAN_SEC = 0.5;
/** The stretch a caption gets when it stops being a whole-video one. */
const DEFAULT_TIMED_SEC = 3;

/** The ten swatches, in the order they are shown. */
export const TEXT_COLORS = [
  { key: "white", hex: "#ffffff" },
  { key: "black", hex: "#000000" },
  { key: "red", hex: "#ff3b30" },
  { key: "orange", hex: "#ff9500" },
  { key: "yellow", hex: "#ffd60a" },
  { key: "green", hex: "#34c759" },
  { key: "sky", hex: "#5ac8fa" },
  { key: "blue", hex: "#0a84ff" },
  { key: "violet", hex: "#af52de" },
  { key: "pink", hex: "#ff6fb5" },
] as const;
export type TextColourKey = (typeof TEXT_COLORS)[number]["key"];

const FIRST_Y = 0.2;
const STEP_Y = 0.12;
/** Six rows fit between the first and the bottom; the seventh starts again. */
const ROWS = 6;

let counter = 0;

/** A caption for the list that holds `count` already. */
export function newText(count: number): TextValue {
  return {
    id: `text-${++counter}`,
    text: "",
    font: "montserrat",
    color: "#ffffff",
    backing: "outline",
    size: 1,
    at: { x: 0.5, y: Math.round((FIRST_Y + STEP_Y * (count % ROWS)) * 1000) / 1000 },
    fromSec: 0,
    toSec: null,
  };
}

export const isBlank = (t: { text: string }): boolean => t.text.trim() === "";
/** What is drawn, sent and fitted: a blank caption is none of these. */
export const usableTexts = (texts: readonly TextValue[]): TextValue[] => texts.filter((t) => !isBlank(t));
export const isWhole = (t: Pick<TextValue, "fromSec" | "toSec">): boolean => t.fromSec === 0 && t.toSec === null;

/** From 0 for three seconds, though not past the end of the video. */
export function timedStretch(videoSec: number | null): { fromSec: number; toSec: number } {
  const to = videoSec === null ? DEFAULT_TIMED_SEC : Math.min(DEFAULT_TIMED_SEC, videoSec);
  return { fromSec: 0, toSec: Math.max(MIN_TEXT_SPAN_SEC, to) };
}

/** «From» moved: «To» is pushed along when it would come too close. */
export function withFrom(t: TextValue, sec: number): TextValue {
  const fromSec = Math.min(MAX_BANNER_START_SEC - MIN_TEXT_SPAN_SEC, Math.max(0, sec));
  const toSec = t.toSec === null ? null : Math.max(t.toSec, fromSec + MIN_TEXT_SPAN_SEC);
  return { ...t, fromSec, toSec };
}

/** «To» moved: never closer to «From» than half a second. */
export function withTo(t: TextValue, sec: number): TextValue {
  return { ...t, toSec: Math.min(MAX_BANNER_START_SEC, Math.max(t.fromSec + MIN_TEXT_SPAN_SEC, sec)) };
}

export const textTimes = (texts: readonly TextValue[]): TextTime[] =>
  texts.map((t) => ({ fromSec: t.fromSec, toSec: t.toSec }));
