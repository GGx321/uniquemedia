import { test, expect, beforeAll } from "bun:test";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { Api } from "../../electron/ipc";
import type { MediaInfo } from "../core/types";
import { installApi, makeFakeApi } from "./testApi";

/**
 * The renderer's side of the inter-copy check: the phase the main process
 * reports must reach the queue header while the batch runs, and leave with
 * the batch. Driven through the real `App` with the IPC bridge replaced,
 * because the wiring — event → state → `BatchProgress` — is what was missing.
 */

type PostPassCb = Parameters<Api["onPostPass"]>[0];
type BatchDoneCb = Parameters<Api["onBatchDone"]>[0];
type CopyDoneCb = Parameters<Api["onCopyDone"]>[0];
type CopyErrorCb = Parameters<Api["onCopyError"]>[0];
type ProgressCb = Parameters<Api["onBatchProgress"]>[0];

let lastId = "";
const bridge: {
  postPass?: PostPassCb;
  batchDone?: BatchDoneCb;
  copyDone?: CopyDoneCb;
  copyError?: CopyErrorCb;
  progress?: ProgressCb;
} = {};

const photoInfo: MediaInfo = { kind: "photo", durationSec: 0, width: 640, height: 480, hasAudio: false };

const fakeApi: Api = makeFakeApi({
  pickFiles: async () => ["/in/still.jpg"],
  start: async (req) => { lastId = req.batchId; },
  inspectFiles: async (paths) => paths.map((path) => ({ path, info: photoInfo, error: null })),
  onBatchProgress: (cb) => { bridge.progress = cb; },
  onCopyDone: (cb) => { bridge.copyDone = cb; },
  onCopyError: (cb) => { bridge.copyError = cb; },
  onPostPass: (cb) => { bridge.postPass = cb; },
  onBatchDone: (cb) => { bridge.batchDone = cb; },
});

const LABEL = "Checking that the copies differ from each other";

let App: () => React.JSX.Element;

beforeAll(async () => {
  installApi(fakeApi);
  ({ App } = await import("./App"));
});

/** Picks a file and presses Run, so the batch is in its running state. */
async function startBatch(): Promise<void> {
  fireEvent.click(screen.getByRole("button", { name: /Drop videos/ }));
  // Run waits until the file has been read.
  // "Uniquify" is also the mode and the switch's label: the button is the one to press.
  await waitFor(() => expect((screen.getByRole("button", { name: "Uniquify" }) as HTMLButtonElement).disabled).toBe(false));
  fireEvent.click(screen.getByRole("button", { name: "Uniquify" }));
  await waitFor(() => expect(screen.getByText(/Stop/)).toBeDefined());
}

test("shows the inter-copy check with its progress while the batch runs", async () => {
  render(<App />);
  await startBatch();
  expect(screen.queryByText(LABEL)).toBeNull();

  // Other files are still rendering: the check's own phase waits for them.
  act(() => bridge.postPass?.({ batchId: lastId, done: 4, total: 10 }));
  expect(screen.queryByText(LABEL)).toBeNull();

  act(() => bridge.copyDone?.({ batchId: lastId, index: 0, path: "/out/still.jpg", thumb: "" }));
  expect(screen.getByText(LABEL)).toBeDefined();
  expect(screen.getByText(/4\/10/)).toBeDefined();
});

test("the inter-copy check leaves with the batch", async () => {
  render(<App />);
  await startBatch();
  act(() => bridge.copyDone?.({ batchId: lastId, index: 0, path: "/out/still.jpg", thumb: "" }));
  act(() => bridge.postPass?.({ batchId: lastId, done: 4, total: 10 }));
  expect(screen.getByText(LABEL)).toBeDefined();

  act(() => bridge.batchDone?.({ batchId: lastId, passed: 10, total: 10 }));

  expect(screen.queryByText(LABEL)).toBeNull();
});

test("a card takes its new file's name with the first progress, and a failure takes it back: there is no such file", async () => {
  render(<App />);
  await startBatch();
  act(() => bridge.progress?.({ batchId: lastId, index: 0, count: 10, fraction: 0.1, path: "/out/qWeRtYuIoPaSdFgH.jpg" }));
  expect(screen.getByText("qWeRtYuIoPaSdFgH.jpg")).toBeDefined();
  act(() => bridge.copyError?.({ batchId: lastId, index: 0, message: "ffmpeg exited 1" }));
  expect(screen.queryByText("qWeRtYuIoPaSdFgH.jpg")).toBeNull();
});

test("a copy being regenerated keeps its file name on the card", async () => {
  // The regeneration's progress ticks put the card back into "rendering";
  // they must not rename a card that already knows its file.
  render(<App />);
  await startBatch();
  act(() => bridge.copyDone?.({ batchId: lastId, index: 0, path: "/out/fskjweoVCSDOhfwe.jpg", thumb: "", verify: { minDistance: 50, passed: true } }));
  expect(screen.getByText("fskjweoVCSDOhfwe.jpg")).toBeDefined();

  act(() => bridge.progress?.({ batchId: lastId, index: 0, count: 10, fraction: 0.3 }));

  expect(screen.getByText("fskjweoVCSDOhfwe.jpg")).toBeDefined();
  expect(screen.queryByText("Copy 1")).toBeNull();
});
