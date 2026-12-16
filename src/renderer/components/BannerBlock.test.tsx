import { test, expect } from "bun:test";
import { fireEvent, render, screen } from "@testing-library/react";
import { BannerBlock, type BannerValue } from "./BannerBlock";

const banner: BannerValue = {
  path: "/b/promo.webm", durationSec: 5.2, width: 1080, height: 1920, hasAudio: true, box: { x: 0, y: 0, w: 1, h: 1 },
  atSec: 3, volume: 1, pauseVideo: false,
};

function mount(value: BannerValue | null, onChange: (v: BannerValue) => void = () => {}) {
  return render(<BannerBlock value={value} misfits={0} onPick={() => {}} onChange={onChange} onRemove={() => {}} />);
}

test("the arrows move the start by half a second and never below zero", () => {
  let v = { ...banner, atSec: 0.5 };
  mount(v, (x) => (v = x));
  const field = screen.getByLabelText("Appears after");
  fireEvent.keyDown(field, { key: "ArrowUp" });
  expect(v.atSec).toBe(1);
  v = { ...banner, atSec: 0 };
  fireEvent.keyDown(field, { key: "ArrowDown" });
  expect(v.atSec).toBe(0);
});

test("a silent banner has its volume disabled and says why", () => {
  mount({ ...banner, hasAudio: false });
  const slider = screen.getByLabelText("Banner volume");
  expect(slider instanceof HTMLInputElement && slider.disabled).toBe(true);
  expect(screen.getByText("the banner has no sound")).toBeDefined();
});
