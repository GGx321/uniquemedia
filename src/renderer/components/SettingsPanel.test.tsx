import { test, expect } from "bun:test";
import { render, screen, fireEvent } from "@testing-library/react";
import {
  SettingsPanel,
  coverMissing,
  settingsToOptions,
  settingsToPhotoOptions,
  withBanner,
  type SettingsState,
} from "./SettingsPanel";
import { planBatch } from "../batchPlan";
import { MAX_BATCH_COPIES } from "../../core/limits";
import type { FileEntry } from "../useFileList";
import type { MediaInfo } from "../../core/types";

const state: SettingsState = {
  count: 12,
  format: "feed",
  uniquify: true,
  banner: null,
  texts: [],
  advanced: {
    keepTrendAudio: true,
    allowMirror: true,
    targetDistance: 123,
    strength: 1.3,
    identity: "clean",
    edgeMode: "fit",
    firstFrame: "black",
    cover: null,
    frame: true,
    frameDelaySec: 2.5,
    frameBackdrop: "video",
    videoVolume: 0.4,
    capcutMark: false,
    distortion: false,
    distortionAxis: "h",
    distortionStrength: 0.5,
  },
};

const cover = { path: "/p/cover.jpg", thumb: "data:image/jpeg;base64,AAAA" };

const photoInfo: MediaInfo = { kind: "photo", durationSec: 0, width: 4032, height: 3024, hasAudio: false };
const videoInfo: MediaInfo = { kind: "video", durationSec: 5, width: 1080, height: 1920, hasAudio: true };

const ready = (info: MediaInfo): FileEntry => ({ state: "ready", info });

/** The panel over a list of files already read, every callback stubbed. */
function renderPanel(
  files: Array<[string, FileEntry]>,
  s: SettingsState = state,
  extra: { running?: boolean; onChange?: (s: SettingsState) => void; onPickCover?: () => void; onPickBanner?: () => void; onRun?: () => void } = {}
) {
  const paths = files.map(([p]) => p);
  const plan = planBatch(paths, new Map(files), s);
  return render(
    <SettingsPanel
      files={paths}
      plan={plan}
      state={s}
      running={extra.running ?? false}
      bannerMaxSize={3}
      selectedText={null}
      onSelectText={() => {}}
      textMaxSize={3}
      onSelectBanner={() => {}}
      videoSec={null}
      onPickFiles={() => {}}
      onAddFiles={() => {}}
      onRemoveFile={() => {}}
      onClearFiles={() => {}}
      onChange={extra.onChange ?? (() => {})}
      onRun={extra.onRun ?? (() => {})}
      onStop={() => {}}
      onPickCover={extra.onPickCover ?? (() => {})}
      onPickBanner={extra.onPickBanner ?? (() => {})}
    />
  );
}

const clip: Array<[string, FileEntry]> = [["/in/clip.mp4", ready(videoInfo)]];
const still: Array<[string, FileEntry]> = [["/in/IMG_0042.jpg", ready(photoInfo)]];

test("settingsToOptions maps every CopyOptions field", () => {
  expect(settingsToOptions(state)).toEqual({
    uniquify: true,
    strength: 1.3,
    exportFormat: "feed",
    keepTrendAudio: true,
    allowMirror: true,
    targetDistance: 123,
    identity: "clean",
    edgeMode: "fit",
    firstFrame: "black",
    coverPath: null,
    frame: true,
    frameDelaySec: 2.5,
    frameBackdrop: "video",
    videoVolume: 0.4,
    banner: null,
    capcutMark: false,
    distortion: false,
    distortionAxis: "h",
    distortionStrength: 0.5,
  });
});

test("the banner goes out as its path and its three choices, and the delay and the background only with the frame on", () => {
  const banner = {
    path: "/b/promo.webm", durationSec: 5, width: 1080, height: 1920, hasAudio: true, box: { x: 0, y: 0, w: 1, h: 1 },
    atSec: 3.5, volume: 0.6, pauseVideo: true, size: 1, at: null,
  };
  const opts = settingsToOptions({ ...state, banner, advanced: { ...state.advanced, frame: false } });
  expect(opts.banner).toEqual({ path: "/b/promo.webm", atSec: 3.5, volume: 0.6, pauseVideo: true });
  expect("frameDelaySec" in opts).toBe(false);
  expect("frameBackdrop" in opts).toBe(false);
});

