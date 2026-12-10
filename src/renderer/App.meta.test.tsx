import { test, expect, beforeAll } from "bun:test";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { Api, MetaStartRequest } from "../../electron/ipc";

/**
 * The renderer's side of the metadata batch: the files gathered in the
 * panel and the identity chosen beside them have to meet in the `startMeta`
 * payload, and a file the batch reports as failed has to say so on its own
 * card. Driven through the real `App` with the IPC bridge replaced, because
 * the wiring — mode → files → Run → payload, event → card — is what no
 * component test can see.
 */

type CopyErrorCb = Parameters<Api["onCopyError"]>[0];
type CopyDoneCb = Parameters<Api["onCopyDone"]>[0];
type ProgressCb = Parameters<Api["onBatchProgress"]>[0];
const bridge: { copyError?: CopyErrorCb; copyDone?: CopyDoneCb; progress?: ProgressCb } = {};
const startedMeta: MetaStartRequest[] = [];
/** Each open of the host's multi-select dialog answers with the next list. */
const picks: string[][] = [];

const fakeApi: Api = {
  pickFile: async () => null,
  pickFiles: async () => picks.shift() ?? [],
  pickCover: async () => null,
  getDroppedPath: () => "",
  posterFrame: async () => null,
  probe: async () => null,
  chooseOutDir: async () => "/out",
  start: async () => {},
  startMeta: async (req) => { startedMeta.push(req); },
  cancel: async () => {},
  openFile: async () => {},
  revealInFolder: async () => {},
  onBatchProgress: (cb) => { bridge.progress = cb; },
  onCopyDone: (cb) => { bridge.copyDone = cb; },
  onCopyError: (cb) => { bridge.copyError = cb; },
  onPostPass: () => {},
  onBatchDone: () => {},
  onError: () => {},
};

let App: () => React.JSX.Element;

beforeAll(async () => {
  // `api.ts` reads `window.api` at import time, so the bridge has to be in
  // place before App is loaded — and, since test files share one module
  // cache, another file may have loaded it already with a bridge of its own.
  // Installing into whatever object it captured serves both orders.
  Object.assign(globalThis, { __APP_VERSION__: "test" });
  const captured: Api | undefined = window.api;
  if (captured) Object.assign(captured, fakeApi);
  else window.api = fakeApi;
  ({ App } = await import("./App"));
});

const runButton = (): HTMLButtonElement => {
  const b = screen.getByRole("button", { name: "Сменить метаданные" });
  if (!(b instanceof HTMLButtonElement)) throw new Error("run is not a button");
  return b;
};

test("a metadata batch sends each picked file once with the identity, and marks the file that failed", async () => {
  // The second pick overlaps the first: it appends, and b.jpg is not added twice.
  picks.push(["/in/a.mp4", "/in/b.jpg"], ["/in/b.jpg", "/in/c.mov"]);
  render(<App />);
  fireEvent.click(within(screen.getByRole("radiogroup", { name: "Режим" })).getByRole("radio", { name: "Метаданные" }));
  expect(runButton().disabled).toBe(true);

  fireEvent.click(screen.getByRole("button", { name: /Перетащите/ }));
  await waitFor(() => expect(screen.getByTitle("/in/b.jpg")).toBeDefined());
  fireEvent.click(screen.getByRole("button", { name: /Добавить/ }));
  await waitFor(() => expect(screen.getByTitle("/in/c.mov")).toBeDefined());

  fireEvent.click(screen.getByLabelText("Метка CapCut"));
  fireEvent.click(runButton());

  await waitFor(() => expect(startedMeta.length).toBe(1));
  expect(startedMeta[0].inputs).toEqual(["/in/a.mp4", "/in/b.jpg", "/in/c.mov"]);
  expect(startedMeta[0].opts).toEqual({ identity: "iphone", capcutMark: true });

  const message = "ffmpeg exited with code 1";
  act(() => bridge.copyError?.({ index: 1, message }));

  const queue = screen.getByRole("main");
  expect(within(queue).getAllByText("Ошибка").length).toBe(1);
  const failed = within(queue).getByTitle(message).closest(".copy-card");
  if (!(failed instanceof HTMLElement)) throw new Error("the reason is not on a card");
  expect(within(failed).getByText("b.jpg")).toBeDefined();
});

test("after Stop only the written and the failed file stay, and a late progress tick brings nothing back", async () => {
  picks.push(["/in/a.mp4", "/in/b.jpg", "/in/c.mov"]);
  render(<App />);
  fireEvent.click(within(screen.getByRole("radiogroup", { name: "Режим" })).getByRole("radio", { name: "Метаданные" }));
  fireEvent.click(screen.getByRole("button", { name: /Перетащите/ }));
  await waitFor(() => expect(screen.getByTitle("/in/c.mov")).toBeDefined());
  fireEvent.click(runButton());
  await waitFor(() => expect(screen.getByRole("button", { name: /Стоп/ })).toBeDefined());

  act(() => bridge.copyDone?.({ index: 0, path: "/out/a.mp4", thumb: "" }));
  act(() => bridge.copyError?.({ index: 1, message: "ffmpeg exited with code 1" }));
  fireEvent.click(screen.getByRole("button", { name: /Стоп/ }));
  // c.mov was already in ffmpeg when Stop came; its render still reports.
  act(() => bridge.progress?.({ index: 2, count: 3, fraction: 0.4 }));

  const queue = screen.getByRole("main");
  expect(queue.querySelectorAll(".copy-card").length).toBe(2);
  expect(within(queue).getByText("a.mp4")).toBeDefined();
  expect(within(queue).getByText("b.jpg")).toBeDefined();
  expect(within(queue).queryByText("c.mov")).toBeNull();
});
