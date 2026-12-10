import { test, expect } from "bun:test";
import { render, screen, fireEvent } from "@testing-library/react";
import { CopyCard } from "./CopyCard";
import type { UiCopy } from "../types";

const done: UiCopy = {
  index: 6, name: "copy_07.mp4", status: "done",
  verify: { minDistance: 118, passed: true }, thumb: "data:image/jpeg;base64,AAAA",
};

test("renders unique badge", () => {
  render(<CopyCard copy={done} onOpen={() => {}} onReveal={() => {}} />);
  expect(screen.getByText(/Уникально/)).toBeDefined();
});

test("open button fires with the copy name", () => {
  let opened = "";
  render(<CopyCard copy={done} onOpen={() => (opened = done.name)} onReveal={() => {}} />);
  fireEvent.click(screen.getByText(/Открыть/));
  expect(opened).toBe("copy_07.mp4");
});

test("a done file with nothing measured reads as written, with no distance", () => {
  // A file of a metadata batch: its picture is the source's on purpose.
  render(
    <CopyCard
      copy={{ index: 0, name: "IMG_0042.mp4", status: "done", thumb: "data:image/jpeg;base64,AAAA" }}
      onOpen={() => {}}
      onReveal={() => {}}
    />
  );
  expect(screen.getByText(/Готово/).className).toContain("ok");
  expect(screen.queryByTitle("PDQ-дистанция")).toBeNull();
  expect(screen.queryByText(/Уникально/)).toBeNull();
});

test("a failed file shows why on one line, the whole reason in its title", () => {
  const reason = "ffmpeg exited with code 1: moov atom not found in /in/broken.mov";
  render(
    <CopyCard
      copy={{ index: 2, name: "broken.mov", status: "error", error: reason }}
      onOpen={() => {}}
      onReveal={() => {}}
    />
  );
  expect(screen.getByText("Ошибка")).toBeDefined();
  expect(screen.getByTitle(reason).textContent).toBe(reason);
  // There is no file to open.
  expect(screen.queryByText(/Открыть/)).toBeNull();
});

test("shows a warning badge when not passed", () => {
  render(
    <CopyCard
      copy={{ ...done, verify: { minDistance: 40, passed: false } }}
      onOpen={() => {}}
      onReveal={() => {}}
    />
  );
  expect(screen.getByText(/Слабо/)).toBeDefined();
});
