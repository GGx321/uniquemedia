import { afterEach, expect, test } from "bun:test";
import { DEFAULT_LANG, formatSec, getLang, m, pluralEn, pluralRu, secondsText, setLang, subscribe } from "./index";

afterEach(() => setLang(DEFAULT_LANG));

test("English is the default", () => {
  expect(DEFAULT_LANG).toBe("en");
  expect(getLang()).toBe("en");
});

test("seconds follow the language's decimal separator and unit", () => {
  expect(secondsText(1.5)).toBe("1.5 s");
  setLang("ru");
  expect(secondsText(1.5)).toBe("1,5 с");
  expect(formatSec(4)).toBe("4");
});

test("Russian plurals: 1, 2, 5, and the teens", () => {
  expect([1, 2, 5, 11, 21, 22].map((n) => pluralRu(n, "файл", "файла", "файлов"))).toEqual([
    "файл", "файла", "файлов", "файлов", "файл", "файла",
  ]);
});

test("English plurals: one for 1, other for the rest", () => {
  expect([1, 2, 0].map((n) => pluralEn(n, "file", "files"))).toEqual(["file", "files", "files"]);
});

test("a switch tells its subscribers once, and setting the same language tells nobody", () => {
  let told = 0;
  const stop = subscribe(() => { told++; });
  setLang("ru");
  setLang("ru");
  expect(told).toBe(1);
  expect(m().mode.uniq).toBe("Уникализация");
  stop();
  setLang("en");
  expect(told).toBe(1);
});
