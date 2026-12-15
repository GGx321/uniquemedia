import { test, expect, beforeAll, beforeEach } from "bun:test";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { Api, FileInfo, UniqueStartRequest } from "../../electron/ipc";
import { installApi, makeFakeApi } from "./testApi";

/**
 * The main mode's list, banner and batch, driven through the real `App`:
 * what the user adds and chooses has to meet in the `start` payload, and the
 * queue has to show one card per copy of every file sent.
 */

type CopyErrorCb = Parameters<Api["onCopyError"]>[0];
let lastId = "";
const bridge: { copyError?: CopyErrorCb } = {};
const started: UniqueStartRequest[] = [];

const video = (durationSec: number) => ({ kind: "video" as const, durationSec, width: 1080, height: 1920, hasAudio: true });
const files: Record<string, FileInfo> = {
  "/in/long.mp4": { path: "/in/long.mp4", info: video(12), error: null },
  "/in/short.mp4": { path: "/in/short.mp4", info: video(4), error: null },
  "/in/broken.mov": { path: "/in/broken.mov", info: null, error: "В файле нет видео." },
};

const fakeApi: Api = makeFakeApi({
  pickFiles: async () => Object.keys(files),
  inspectFiles: async (paths) => paths.map((p) => files[p]),
  pickBanner: async () => ({ path: "/b/promo.webm", durationSec: 5, width: 1080, height: 1920, hasAudio: false }),
  start: async (req) => { started.push(req); lastId = req.batchId; },
  onCopyError: (cb) => { bridge.copyError = cb; },
});

let App: () => React.JSX.Element;
beforeAll(async () => {
  installApi(fakeApi);
  ({ App } = await import("./App"));
});
beforeEach(() => { started.length = 0; });

const runButton = (): HTMLButtonElement => {
  const b = screen.getByRole("button", { name: "Уникализировать" });
  if (!(b instanceof HTMLButtonElement)) throw new Error("run is not a button");
  return b;
};

async function addFiles(): Promise<void> {
  fireEvent.click(screen.getByRole("button", { name: /Перетащите/ }));
  await waitFor(() => expect(screen.getByText("В файле нет видео.")).toBeDefined());
}

test("an unreadable file stays in the list with its reason and is left out of the run", async () => {
  render(<App />);
  await addFiles();
  expect(screen.getByText("broken")).toBeDefined();

  fireEvent.click(runButton());
  await waitFor(() => expect(started.length).toBe(1));
  expect(started[0].inputs).toEqual(["/in/long.mp4", "/in/short.mp4"]);
  expect(started[0].copies).toBe(1);
  expect(started[0].outDir).toBe("/out");
});

test("a video the banner does not fit is flagged live and still sent, so the host reports it", async () => {
  render(<App />);
  await addFiles();
  fireEvent.click(screen.getByRole("button", { name: "Выбрать баннер" }));
  await waitFor(() => expect(screen.getByText("promo")).toBeDefined());

  // At 8 s a 5 s banner fits neither clip.
  fireEvent.change(screen.getByLabelText("Появится через"), { target: { value: "8,5" } });
  // In the file list: the player says the same about the video it shows.
  const flagged = () => within(screen.getByRole("region", { name: "Файлы" })).queryAllByText(/Баннер не помещается/).length;
  await waitFor(() => expect(flagged()).toBe(2));
  expect(screen.getByText(/не поместится в 2 файла/)).toBeDefined();

  // At 3 s it fits the long one only.
  fireEvent.change(screen.getByLabelText("Появится через"), { target: { value: "3" } });
  await waitFor(() => expect(flagged()).toBe(1));

  fireEvent.click(runButton());
  await waitFor(() => expect(started.length).toBe(1));
  expect(started[0].inputs).toEqual(["/in/long.mp4", "/in/short.mp4"]);
  expect(started[0].opts.banner).toEqual({ path: "/b/promo.webm", atSec: 3, volume: 1, pauseVideo: false });
});

test("every copy of every file is queued at once under its file's name, and a failure lands on its own card", async () => {
  render(<App />);
  await addFiles();
  fireEvent.change(screen.getByLabelText("копий с каждого"), { target: { value: "2" } });
  fireEvent.click(runButton());
  await waitFor(() => expect(screen.getByRole("button", { name: /Стоп/ })).toBeDefined());

  const queue = screen.getByRole("main");
  expect(queue.querySelectorAll(".copy-card").length).toBe(4);
  for (const name of ["long.mp4 · 1", "long.mp4 · 2", "short.mp4 · 1", "short.mp4 · 2"]) {
    expect(within(queue).getByText(name)).toBeDefined();
  }
  expect(started[0].copies).toBe(2);

  // File 1, copy 2 is flat index 3.
  act(() => bridge.copyError?.({ batchId: lastId, index: 3, message: "Баннер не помещается: нужно 8,5 с, а ролик длится 4,0 с." }));
  const failed = within(queue).getByText("short.mp4 · 2").closest(".copy-card");
  if (!(failed instanceof HTMLElement)) throw new Error("no card");
  expect(within(failed).getByText("Ошибка")).toBeDefined();
});

test("while a batch runs the settings are locked and the list is read-only", async () => {
  render(<App />);
  await addFiles();
  fireEvent.click(runButton());
  await waitFor(() => expect(screen.getByRole("button", { name: /Стоп/ })).toBeDefined());

  expect(document.querySelector("fieldset.lock")?.hasAttribute("disabled")).toBe(true);
  expect(screen.queryByRole("button", { name: /Убрать long.mp4/ })).toBeNull();
  expect(screen.queryByRole("button", { name: /Добавить/ })).toBeNull();
});

test("the first video carries the preview mark", async () => {
  render(<App />);
  await addFiles();
  expect(screen.getAllByText("превью").length).toBe(1);
  const row = screen.getByText("превью").closest(".file-row");
  expect(row?.textContent).toContain("long");
});
