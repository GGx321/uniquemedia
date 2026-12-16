import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { createOutputNamer } from "./outputNames";

let dir = "";
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), "names-")); });
afterEach(() => { rmSync(dir, { recursive: true, force: true }); });

/** Keys handed out in this order. */
const keys = (...list: string[]) => () => list.shift() ?? "spent";

test("a name is a random key of letters with the extension, new every time", () => {
  const claim = createOutputNamer(dir);
  const names = Array.from({ length: 50 }, () => claim(".mp4"));
  for (const name of names) {
    expect(dirname(name)).toBe(dir);
    expect(basename(name)).toMatch(/^[A-Za-z]{16}\.mp4$/);
  }
  expect(new Set(names).size).toBe(50);
});

test("a name already on disk is never handed out, a dangling symlink included", () => {
  writeFileSync(join(dir, "old.mp4"), "old");
  symlinkSync(join(dir, "nowhere"), join(dir, "link.mp4"));
  const claim = createOutputNamer(dir, keys("old", "link", "free"));
  expect(claim(".mp4")).toBe(join(dir, "free.mp4"));
});

test("a key drawn twice in a batch is handed out once, whatever its case", () => {
  const claim = createOutputNamer(dir, keys("abc", "ABC", "def"));
  expect([claim(".mp4"), claim(".mp4")]).toEqual([join(dir, "abc.mp4"), join(dir, "def.mp4")]);
});
