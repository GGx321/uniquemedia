import { test, expect } from "bun:test";
import { rulerLabels } from "./formatTime";

test("a ruler under four seconds shows tenths, so no label repeats", () => {
  const labels = rulerLabels(3);
  expect(new Set(labels.map((l) => l.text)).size).toBe(labels.length);
  expect(labels.map((l) => l.text)).toContain("0:00,5");
});

test("a ruler with whole-second steps shows whole seconds", () => {
  expect(rulerLabels(20).map((l) => l.text).slice(0, 3)).toEqual(["0:00", "0:05", "0:10"]);
});
