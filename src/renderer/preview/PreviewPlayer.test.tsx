import { test, expect } from "bun:test";
import { render } from "@testing-library/react";
import { PreviewPlayer, type PreviewApi } from "./PreviewPlayer";
import { initialSettings, settingsToOptions } from "../components/SettingsPanel";
import type { MediaInfo } from "../../core/types";

const api: PreviewApi = {
  previewSource: () => new Promise(() => {}),
  previewBanner: () => new Promise(() => {}),
  previewCancel: () => Promise.resolve(),
  previewBackgrounds: () => Promise.resolve(["a.jpg"]),
};
const options = settingsToOptions({
  ...initialSettings,
  advanced: { ...initialSettings.advanced, frame: true, frameDelaySec: 3 },
});
const textWith = (source: { path: string; info: MediaInfo } | null): string =>
  render(
    <PreviewPlayer source={source} options={options} banner={null} cover={null} active videoCount={0} api={api} />
  ).container.textContent ?? "";

test("a delay is not called too long while there is no video to measure it against", () => {
  expect(textWith(null)).not.toContain("must be left after");
  expect(textWith({ path: "/p.jpg", info: { kind: "photo", durationSec: 0, width: 8, height: 8, hasAudio: false } })).not.toContain("must be left after");
});

test("a delay too long for the video is said under the preview", () => {
  expect(textWith({ path: "/v.mp4", info: { kind: "video", durationSec: 3, width: 8, height: 8, hasAudio: false } })).toContain("must be left after");
});
