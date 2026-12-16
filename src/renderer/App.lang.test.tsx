import { afterEach, beforeAll, beforeEach, expect, test } from "bun:test";
import { act, fireEvent, render, renderHook, screen, waitFor, within } from "@testing-library/react";
import type { Api, FileInfo } from "../../electron/ipc";
import { DEFAULT_LANG, getLang, setLang, type Lang } from "../i18n";
import { LANG_STORAGE_KEY, readStoredLang, restoreLang } from "./lang";
import { installApi, makeFakeApi } from "./testApi";
import { useFileList } from "./useFileList";

/** The language of the window: where it starts, how it switches, who is told. */

const told: Lang[] = [];
const video = (durationSec: number) => ({ kind: "video" as const, durationSec, width: 1080, height: 1920, hasAudio: true });
// The host words a refusal in the language it was last told about.
const reason = (): string => (told[told.length - 1] === "ru" ? "В файле нет видео." : "The file has no video.");
const fakeApi: Api = makeFakeApi({
  setLang: async (lang) => { told.push(lang); },
  pickFiles: async () => ["/in/clip.mp4", "/in/broken.mov"],
  inspectFiles: async (paths): Promise<FileInfo[]> =>
    paths.map((p) => (p.endsWith("broken.mov") ? { path: p, info: null, error: reason() } : { path: p, info: video(4), error: null })),
  pickBanner: async () => ({ path: "/b/promo.webm", durationSec: 5, width: 1080, height: 1920, hasAudio: false, box: { x: 0, y: 0, w: 1, h: 1 } }),
});

let App: () => React.JSX.Element;
beforeAll(async () => {
  installApi(fakeApi);
  ({ App } = await import("./App"));
});
beforeEach(() => {
  told.length = 0;
  window.localStorage.clear();
  setLang(DEFAULT_LANG);
});
afterEach(() => {
  window.localStorage.clear();
  setLang(DEFAULT_LANG);
});

const langRadio = (name: string) => within(screen.getByRole("radiogroup", { name: /language|Язык/i })).getByRole("radio", { name });

test("a first launch speaks English, with an empty storage and with a broken one", () => {
  expect(readStoredLang()).toBe("en");
  window.localStorage.setItem(LANG_STORAGE_KEY, "klingon");
  expect(readStoredLang()).toBe("en");

  const real = Object.getOwnPropertyDescriptor(window, "localStorage");
  Object.defineProperty(window, "localStorage", { configurable: true, get: () => { throw new Error("denied"); } });
  try {
    expect(readStoredLang()).toBe("en");
    restoreLang();
    expect(getLang()).toBe("en");
  } finally {
    if (real) Object.defineProperty(window, "localStorage", real);
  }
});

test("a saved language is the one the window starts in", () => {
  window.localStorage.setItem(LANG_STORAGE_KEY, "ru");
  restoreLang();
  render(<App />);
  expect(screen.getByRole("radio", { name: "Уникализация" })).toBeDefined();
});

test("the window starts in English and tells the host", async () => {
  render(<App />);
  expect(screen.getByRole("radio", { name: "Uniquify" })).toBeDefined();
  expect(document.documentElement.lang).toBe("en");
  await waitFor(() => expect(told).toEqual(["en"]));
});

test("switching changes the window at once, tells the host and is remembered", async () => {
  render(<App />);
  fireEvent.click(langRadio("RU"));
  expect(screen.getByRole("radio", { name: "Уникализация" })).toBeDefined();
  expect(screen.queryByRole("radio", { name: "Uniquify" })).toBeNull();
  expect(document.documentElement.lang).toBe("ru");
  expect(window.localStorage.getItem(LANG_STORAGE_KEY)).toBe("ru");
  await waitFor(() => expect(told).toEqual(["en", "ru"]));

  fireEvent.click(screen.getByRole("radio", { name: "EN" }));
  expect(screen.getByRole("radio", { name: "Uniquify" })).toBeDefined();
});

test("a refused file is asked about again, so its reason follows the language", async () => {
  render(<App />);
  fireEvent.click(screen.getByRole("button", { name: /Drop videos/ }));
  await waitFor(() => expect(screen.getByText("The file has no video.")).toBeDefined());
  fireEvent.click(langRadio("RU"));
  await waitFor(() => expect(screen.getByText("В файле нет видео.")).toBeDefined());
});

test("a reason that was asked for before the switch and answered after it is asked for again", async () => {
  const asked: { lang: Lang; answer: () => void }[] = [];
  const inspect = (paths: string[]) =>
    new Promise<FileInfo[]>((resolve) => {
      const lang = getLang();
      asked.push({ lang, answer: () => resolve(paths.map((path) => ({ path, info: null, error: `refused in ${lang}` }))) });
    });
  const { result, rerender } = renderHook(({ lang }: { lang: Lang }) => useFileList(inspect, lang), { initialProps: { lang: "en" } });
  act(() => result.current.add(["/in/broken.mov"]));
  setLang("ru");
  rerender({ lang: "ru" });
  await act(async () => asked[0].answer());
  expect(asked.map((x) => x.lang)).toEqual(["en", "ru"]);
  await act(async () => asked[1].answer());
  expect(result.current.entries.get("/in/broken.mov")).toMatchObject({ state: "unusable", reason: "refused in ru" });
  expect(asked).toHaveLength(2);
});

test("a banner that does not fit is told in the chosen language, with its separator", async () => {
  render(<App />);
  fireEvent.click(screen.getByRole("button", { name: /Drop videos/ }));
  await waitFor(() => expect(screen.getByText("The file has no video.")).toBeDefined());
  fireEvent.click(screen.getByRole("button", { name: "Choose banner" }));
  await waitFor(() => expect(screen.getByText("promo")).toBeDefined());
  fireEvent.change(screen.getByLabelText("Appears after"), { target: { value: "2,5" } });
  const files = () => within(screen.getByRole("region", { name: "Files" }));
  await waitFor(() => expect(files().getByText("The banner does not fit: it needs 7.5 s, but the video is only 4 s long.")).toBeDefined());

  fireEvent.click(langRadio("RU"));
  await waitFor(() =>
    expect(within(screen.getByRole("region", { name: "Файлы" })).getByText("Баннер не помещается: нужно 7,5 с, а ролик длится 4 с.")).toBeDefined()
  );
  // The typed time follows the separator too.
  expect((screen.getByLabelText("Появится через") as HTMLInputElement).value).toBe("2,5");
});
