import { test, expect, beforeAll, beforeEach, afterEach } from "bun:test";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { Api, MetaStartRequest } from "../../electron/ipc";
import { installApi, makeFakeApi } from "./testApi";

/**
 * Whose events are whose. A stopped batch's last events arrive while the next
 * batch runs; the screen tells them apart by the batch id it sent with the
 * start request. Driven through the real `App` in the metadata mode, which is
 * the smallest way to start a batch.
 */

type Cb<K extends keyof Api> = Parameters<Api[K]>[0];
const bridge: {
  done?: Cb<"onBatchDone">;
  copyDone?: Cb<"onCopyDone">;
  error?: Cb<"onError">;
} = {};
const started: MetaStartRequest[] = [];
const alerts: string[] = [];

const fakeApi: Api = makeFakeApi({
  pickFiles: async () => ["/in/a.mp4"],
  startMeta: async (req) => { started.push(req); },
  onBatchDone: (cb) => { bridge.done = cb; },
  onCopyDone: (cb) => { bridge.copyDone = cb; },
  onError: (cb) => { bridge.error = cb; },
});

let App: () => React.JSX.Element;
const realAlert = globalThis.alert;

beforeAll(async () => {
  installApi(fakeApi);
  ({ App } = await import("./App"));
});
beforeEach(() => {
  started.length = 0;
  alerts.length = 0;
  globalThis.alert = (m?: unknown) => { alerts.push(String(m)); };
});
afterEach(() => {
  cleanup();
  globalThis.alert = realAlert;
});

const stopButton = () => screen.queryByRole("button", { name: /Стоп/ });
const runButton = () => screen.getByRole("button", { name: "Сменить метаданные" });

async function openMeta(): Promise<void> {
  render(<App />);
  fireEvent.click(within(screen.getByRole("radiogroup", { name: "Режим" })).getByRole("radio", { name: "Метаданные" }));
  fireEvent.click(screen.getByRole("button", { name: /Перетащите/ }));
  await waitFor(() => expect(screen.getByTitle("/in/a.mp4")).toBeDefined());
}

async function run(): Promise<string> {
  const before = started.length;
  fireEvent.click(runButton());
  await waitFor(() => expect(started.length).toBe(before + 1));
  const id = started[before].batchId;
  expect(typeof id).toBe("string");
  return id;
}

test("each batch is started under an id of its own", async () => {
  await openMeta();
  const first = await run();
  fireEvent.click(screen.getByRole("button", { name: /Стоп/ }));
  const second = await run();
  expect(second).not.toBe(first);
});

test("the batch-done of a stopped batch does not end the next batch", async () => {
  await openMeta();
  const first = await run();
  fireEvent.click(screen.getByRole("button", { name: /Стоп/ }));
  const second = await run();

  act(() => bridge.done?.({ batchId: first, passed: 0, total: 1 }));
  expect(stopButton()).not.toBeNull();

  act(() => bridge.done?.({ batchId: second, passed: 1, total: 1 }));
  expect(stopButton()).toBeNull();
});

test("a late copy-done of the batch that was stopped still shows its card", async () => {
  await openMeta();
  const id = await run();
  fireEvent.click(screen.getByRole("button", { name: /Стоп/ }));
  act(() => bridge.copyDone?.({ batchId: id, index: 0, path: "/out/fskjweoVCSDOhfwe.mp4", thumb: "" }));
  expect(within(screen.getByRole("main")).getByText("из a.mp4")).toBeDefined();
});

test("a copy-done of an older batch does not land on the next batch's cards", async () => {
  await openMeta();
  const first = await run();
  fireEvent.click(screen.getByRole("button", { name: /Стоп/ }));
  await run();
  act(() => bridge.copyDone?.({ batchId: first, index: 0, path: "/out/old.mp4", thumb: "" }));
  expect(within(screen.getByRole("main")).queryByText("old.mp4")).toBeNull();
});

test("an error without a batch id is shown and does not end a running batch", async () => {
  await openMeta();
  await run();
  act(() => bridge.error?.({ message: "cover refused" }));
  expect(alerts).toEqual(["cover refused"]);
  expect(stopButton()).not.toBeNull();
});

test("the failure of the running batch is shown and ends it, and one of an older batch is ignored", async () => {
  await openMeta();
  const first = await run();
  fireEvent.click(screen.getByRole("button", { name: /Стоп/ }));
  const second = await run();

  act(() => bridge.error?.({ batchId: first, message: "old failure" }));
  expect(alerts).toEqual([]);
  expect(stopButton()).not.toBeNull();

  act(() => bridge.error?.({ batchId: second, message: "new failure" }));
  expect(alerts).toEqual(["new failure"]);
  expect(stopButton()).toBeNull();
});

test("a warning that comes with batch-done is told in one sentence", async () => {
  await openMeta();
  const id = await run();
  act(() => bridge.done?.({ batchId: id, passed: 1, total: 1, warning: "Копии не удалось сравнить между собой." }));
  expect(screen.getByRole("status").textContent).toContain("Копии не удалось сравнить между собой.");
});