test("a moved banner sends its size and place; a banner swapped for another keeps them", () => {
  const banner = {
    path: "/b/promo.webm", durationSec: 5, width: 1080, height: 1920, hasAudio: true, box: { x: 0, y: 0, w: 1, h: 1 },
    atSec: 3.5, volume: 0.6, pauseVideo: true, size: 1.4, at: { x: 0.5, y: 0.25 },
  };
  expect(settingsToOptions({ ...state, banner }).banner).toEqual({
    path: "/b/promo.webm", atSec: 3.5, volume: 0.6, pauseVideo: true, size: 1.4, at: { x: 0.5, y: 0.25 },
  });
  const sizeOnly = settingsToOptions({ ...state, banner: { ...banner, at: null } }).banner;
  expect(sizeOnly).toMatchObject({ size: 1.4, at: null });
  const swapped = withBanner({ ...state, banner }, { ...banner, path: "/b/other.webm" });
  expect(swapped.banner).toMatchObject({ path: "/b/other.webm", size: 1.4, at: { x: 0.5, y: 0.25 } });
});

test("distortion rides with the video options and is dropped for a photo", () => {
  const on = {
    ...state,
    advanced: { ...state.advanced, distortion: true, distortionAxis: "both" as const, distortionStrength: 0.8 },
  };
  const opts = settingsToOptions(on);
  expect(opts.distortion).toBe(true);
  expect(opts.distortionAxis).toBe("both");
  expect(opts.distortionStrength).toBe(0.8);
  const photo = settingsToPhotoOptions(on);
  expect("distortion" in photo).toBe(false);
  expect("distortionAxis" in photo).toBe(false);
  expect("distortionStrength" in photo).toBe(false);
});

test("settingsToOptions sends the chosen cover's path, and only the path", () => {
  const opts = settingsToOptions({ ...state, advanced: { ...state.advanced, firstFrame: "photo", cover } });
  expect(opts.firstFrame).toBe("photo");
  expect(opts.coverPath).toBe("/p/cover.jpg");
  expect("cover" in opts).toBe(false);
  expect("thumb" in opts).toBe(false);
});

test("settingsToPhotoOptions keeps Uniquify and drops what only footage reads", () => {
  expect(settingsToPhotoOptions({ ...state, uniquify: false })).toEqual({
    uniquify: false,
    strength: 1.3,
    exportFormat: "feed",
    allowMirror: true,
    targetDistance: 123,
    identity: "clean",
    edgeMode: "fit",
  });
});

test("the CapCut mark rides with the video options and is dropped from the photo ones", () => {
  const on = { ...state, advanced: { ...state.advanced, capcutMark: true } };
  expect(settingsToOptions(on).capcutMark).toBe(true);
  expect("capcutMark" in settingsToPhotoOptions(on)).toBe(false);
});

test("the cover holds Run only while there is footage to put it on", () => {
  const photoFirst = { ...state, advanced: { ...state.advanced, firstFrame: "photo" as const, cover: null } };
  expect(coverMissing(true, photoFirst)).toBe(true);
  expect(coverMissing(false, photoFirst)).toBe(false);
  expect(coverMissing(true, { ...photoFirst, advanced: { ...photoFirst.advanced, cover } })).toBe(false);
});

test("a list of stills shows no video-only settings, and the edge control", () => {
  renderPanel(still);
  expect(screen.queryByLabelText("Keep the original sound")).toBeNull();
  expect(screen.queryByRole("radiogroup", { name: "First frame" })).toBeNull();
  expect(screen.queryByLabelText("In a frame")).toBeNull();
  expect(screen.queryByText("Banner")).toBeNull();
  expect(screen.queryByLabelText("Video volume")).toBeNull();
  expect(screen.getByLabelText("Keep frame edges")).toBeDefined();
  expect(screen.getByLabelText("Mirror image")).toBeDefined();
});

