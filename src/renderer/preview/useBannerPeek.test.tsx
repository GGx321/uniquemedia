import { expect, mock, test } from "bun:test";
import { renderHook } from "@testing-library/react";
import { planTimeline } from "../../core/timeline";
import { useBannerPeek } from "./useBannerPeek";
import type { Playback } from "./usePlayback";

const timeline = planTimeline({ revealSec: 0, mainSec: 10, banner: { atSec: 0, durationSec: 7, pauseVideo: false } });

function mount(t: number, laid: string | null) {
  const seek = mock((_sec: number) => {});
  const pb: Playback = { t, playing: false, toggle: () => {}, seek, scrub: { begin: () => {}, end: () => {} } };
  const r = renderHook((p: { laid: string | null }) => useBannerPeek(pb, timeline, p.laid), { initialProps: { laid } });
  return { r, seek };
}

test("a drag does not move the clock, though the banner is still in its first second", () => {
  const { r, seek } = mount(0.5, null);
  r.rerender({ laid: "a" });
  expect(seek).toHaveBeenCalledTimes(1);
  r.result.current.scrub.begin();
  r.rerender({ laid: "a, moved" });
  r.result.current.scrub.end();
  expect(seek).toHaveBeenCalledTimes(1);
  r.rerender({ laid: "a, moved, bigger" });
  expect(seek).toHaveBeenCalledTimes(2);
});

test("another video under the same banner does not move the clock", () => {
  const { r, seek } = mount(0, "a");
  expect(seek).toHaveBeenCalledTimes(1);
  // Its clip is being made: for a moment there is nothing to show.
  r.rerender({ laid: null });
  r.rerender({ laid: "a" });
  expect(seek).toHaveBeenCalledTimes(1);
});
