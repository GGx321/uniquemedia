import { test, expect } from "bun:test";
import { render, screen, fireEvent } from "@testing-library/react";
import { CopyCard } from "./CopyCard";
import type { UiCopy } from "../types";

const done: UiCopy = {
  index: 6, name: "clip.mp4 · 7", file: "fskjweoVCSDOhfwe.mp4", status: "done",
  verify: { minDistance: 118, passed: true }, thumb: "data:image/jpeg;base64,AAAA",
};

test("renders unique badge", () => {
  render(<CopyCard copy={done} onOpen={() => {}} onReveal={() => {}} />);
  expect(screen.getByText(/Уникально/)).toBeDefined();
});

test("a done card keeps its source's name and tells the file's own", () => {
  render(<CopyCard copy={done} onOpen={() => {}} onReveal={() => {}} />);
  expect(screen.getByText("clip.mp4 · 7")).toBeDefined();
  expect(screen.getByText("fskjweoVCSDOhfwe.mp4")).toBeDefined();
});

test("the buttons fire with the copy's index", () => {
  const fired: string[] = [];
  render(<CopyCard copy={done} onOpen={(i) => fired.push(`open ${i}`)} onReveal={(i) => fired.push(`reveal ${i}`)} />);
  fireEvent.click(screen.getByText(/Открыть/));
  fireEvent.click(screen.getByText(/Папка/));
  expect(fired).toEqual(["open 6", "reveal 6"]);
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
