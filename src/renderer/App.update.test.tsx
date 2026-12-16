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
  setListOpen: async (open) => { asked.push(open ? "list" : "no list"); },
  pickFiles: async () => ["/in/photo.jpg"],
  inspectFiles: async (paths) => paths.map((path) => ({ path, info: null, error: "unreadable" })),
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
  expect(asked.filter((a) => !a.endsWith("list"))).toEqual(["install", "later"]);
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

test("the host is told when a list gets its first file and when the last one goes, in either mode", async () => {
  render(<App />);
  await waitFor(() => expect(asked).toEqual(["no list"]));
  const drop = () => screen.getByRole("button", { name: /Drop videos/ });
  fireEvent.click(drop());
  await waitFor(() => expect(asked).toEqual(["no list", "list"]));
  fireEvent.click(screen.getByRole("radio", { name: "Metadata" })); // the other mode keeps its own list
  expect(asked).toEqual(["no list", "list"]);
  fireEvent.click(drop());
  await waitFor(() => expect(screen.getByRole("button", { name: "Clear" })).toBeDefined());
  fireEvent.click(screen.getByRole("button", { name: "Clear" }));
  fireEvent.click(screen.getByRole("radio", { name: "Uniquify" }));
  expect(asked).toEqual(["no list", "list"]);
  fireEvent.click(screen.getByRole("button", { name: "Clear" }));
  await waitFor(() => expect(asked).toEqual(["no list", "list", "no list"]));
});
