import { describe, expect, test } from "bun:test";
import { createLatest } from "./latest";
import { advance, isStalled, planSync, type MediaView } from "./previewClock";

const view = (over: Partial<MediaView> = {}): MediaView => ({ currentTime: 0, paused: true, seeking: false, readyState: 4, ...over });

describe("planSync", () => {
  test("a held picture stands still: no seek while it is on its moment", () => {
    expect(planSync({ sec: 4, running: false }, true, view({ currentTime: 4.01, paused: true }))).toEqual({ seekTo: null, action: null });
  });
  test("a running video is paused when the clock holds it", () => {
    expect(planSync({ sec: 4, running: false }, true, view({ currentTime: 4.2, paused: false }))).toEqual({ seekTo: 4, action: "pause" });
  });
  test("small drift is left alone, large drift is seeked back", () => {
    expect(planSync({ sec: 5, running: true }, true, view({ currentTime: 5.14, paused: false })).seekTo).toBeNull();
    expect(planSync({ sec: 5, running: true }, true, view({ currentTime: 5.16, paused: false })).seekTo).toBe(5);
  });
  test("starts from where the clock says", () => {
    expect(planSync({ sec: 2, running: true }, true, view({ currentTime: 0 }))).toEqual({ seekTo: 2, action: "play" });
  });
  test("a paused clock pauses everything", () => {
    expect(planSync({ sec: 2, running: true }, false, view({ currentTime: 2, paused: false })).action).toBe("pause");
  });
});

describe("clock", () => {
  test("waits for a running video that cannot show a frame, not for a held one", () => {
    expect(isStalled({ sec: 1, running: true }, true, view({ readyState: 2 }))).toBe(true);
    expect(isStalled({ sec: 1, running: true }, true, view({ seeking: true }))).toBe(true);
    expect(isStalled({ sec: 1, running: false }, true, view({ readyState: 0 }))).toBe(false);
  });
  test("stops at the end", () => {
    expect(advance(9.9, 0.5, 10)).toEqual({ t: 10, ended: true });
    expect(advance(1, 0.5, 10)).toEqual({ t: 1.5, ended: false });
  });
});

test("only the newest answer counts", () => {
  const latest = createLatest();
  const first = latest.begin();
  const second = latest.begin();
  expect(first()).toBe(false);
  expect(second()).toBe(true);
  latest.cancel();
  expect(second()).toBe(false);
});
