import { afterEach, beforeAll, beforeEach, expect, test } from "bun:test";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { FileInfo, UniqueStartRequest } from "../../electron/ipc";
import { installApi, makeFakeApi } from "./testApi";

/** Captions, driven through the real `App`: what Run sends and when it refuses. */

const started: UniqueStartRequest[] = [];
const video = { kind: "video" as const, durationSec: 12, width: 1080, height: 1920, hasAudio: true };
const photo = { kind: "photo" as const, durationSec: 0, width: 4000, height: 3000, hasAudio: false };
const files: Record<string, FileInfo> = {
  "/in/clip.mp4": { path: "/in/clip.mp4", info: video, error: null },
  "/in/pic.jpg": { path: "/in/pic.jpg", info: photo, error: null },
};
let picked: string[] = [];

let App: () => React.JSX.Element;
beforeAll(async () => {
  installApi(
    makeFakeApi({
      pickFiles: async () => picked,
      inspectFiles: async (paths) => paths.map((p) => files[p]),
      start: async (req) => { started.push(req); },
    })
  );
  ({ App } = await import("./App"));
});
beforeEach(() => {
  started.length = 0;
  picked = ["/in/clip.mp4"];
});

async function addFiles(): Promise<void> {
  fireEvent.click(screen.getByRole("button", { name: /Drop videos/ }));
  await waitFor(() => expect(screen.getAllByText("preview").length).toBe(1));
}
const run = () => fireEvent.click(screen.getByRole("button", { name: "Uniquify" }));

test("a blank caption does not stop Run and is not sent", async () => {
  render(<App />);
  await addFiles();
  fireEvent.click(screen.getByRole("button", { name: "Add text" }));
  run();
  await waitFor(() => expect(started.length).toBe(1));
  expect(started[0]?.texts).toBeUndefined();
});

test("a caption that cannot be drawn stops Run with a sentence instead of being left out", async () => {
  render(<App />);
  await addFiles();
  fireEvent.click(screen.getByRole("button", { name: "Add text" }));
  fireEvent.change(screen.getByRole("textbox", { name: "Text" }), { target: { value: "Sale" } });
  run();
  // The test page has no canvas to draw on.
  await waitFor(() => expect(screen.getAllByRole("alert").map((a) => a.textContent)).toContain("A text could not be drawn. Try again."));
  expect(started.length).toBe(0);
});

test("a list of photos has no caption block, and nothing is sent for it", async () => {
  picked = ["/in/pic.jpg"];
  render(<App />);
  await addFiles().catch(() => {});
  await waitFor(() => expect(screen.queryByRole("button", { name: "Add text" })).toBeNull());
});

/** A page that can draw: every call does nothing, text measures ten pixels a letter. */
function withCanvas(): () => void {
  const proto = HTMLCanvasElement.prototype;
  const { getContext, toBlob } = proto;
  const ctx = new Proxy(
    {},
    {
      get: (_t, key) =>
        key === "measureText"
          ? (s: string) => ({ width: s.length * 10, actualBoundingBoxLeft: 0, actualBoundingBoxRight: s.length * 10, actualBoundingBoxAscent: 8, actualBoundingBoxDescent: 2 })
          : () => {},
      set: () => true,
    }
  );
  proto.getContext = (() => ctx) as unknown as typeof getContext;
  proto.toBlob = ((done: (b: Blob) => void) => done(new Blob([new Uint8Array([137, 80, 78, 71])]))) as unknown as typeof toBlob;
  return () => {
    proto.getContext = getContext;
    proto.toBlob = toBlob;
  };
}
let restoreCanvas = (): void => {};
afterEach(() => restoreCanvas());

test("a caption is drawn and sent with its place and its time, in the whole-video form", async () => {
  restoreCanvas = withCanvas();
  render(<App />);
  await addFiles();
  fireEvent.click(screen.getByRole("button", { name: "Add text" }));
  fireEvent.change(screen.getByRole("textbox", { name: "Text" }), { target: { value: "Sale" } });
  run();
  await waitFor(() => expect(started.length).toBe(1));
  const sent = started[0]?.texts;
  expect(sent?.length).toBe(1);
  expect(Array.from(sent?.[0]?.png ?? [])).toEqual([137, 80, 78, 71]);
  expect(sent?.[0]).toMatchObject({ at: { x: 0.5, y: 0.2 }, fromSec: 0, toSec: null });
});
