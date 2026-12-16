import { test, expect, afterEach } from "bun:test";
import { act, renderHook } from "@testing-library/react";
import { planTimeline } from "../../core/timeline";
import { usePlayback } from "./usePlayback";

const hide = (hidden: boolean) => {
  Object.defineProperty(document, "hidden", { configurable: true, get: () => hidden });
  document.dispatchEvent(new Event("visibilitychange"));
};
afterEach(() => hide(false));

function start() {
  const main = { current: document.createElement("video") };
  let pauses = 0;
  main.current.pause = () => { pauses++; };
  main.current.play = () => Promise.resolve();
  const hook = renderHook(() =>
    usePlayback({
      timeline: planTimeline({ revealSec: 0, mainSec: 5, banner: null }),
      endSec: 5, active: true, ready: true,
      main, banner: { current: null },
      mainVolume: 1, bannerVolume: 1, muted: false,
    })
  );
  act(() => hook.result.current.toggle());
  return { hook, pauses: () => pauses };
}

test("a window that goes hidden pauses the player and its sound", () => {
  const { hook, pauses } = start();
  expect(hook.result.current.playing).toBe(true);
  const before = pauses();
  act(() => hide(true));
  expect(hook.result.current.playing).toBe(false);
  expect(pauses()).toBeGreaterThan(before);
});

test("a window that comes back does not start the player by itself", () => {
  const { hook } = start();
  act(() => hide(true));
  act(() => hide(false));
  expect(hook.result.current.playing).toBe(false);
});
