import { test, expect } from "bun:test";
import { render, screen } from "@testing-library/react";
import { FrameBlock } from "./FrameBlock";

const mount = (misfits: number) =>
  render(<FrameBlock frame delaySec={3} misfits={misfits} onFrame={() => {}} onDelay={() => {}} />);

test("says how many files the delay does not fit and that they are skipped", () => {
  mount(2);
  expect(screen.getByRole("status").textContent).toBe("The video will not have time to appear in 2 files: they will be skipped.");
});

test("says nothing when every file fits", () => {
  mount(0);
  expect(screen.queryByRole("status")).toBeNull();
});
