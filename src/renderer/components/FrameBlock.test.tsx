import { test, expect } from "bun:test";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { FrameBlock } from "./FrameBlock";
import type { FrameBackdrop } from "../../core/types";

const mount = (misfits: number, frame = true, onBackdrop: (b: FrameBackdrop) => void = () => {}) =>
  render(
    <FrameBlock
      frame={frame}
      delaySec={3}
      misfits={misfits}
      backdrop="nature"
      onFrame={() => {}}
      onDelay={() => {}}
      onBackdrop={onBackdrop}
    />
  );

test("says how many files the delay does not fit and that they are skipped", () => {
  mount(2);
  expect(screen.getByRole("status").textContent).toBe("2 files will be skipped: too short for this delay.");
});

test("says nothing when every file fits", () => {
  mount(0);
  expect(screen.queryByRole("status")).toBeNull();
});

test("with the frame on, the background is a choice of three, nature first and chosen, and a pick is reported", () => {
  const picked: FrameBackdrop[] = [];
  mount(0, true, (b) => picked.push(b));
  const group = screen.getByRole("radiogroup", { name: "Background" });
  const radios = within(group).getAllByRole("radio");
  expect(radios).toHaveLength(3);
  expect(radios[0].getAttribute("aria-checked")).toBe("true");
  fireEvent.click(radios[2]);
  expect(picked).toEqual(["video"]);
});

test("with the frame off, there is no background to choose", () => {
  mount(0, false);
  expect(screen.queryByRole("radiogroup")).toBeNull();
});
