import { afterEach, beforeAll, beforeEach, expect, test } from "bun:test";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { Api, UpdateState } from "../../electron/ipc";
import { DEFAULT_LANG, setLang } from "../i18n";
import { installApi, makeFakeApi } from "./testApi";

/** The strip in the whole window: what it starts with, what it hears, what it asks for. */
let known: UpdateState = { kind: "none" };
let tell: (state: UpdateState) => void = () => {};
const asked: string[] = [];
const fakeApi: Api = makeFakeApi({
  updateState: async () => known,
  onUpdateState: (cb) => { tell = cb; },
  updateInstall: async () => { asked.push("install"); },
  updateLater: async () => { asked.push("later"); },
});

let App: () => React.JSX.Element;
beforeAll(async () => {
  installApi(fakeApi);
  ({ App } = await import("./App"));
});
beforeEach(() => {
  installApi(fakeApi); // test files share one bridge
  known = { kind: "none" };
  asked.length = 0;
});
afterEach(() => {
  window.localStorage.clear();
  setLang(DEFAULT_LANG);
});

const strip = () => screen.queryByRole("region", { name: /App update|Обновление программы/ });

test("a version found before the window opened is offered, and the press reaches the host", async () => {
  known = { kind: "available", version: "0.11.1" };
  render(<App />);
  await waitFor(() => expect(strip()?.textContent).toContain("Version 0.11.1 is available"));
  fireEvent.click(screen.getByRole("button", { name: "Update" }));
  fireEvent.click(screen.getByRole("button", { name: "Later" }));
  expect(asked).toEqual(["install", "later"]);
});

test("the strip follows the host and the language of the moment", async () => {
  render(<App />);
  await act(async () => {});
  expect(strip()).toBeNull();
  act(() => tell({ kind: "downloading", version: "0.11.1", percent: 7 }));
  expect(strip()?.textContent).toContain("Downloading… 7%");
  fireEvent.click(within(screen.getByRole("radiogroup", { name: "Interface language" })).getByRole("radio", { name: "RU" }));
  expect(strip()?.textContent).toContain("Скачиваем… 7%");
  act(() => tell({ kind: "failed", version: "0.11.1", problem: "space" }));
  expect(strip()?.textContent).toContain("Освободите около 1 ГБ");
  act(() => tell({ kind: "none" }));
  expect(strip()).toBeNull();
});
