import { StrictMode } from "react";
import { test, expect } from "bun:test";
import { fireEvent, render, waitFor } from "@testing-library/react";
import { PreviewPlayer, type PreviewApi } from "./PreviewPlayer";
import { initialSettings, settingsToOptions } from "../components/SettingsPanel";
import type { MediaInfo } from "../../core/types";
import type { BannerPick } from "../../../electron/ipc";
import type { BannerValue } from "../components/BannerBlock";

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

const clipOf = (durationSec: number) =>
  Promise.resolve({ bytes: new Uint8Array([1]), width: 1080, height: 1920, durationSec, hasAudio: false });
const readyApi: PreviewApi = { ...api, previewSource: () => clipOf(10), previewBanner: () => clipOf(4) };
const pick: BannerPick = { path: "/b.webm", durationSec: 4, width: 1080, height: 1920, hasAudio: false, box: { x: 0.2, y: 0.4, w: 0.6, h: 0.2 } };
const bannerAt = (size: number): BannerValue => ({ ...pick, atSec: 6, volume: 1, pauseVideo: false, size, at: null });
const video = { path: "/v.mp4", info: { kind: "video", durationSec: 10, width: 1080, height: 1920, hasAudio: false } as const };

test("the player shows a banner that has been picked or resized, and Play then runs it from its entrance", async () => {
  URL.createObjectURL = () => "blob:test";
  const view = (b: BannerValue) => (
    <StrictMode>
      <PreviewPlayer
        source={video}
        options={settingsToOptions({ ...initialSettings, banner: b })}
        banner={b}
        cover={null}
        active
        videoCount={1}
        api={readyApi}
      />
    </StrictMode>
  );
  const r = render(view(bannerAt(1)));
  const clock = () => r.container.querySelector(".pv-time")?.textContent ?? "";
  // The banner runs 6 s to 10 s: its middle is 8 s.
  await waitFor(() => expect(clock().startsWith("0:08")).toBe(true));
  const ruler = r.getByRole("slider");
  fireEvent.keyDown(ruler, { key: "Home" });
  expect(clock().startsWith("0:00")).toBe(true);
  r.rerender(view(bannerAt(0.5)));
  await waitFor(() => expect(clock().startsWith("0:08")).toBe(true));
  fireEvent.click(r.getByRole("button", { name: "Play" }));
  expect(clock().startsWith("0:05")).toBe(true);
});

test("a moment the user has gone to is where Play starts", async () => {
  URL.createObjectURL = () => "blob:test";
  const b = bannerAt(1);
  const r = render(
    <PreviewPlayer source={video} options={settingsToOptions({ ...initialSettings, banner: b })} banner={b} cover={null} active videoCount={1} api={readyApi} />
  );
  const clock = () => r.container.querySelector(".pv-time")?.textContent ?? "";
  await waitFor(() => expect(clock().startsWith("0:08")).toBe(true));
  fireEvent.keyDown(r.getByRole("slider"), { key: "Home" });
  fireEvent.click(r.getByRole("button", { name: "Play" }));
  expect(clock().startsWith("0:00")).toBe(true);
});

test("the outline is round the banner's card, not round its whole picture", async () => {
  URL.createObjectURL = () => "blob:test";
  const width = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "clientWidth");
  // Half the frame's width: a stage scale of 0.5.
  Object.defineProperty(HTMLElement.prototype, "clientWidth", { configurable: true, get: () => 540 });
  try {
    const b = bannerAt(1);
    const r = render(
      <PreviewPlayer source={video} options={settingsToOptions({ ...initialSettings, banner: b })} banner={b} cover={null} active videoCount={1} api={readyApi} onBannerChange={() => {}} />
    );
    const card = await waitFor(() => r.getByRole("group"));
    expect([card.style.left, card.style.top, card.style.width, card.style.height]).toEqual(["108px", "384px", "324px", "192px"]);
  } finally {
    if (width) Object.defineProperty(HTMLElement.prototype, "clientWidth", width);
  }
});
