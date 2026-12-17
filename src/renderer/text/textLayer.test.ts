import { expect, test } from "bun:test";
import { newText, timedStretch, usableTexts, withFrom, withTo, type TextValue } from "./textLayer";
import { textRequests } from "./textRequests";

const make = (patch: Partial<TextValue>): TextValue => ({ ...newText(0), id: "a", text: "Hi", ...patch });

test("a new caption starts at 20% and each next one sits 12% lower, wrapping before the edge", () => {
  expect(newText(0).at).toEqual({ x: 0.5, y: 0.2 });
  expect(newText(1).at.y).toBeCloseTo(0.32, 9);
  expect(newText(5).at.y).toBeCloseTo(0.8, 9);
  expect(newText(6).at.y).toBeCloseTo(0.2, 9);
  const first = newText(0);
  expect(first).toMatchObject({ text: "", font: "montserrat", color: "#ffffff", backing: "outline", size: 1, fromSec: 0, toSec: null });
  expect(newText(0).id).not.toBe(newText(0).id);
});

test("«To» stays at least half a second after «From», whichever of the two is moved", () => {
  const t = make({ fromSec: 1, toSec: 3 });
  expect(withFrom(t, 2.8)).toMatchObject({ fromSec: 2.8, toSec: 3.3 });
  expect(withFrom(t, 0.5)).toMatchObject({ fromSec: 0.5, toSec: 3 });
  expect(withTo(t, 1.2)).toMatchObject({ fromSec: 1, toSec: 1.5 });
  expect(withTo(t, 9)).toMatchObject({ fromSec: 1, toSec: 9 });
});

test("switching the whole-video switch off gives three seconds, not past the end of a short video", () => {
  expect(timedStretch(40)).toEqual({ fromSec: 0, toSec: 3 });
  expect(timedStretch(2)).toEqual({ fromSec: 0, toSec: 2 });
  expect(timedStretch(0.2)).toEqual({ fromSec: 0, toSec: 0.5 });
  expect(timedStretch(null)).toEqual({ fromSec: 0, toSec: 3 });
});

test("a blank caption is not used", () => {
  const list = [make({ id: "1", text: "  \n " }), make({ id: "2", text: "x" }), make({ id: "3", text: "" })];
  expect(usableTexts(list).map((t) => t.id)).toEqual(["2"]);
});

const render = async (t: TextValue): Promise<Uint8Array> => new TextEncoder().encode(t.text);

test("what Run sends: blank captions left out, the whole-video form and the timed form, in order", async () => {
  const list = [
    make({ id: "1", text: "one", at: { x: 0.5, y: 0.2 } }),
    make({ id: "2", text: " " }),
    make({ id: "3", text: "three", fromSec: 1, toSec: 4, at: { x: 0.3, y: 0.6 } }),
  ];
  const sent = await textRequests(list, true, render);
  expect(sent.map((s) => new TextDecoder().decode(s.png))).toEqual(["one", "three"]);
  expect(sent[0]).toMatchObject({ at: { x: 0.5, y: 0.2 }, fromSec: 0, toSec: null });
  expect(sent[1]).toMatchObject({ at: { x: 0.3, y: 0.6 }, fromSec: 1, toSec: 4 });
});

test("nothing is drawn or sent for a batch with no video", async () => {
  let drawn = 0;
  const sent = await textRequests([make({ text: "x" })], false, async () => {
    drawn++;
    return new Uint8Array();
  });
  expect(sent).toEqual([]);
  expect(drawn).toBe(0);
});

test("a caption that cannot be drawn stops the whole request", async () => {
  const list = [make({ id: "1", text: "ok" }), make({ id: "2", text: "bad" })];
  const promise = textRequests(list, true, async (t) => {
    if (t.text === "bad") throw new Error("too big");
    return new Uint8Array([1]);
  });
  await expect(promise).rejects.toThrow("too big");
});
