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

const LONG = "SaveClip.App_AQOVAjbFRisC4q9oIwAw9qnZ6H6fzKs4RBSbTLQ9G2G3nKois3BXLF7YBSwYJe3-s.mp4";

test("a card is titled by its new file while it renders and when it is done, its source shortened below", () => {
  for (const status of ["rendering", "done"] as const) {
    const { container, unmount } = render(<CopyCard copy={{ ...done, name: LONG, status }} onOpen={() => {}} onReveal={() => {}} />);
    expect(container.querySelector(".copy-name")?.textContent).toBe("fskjweoVCSDOhfwe.mp4");
    expect(screen.getByTitle(LONG).textContent?.length).toBeLessThan(40);
    unmount();
  }
});

test("a card with no file yet is titled by its source, shortened", () => {
  render(<CopyCard copy={{ index: 0, name: LONG, status: "pending" }} onOpen={() => {}} onReveal={() => {}} />);
  expect(screen.getByTitle(LONG).className).toBe("copy-name");
  expect(screen.queryByText(LONG)).toBeNull();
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
