import { expect, mock, test } from "bun:test";
import { renderHook } from "@testing-library/react";
import { usePeek, type PeekItem } from "./usePeek";
import type { Playback } from "./usePlayback";

const banner = (laid: string | null): PeekItem => ({ key: "banner", laid, startSec: 0, durationSec: 7, edgeSec: 1 });
const caption = (laid: string | null, startSec = 4, durationSec = 2): PeekItem => ({ key: "text-1", laid, startSec, durationSec });

function mount(t: number, items: PeekItem[]) {
  const seek = mock((_sec: number) => {});
  const toggle = mock(() => {});
  const pb: Playback = { t, playing: false, toggle, seek, scrub: { begin: () => {}, end: () => {} } };
  const r = renderHook((p: { items: PeekItem[] }) => usePeek(pb, p.items), { initialProps: { items } });
  return { r, seek, toggle };
}

test("a drag does not move the clock, though the banner is still in its first second", () => {
  const { r, seek } = mount(0.5, [banner(null)]);
  r.rerender({ items: [banner("a")] });
  expect(seek).toHaveBeenCalledTimes(1);
  r.result.current.scrub.begin();
  r.rerender({ items: [banner("a, moved")] });
  r.result.current.scrub.end();
  expect(seek).toHaveBeenCalledTimes(1);
  r.rerender({ items: [banner("a, moved, bigger")] });
  expect(seek).toHaveBeenCalledTimes(2);
});

test("another video under the same banner does not move the clock", () => {
  const { r, seek } = mount(0, [banner("a")]);
  expect(seek).toHaveBeenCalledTimes(1);
  // Its clip is being made: for a moment there is nothing to show.
  r.rerender({ items: [banner(null)] });
  r.rerender({ items: [banner("a")] });
  expect(seek).toHaveBeenCalledTimes(1);
});

test("a timed caption that is added or edited off the picture brings the player to its middle, and Play starts just before it", () => {
  const { r, seek, toggle } = mount(0, []);
  r.rerender({ items: [caption("one")] });
  expect(seek).toHaveBeenLastCalledWith(5);
  r.rerender({ items: [caption("one, restyled")] });
  expect(seek).toHaveBeenCalledTimes(2);
  r.result.current.toggle();
  expect(seek).toHaveBeenLastCalledWith(3.5);
  expect(toggle).toHaveBeenCalledTimes(1);
});

test("a caption already in view is not sought, and one that was not changed is left alone", () => {
  const { r, seek } = mount(4.1, [caption("one")]);
  expect(seek).not.toHaveBeenCalled();
  r.rerender({ items: [caption("one")] });
  r.rerender({ items: [caption("one, restyled")] });
  expect(seek).not.toHaveBeenCalled();
});
