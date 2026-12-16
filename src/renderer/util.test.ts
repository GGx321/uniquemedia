import { test, expect } from "bun:test";
import { basename, shortName } from "./util";

test("basename strips directory on both separators", () => {
  expect(basename("/a/b/copy_1.mp4")).toBe("copy_1.mp4");
  expect(basename("C:\\x\\copy_2.mp4")).toBe("copy_2.mp4");
});

test("a long name loses its middle and keeps what tells it apart: the end, the kind, the copy's number", () => {
  const short = shortName("SaveClip.App_AQOVAjbFRisC4q9oIwAw9qnZ6H6fzKs4RBSbTLQ9G2G3nKois3BXLF7YBSwYJe3-s.mp4 · 2");
  expect(short).toMatch(/^SaveClip\.App_.*….*-s\.mp4 · 2$/);
  expect(short.length).toBe(32);
  const fits = "a".repeat(28) + ".mp4";
  expect(shortName(fits)).toBe(fits);
});

test("a long name is never cut through an emoji", () => {
  const short = shortName("summer vibes 202🍓🍓🍓 best moments compilation.mp4");
  expect(short.isWellFormed()).toBe(true);
});
