import { test, expect } from "bun:test";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { BannerBlock, type BannerValue } from "./BannerBlock";

const banner: BannerValue = {
  path: "/b/promo.webm", durationSec: 5.2, width: 1080, height: 1920, hasAudio: true, box: { x: 0, y: 0, w: 1, h: 1 },
  atSec: 3, volume: 1, pauseVideo: false, size: 1, at: null,
};

function mount(value: BannerValue | null, onChange: (v: BannerValue) => void = () => {}, maxSize = 1.7) {
  return render(<BannerBlock value={value} misfits={0} maxSize={maxSize} onPick={() => {}} onChange={onChange} onRemove={() => {}} />);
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

test("the size slider runs to what fits, and a stored size above it shows as the largest", () => {
  mount({ ...banner, size: 2.5 });
  const slider = screen.getByLabelText("Banner size") as HTMLInputElement;
  expect(slider.max).toBe("1.7");
  expect(slider.min).toBe("0.2");
  expect(slider.value).toBe("1.7");
});

test("reset shows only for a moved banner and puts size and place back", () => {
  mount(banner);
  expect(screen.queryByRole("button", { name: "Reset size and place" })).toBeNull();
  cleanup();
  let v: BannerValue = { ...banner, size: 1.3, at: { x: 0.4, y: 0.6 } };
  mount(v, (x) => (v = x));
  fireEvent.click(screen.getByRole("button", { name: "Reset size and place" }));
  expect(v).toMatchObject({ size: 1, at: null, atSec: 3 });
});

test("the size slider changes the size and keeps the place", () => {
  let v: BannerValue = { ...banner, at: { x: 0.4, y: 0.6 } };
  mount(v, (x) => (v = x));
  fireEvent.change(screen.getByLabelText("Banner size"), { target: { value: "0.5" } });
  expect(v).toMatchObject({ size: 0.5, at: { x: 0.4, y: 0.6 } });
});
