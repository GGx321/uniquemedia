import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createOutputNamer } from "./outputNames";

let dir = "";
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), "names-")); });
afterEach(() => { rmSync(dir, { recursive: true, force: true }); });

test("a single copy takes the plain stem and the next claim of the same stem gets _2", () => {
  const claim = createOutputNamer(dir, ["/in/a.mp4"]);
  expect(claim("/in/a.mp4", ".mp4")).toBe(join(dir, "a.mp4"));
  expect(claim("/in/a.mp4", ".mp4")).toBe(join(dir, "a_2.mp4"));
});

test("copies of one file are numbered from _1", () => {
  const claim = createOutputNamer(dir, ["/in/a.mp4"]);
  expect([1, 2, 3].map((n) => claim("/in/a.mp4", ".mp4", n))).toEqual([
    join(dir, "a_1.mp4"), join(dir, "a_2.mp4"), join(dir, "a_3.mp4"),
  ]);
});

test("a name already on disk is skipped, so a rerun never replaces the old output", () => {
  writeFileSync(join(dir, "a_1.mp4"), "old");
  const claim = createOutputNamer(dir, ["/in/a.mp4"]);
  expect(claim("/in/a.mp4", ".mp4", 1)).toBe(join(dir, "a_2.mp4"));
  // the skipped number is not handed out twice
  expect(claim("/in/a.mp4", ".mp4", 2)).toBe(join(dir, "a_3.mp4"));
});

test("a dangling symlink counts as taken", () => {
  symlinkSync(join(dir, "nowhere"), join(dir, "a.mp4"));
  const claim = createOutputNamer(dir, ["/in/a.mp4"]);
  expect(claim("/in/a.mp4", ".mp4")).toBe(join(dir, "a_2.mp4"));
});

test("the path of a source of the batch is reserved, whatever its case", () => {
  const claim = createOutputNamer(dir, [join(dir, "B.mp4"), "/in/b.mp4"]);
  expect(claim("/in/b.mp4", ".mp4")).toBe(join(dir, "b_2.mp4"));
});

test("two files with the same stem never get the same name", () => {
  const claim = createOutputNamer(dir, ["/x/a.mov", "/y/a.mp4"]);
  const names = [claim("/x/a.mov", ".mp4", 1), claim("/y/a.mp4", ".mp4", 1)];
  expect(new Set(names).size).toBe(2);
});
