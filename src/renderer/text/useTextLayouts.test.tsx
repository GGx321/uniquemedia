import { expect, test } from "bun:test";
import { act, renderHook } from "@testing-library/react";
import type { Measure } from "./drawText";
import { newText, type TextValue } from "./textLayer";
import { useTextLayouts, type LayoutEnv } from "./useTextLayouts";

const measure: Measure = (line, px) => ({ width: line.length * 0.5 * px, left: 0, right: line.length * 0.5 * px, ascent: 0.7 * px, descent: 0.2 * px });
const caption = (patch: Partial<TextValue>): TextValue => ({ ...newText(0), id: "a", text: "x", ...patch });

/** A font that answers when the test says so, per text. */
function slowEnv() {
  const waiting = new Map<string, () => void>();
  const env: LayoutEnv = {
    load: (_key, text) => new Promise<void>((done) => waiting.set(text, done)),
    measureFor: () => measure,
  };
  return { env, answer: (text: string) => waiting.get(text)?.() };
}

test("a late answer for an older text does not replace the layout of the newer one", async () => {
  const { env, answer } = slowEnv();
  const r = renderHook((p: { t: TextValue }) => useTextLayouts([p.t], 9 / 16, env), { initialProps: { t: caption({ text: "old" }) } });
  r.rerender({ t: caption({ text: "new" }) });
  await act(async () => answer("new"));
  expect(r.result.current.get("a")?.layout.lines[0]?.text).toBe("new");
  await act(async () => answer("old"));
  expect(r.result.current.get("a")?.layout.lines[0]?.text).toBe("new");
});

test("moving or colouring a caption hands back the same layout, so nothing is drawn again", async () => {
  const { env, answer } = slowEnv();
  const r = renderHook((p: { t: TextValue }) => useTextLayouts([p.t], 9 / 16, env), { initialProps: { t: caption({ text: "hi" }) } });
  await act(async () => answer("hi"));
  const first = r.result.current.get("a");
  expect(first).toBeDefined();
  r.rerender({ t: caption({ text: "hi", at: { x: 0.1, y: 0.9 }, color: "#ff0000" }) });
  // Were a layout wanted again, its face would be asked for and answered here.
  await act(async () => answer("hi"));
  expect(r.result.current.get("a")).toBe(first);
  // A change of size is a new layout.
  r.rerender({ t: caption({ text: "hi", size: 2 }) });
  await act(async () => answer("hi"));
  expect(r.result.current.get("a")).not.toBe(first);
});