test("one video in the list brings the video settings back", () => {
  renderPanel([...still, ...clip]);
  expect(screen.getByLabelText("Keep the original sound")).toBeDefined();
  expect(screen.getByRole("radiogroup", { name: "First frame" })).toBeDefined();
  expect(screen.getByLabelText("In a frame")).toBeDefined();
  expect(screen.getByLabelText("Video volume")).toBeDefined();
  // The stills among them still use the edge mode.
  expect(screen.getByLabelText("Keep frame edges")).toBeDefined();
});

test("the video volume slider reaches the options a video batch is sent", () => {
  let next: SettingsState = state;
  renderPanel(clip, state, { onChange: (s) => (next = s) });
  fireEvent.change(screen.getByLabelText("Video volume"), { target: { value: "0.4" } });
  expect(settingsToOptions(next).videoVolume).toBeCloseTo(0.4, 5);
});

test("an empty list shows the full set", () => {
  renderPanel([]);
  expect(screen.getByLabelText("In a frame")).toBeDefined();
  expect(screen.getByRole("button", { name: "Choose banner" })).toBeDefined();
});

test("Uniquify off drops the controls only the draw reads", () => {
  renderPanel(clip, { ...state, uniquify: false });
  expect(screen.queryByLabelText("Strength of changes")).toBeNull();
  expect(screen.queryByLabelText("Mirror image")).toBeNull();
  expect(screen.queryByLabelText("Keep the original sound")).toBeNull();
  // What the user asked for by name stays.
  expect(screen.getByLabelText("In a frame")).toBeDefined();
});

test("the pick button asks the host, not the panel, for the picture", () => {
  let picked = 0;
  renderPanel(clip, { ...state, advanced: { ...state.advanced, firstFrame: "photo" } }, { onPickCover: () => picked++ });
  fireEvent.click(screen.getByRole("button", { name: "Choose photo" }));
  expect(picked).toBe(1);
});

const runButton = (): HTMLButtonElement => {
  const b = screen.getByRole("button", { name: /Uniquify|Process/ });
  if (!(b instanceof HTMLButtonElement)) throw new Error("run is not a button");
  return b;
};

test("Run waits for a picture when the first frame is a photo and the list has footage", () => {
  renderPanel(clip, { ...state, advanced: { ...state.advanced, firstFrame: "photo", cover: null } });
  expect(runButton().disabled).toBe(true);
});

test("Run is enabled once a photo is chosen, and is not held back for a list of stills", () => {
  const photoFirst = { ...state, advanced: { ...state.advanced, firstFrame: "photo" as const, cover } };
  const { unmount } = renderPanel(clip, photoFirst);
  expect(runButton().disabled).toBe(false);
  unmount();
  renderPanel(still, { ...photoFirst, advanced: { ...photoFirst.advanced, cover: null } });
  expect(runButton().disabled).toBe(false);
});

test("Run stays disabled with no files, with only unusable ones, or while one is still being read", () => {
  const cases: Array<Array<[string, FileEntry]>> = [
    [],
    [["/in/broken.mov", { state: "unusable", reason: "no video" }]],
    [...clip, ["/in/slow.mp4", { state: "reading" }]],
  ];
  for (const files of cases) {
    const { unmount } = renderPanel(files);
    expect(runButton().disabled).toBe(true);
    unmount();
  }
});

test("a running batch locks the settings and leaves Stop", () => {
  renderPanel(clip, state, { running: true });
  const lock = document.querySelector("fieldset.lock");
  expect(lock?.hasAttribute("disabled")).toBe(true);
  expect(screen.getByRole("button", { name: /Stop/ })).toBeDefined();
});

test("Run is disabled with a short line when files times copies make an absurd queue", () => {
  const many: Array<[string, FileEntry]> = Array.from({ length: 5 }, (_, i) => [`/in/c${i}.mp4`, ready(videoInfo)]);
  renderPanel(many, { ...state, count: 1000 });
  expect(runButton().disabled).toBe(true);
  expect(screen.getByRole("alert").textContent).toMatch(/5000/);
});

test("a queue at the limit still runs", () => {
  const two: Array<[string, FileEntry]> = Array.from({ length: 2 }, (_, i) => [`/in/c${i}.mp4`, ready(videoInfo)]);
  renderPanel(two, { ...state, count: MAX_BATCH_COPIES / 2 });
  expect(runButton().disabled).toBe(false);
});
