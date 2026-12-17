import { test, expect } from "bun:test";
import { firstUsableVideo, misfitOf, planBatch } from "./batchPlan";
import { initialSettings, type SettingsState } from "./components/SettingsPanel";
import type { FileEntry } from "./useFileList";
import type { MediaInfo } from "../core/types";
import { newText, type TextValue } from "./text/textLayer";

const video = (durationSec: number): MediaInfo => ({ kind: "video", durationSec, width: 1080, height: 1920, hasAudio: true });
const photo: MediaInfo = { kind: "photo", durationSec: 0, width: 4000, height: 3000, hasAudio: false };
const ready = (info: MediaInfo): FileEntry => ({ state: "ready", info });

const banner = { path: "/b.webm", durationSec: 5, width: 1080, height: 1920, hasAudio: false, box: { x: 0, y: 0, w: 1, h: 1 }, atSec: 0, volume: 1, pauseVideo: false, size: 1, at: null };
const withBanner = (patch: Partial<typeof banner>, s: SettingsState = initialSettings): SettingsState => ({
  ...s,
  banner: { ...banner, ...patch },
});

const entries = new Map<string, FileEntry>([
  ["/in/long.mp4", ready(video(12))],
  ["/in/short.mp4", ready(video(4))],
  ["/in/pic.jpg", ready(photo)],
  ["/in/broken.mov", { state: "unusable", reason: "no video" }],
]);
const paths = [...entries.keys()];

test("a banner that does not fit marks the short video, still sends it, and leaves out the unreadable file", () => {
  const plan = planBatch(paths, entries, withBanner({ atSec: 0 }));
  expect(plan.verdicts.get("/in/long.mp4")?.kind).toBe("ok");
  expect(plan.verdicts.get("/in/short.mp4")?.kind).toBe("misfit");
  expect(plan.verdicts.get("/in/pic.jpg")?.kind).toBe("ok");
  expect(plan.misfits).toBe(1);
  expect(plan.send).toEqual(["/in/long.mp4", "/in/short.mp4", "/in/pic.jpg"]);
  expect(plan.renderable).toBe(2);
});

test("the verdict follows the settings: a later banner, a pause and the frame's delay all move the fit", () => {
  const at = (s: SettingsState) => planBatch(paths, entries, s).verdicts.get("/in/long.mp4")?.kind;
  expect(at(withBanner({ atSec: 7 }))).toBe("ok");
  // 8 s + 5 s runs past 12 s...
  expect(at(withBanner({ atSec: 8 }))).toBe("misfit");
  // ...unless the banner holds the footage: it only has to start while it runs.
  expect(at(withBanner({ atSec: 8, pauseVideo: true }))).toBe("ok");
  // The delay runs under the footage and gives the banner no time: it still does not fit.
  const framed = withBanner({ atSec: 8 });
  expect(at({ ...framed, advanced: { ...framed.advanced, frame: true, frameDelaySec: 2 } })).toBe("misfit");
});

const withDelay = (sec: number, s: SettingsState = initialSettings): SettingsState => ({
  ...s,
  advanced: { ...s.advanced, frame: true, frameDelaySec: sec },
});

test("a delay the short video cannot show in marks it without any banner, and is counted apart from the banner's misfits", () => {
  const plan = planBatch(paths, entries, withDelay(3.5)); // 4 s: needs 4.5
  expect(plan.verdicts.get("/in/short.mp4")?.kind).toBe("misfit");
  expect(plan.verdicts.get("/in/long.mp4")?.kind).toBe("ok");
  expect(plan.delayMisfits).toBe(1);
  expect(plan.misfits).toBe(0);
  expect(plan.verdicts.get("/in/pic.jpg")?.kind).toBe("ok");
});

test("the delay's boundary: a second left after it still fits", () => {
  expect(planBatch(paths, entries, withDelay(3)).delayMisfits).toBe(0);
});

test("a delay is ignored while the frame is off", () => {
  const off = { ...initialSettings, advanced: { ...initialSettings.advanced, frame: false, frameDelaySec: 50 } };
  expect(planBatch(paths, entries, off).delayMisfits).toBe(0);
});

test("without a banner nothing misfits", () => {
  expect(planBatch(paths, entries, initialSettings).misfits).toBe(0);
});

test("a file still being read is neither sent nor counted, and holds the plan as reading", () => {
  const plan = planBatch(["/in/a.mp4"], new Map([["/in/a.mp4", { state: "reading" } as FileEntry]]), initialSettings);
  expect(plan.reading).toBe(true);
  expect(plan.send).toEqual([]);
  expect(plan.hasVideo).toBe(true);
});

test("a list of stills has no video settings; an unreadable one does not bring them back", () => {
  const plan = planBatch(
    ["/in/pic.jpg", "/in/broken.mov"],
    new Map<string, FileEntry>([["/in/pic.jpg", ready(photo)], ["/in/broken.mov", entries.get("/in/broken.mov")!]]),
    initialSettings
  );
  expect(plan.hasVideo).toBe(false);
  expect(plan.hasPhoto).toBe(true);
});

test("the preview is the first video that could be read, not the first file", () => {
  expect(firstUsableVideo(["/in/broken.mov", "/in/pic.jpg", "/in/short.mp4", "/in/long.mp4"], entries)?.path).toBe("/in/short.mp4");
  expect(firstUsableVideo(["/in/pic.jpg"], entries)).toBeNull();
});

test("a banner is judged against the picture's own length when the sound outlasts it", () => {
  const long: MediaInfo = { ...video(12), pictureSec: 9 };
  // Ends at 12 s: inside the container, past the picture.
  expect(misfitOf(long, withBanner({ atSec: 7 }))).not.toBeNull();
  expect(misfitOf(long, withBanner({ atSec: 4 }))).toBeNull();
});

test("a pausing banner that starts too late says so in its own words", () => {
  const message = misfitOf(video(10), withBanner({ atSec: 10, pauseVideo: true }))?.message;
  expect(message).toBe("The banner must start before the video ends: it starts at 10 s, but the video is only 10 s long.");
});

const withText = (patch: Partial<TextValue>, s: SettingsState = initialSettings): SettingsState => ({
  ...s,
  texts: [...s.texts, { ...newText(0), text: "Hi", ...patch }],
});

test("a caption that starts after a short video ends marks it, counted apart from the banner's and the delay's", () => {
  const plan = planBatch(paths, entries, withText({ fromSec: 6, toSec: 8 }));
  expect(plan.verdicts.get("/in/short.mp4")).toMatchObject({ kind: "misfit", cause: "text" });
  expect(plan.verdicts.get("/in/long.mp4")?.kind).toBe("ok");
  expect(plan.textMisfits).toBe(1);
  expect(plan.misfits).toBe(0);
  expect(plan.delayMisfits).toBe(0);
  expect(plan.send).toContain("/in/short.mp4");
});

test("a caption for the whole video, a blank one and one that starts just before the end all fit", () => {
  expect(planBatch(paths, entries, withText({})).textMisfits).toBe(0);
  expect(planBatch(paths, entries, withText({ text: "  ", fromSec: 9, toSec: 10 })).textMisfits).toBe(0);
  expect(planBatch(paths, entries, withText({ fromSec: 3.9, toSec: 4.5 })).textMisfits).toBe(0);
});
