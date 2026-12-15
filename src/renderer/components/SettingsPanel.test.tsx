import { test, expect } from "bun:test";
import { render, screen, fireEvent } from "@testing-library/react";
import {
  SettingsPanel,
  coverMissing,
  settingsToOptions,
  settingsToPhotoOptions,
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
  advanced: {
    keepTrendAudio: true,
    allowMirror: true,
    targetDistance: 123,
    strength: 1.3,
    identity: "engine",
    edgeMode: "fit",
    firstFrame: "black",
    cover: null,
    frame: true,
    frameDelaySec: 2.5,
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
    identity: "engine",
    edgeMode: "fit",
    firstFrame: "black",
    coverPath: null,
    frame: true,
    frameDelaySec: 2.5,
    videoVolume: 0.4,
    banner: null,
    capcutMark: false,
    distortion: false,
    distortionAxis: "h",
    distortionStrength: 0.5,
  });
});

test("the banner goes out as its path and its three choices, and the delay only with the frame on", () => {
  const banner = {
    path: "/b/promo.webm", durationSec: 5, width: 1080, height: 1920, hasAudio: true,
    atSec: 3.5, volume: 0.6, pauseVideo: true,
  };
  const opts = settingsToOptions({ ...state, banner, advanced: { ...state.advanced, frame: false } });
  expect(opts.banner).toEqual({ path: "/b/promo.webm", atSec: 3.5, volume: 0.6, pauseVideo: true });
  expect("frameDelaySec" in opts).toBe(false);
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

test("settingsToPhotoOptions keeps «Уникализация» and drops what only footage reads", () => {
  expect(settingsToPhotoOptions({ ...state, uniquify: false })).toEqual({
    uniquify: false,
    strength: 1.3,
    exportFormat: "feed",
    allowMirror: true,
    targetDistance: 123,
    identity: "engine",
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
  expect(screen.queryByLabelText("Сохранить оригинальный звук")).toBeNull();
  expect(screen.queryByRole("radiogroup", { name: "Первый кадр" })).toBeNull();
  expect(screen.queryByLabelText("В рамке")).toBeNull();
  expect(screen.queryByText("Баннер")).toBeNull();
  expect(screen.queryByLabelText("Громкость видео")).toBeNull();
  expect(screen.getByLabelText("Сохранять края кадра")).toBeDefined();
  expect(screen.getByLabelText("Зеркальное отражение")).toBeDefined();
});

test("one video in the list brings the video settings back", () => {
  renderPanel([...still, ...clip]);
  expect(screen.getByLabelText("Сохранить оригинальный звук")).toBeDefined();
  expect(screen.getByRole("radiogroup", { name: "Первый кадр" })).toBeDefined();
  expect(screen.getByLabelText("В рамке")).toBeDefined();
  expect(screen.getByLabelText("Громкость видео")).toBeDefined();
  // The stills among them still use the edge mode.
  expect(screen.getByLabelText("Сохранять края кадра")).toBeDefined();
});

test("the video volume slider reaches the options a video batch is sent", () => {
  let next: SettingsState = state;
  renderPanel(clip, state, { onChange: (s) => (next = s) });
  fireEvent.change(screen.getByLabelText("Громкость видео"), { target: { value: "0.4" } });
  expect(settingsToOptions(next).videoVolume).toBeCloseTo(0.4, 5);
});

test("an empty list shows the full set", () => {
  renderPanel([]);
  expect(screen.getByLabelText("В рамке")).toBeDefined();
  expect(screen.getByRole("button", { name: "Выбрать баннер" })).toBeDefined();
});

test("«Уникализация» off drops the controls only the draw reads", () => {
  renderPanel(clip, { ...state, uniquify: false });
  expect(screen.queryByLabelText("Сила изменений")).toBeNull();
  expect(screen.queryByLabelText("Зеркальное отражение")).toBeNull();
  expect(screen.queryByLabelText("Сохранить оригинальный звук")).toBeNull();
  // What the user asked for by name stays.
  expect(screen.getByLabelText("В рамке")).toBeDefined();
});

test("the pick button asks the host, not the panel, for the picture", () => {
  let picked = 0;
  renderPanel(clip, { ...state, advanced: { ...state.advanced, firstFrame: "photo" } }, { onPickCover: () => picked++ });
  fireEvent.click(screen.getByRole("button", { name: "Выбрать фото" }));
  expect(picked).toBe(1);
});

const runButton = (): HTMLButtonElement => {
  const b = screen.getByRole("button", { name: /Уникализировать|Обработать/ });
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
    [["/in/broken.mov", { state: "unusable", reason: "нет видео" }]],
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
  expect(screen.getByRole("button", { name: /Стоп/ })).toBeDefined();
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
