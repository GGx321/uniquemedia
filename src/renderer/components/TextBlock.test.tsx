import { afterEach, expect, mock, test } from "bun:test";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { newText, type TextValue } from "../text/textLayer";
import { TextBlock } from "./TextBlock";

afterEach(cleanup);

const caption = (patch: Partial<TextValue>): TextValue => ({ ...newText(0), text: "Hello", ...patch });

function mount(texts: TextValue[], selectedId: string | null, videoSec: number | null = 10) {
  const onChange = mock((_t: TextValue[]) => {});
  const onSelect = mock((_id: string | null) => {});
  render(<TextBlock texts={texts} selectedId={selectedId} maxSize={3} videoSec={videoSec} misfits={0} onChange={onChange} onSelect={onSelect} />);
  return { onChange, onSelect };
}

test("with no captions there is one button, and it adds an empty caption and opens it", () => {
  const { onChange, onSelect } = mount([], null);
  fireEvent.click(screen.getByRole("button", { name: "Add text" }));
  const added = onChange.mock.calls[0]?.[0][0];
  expect(added).toMatchObject({ text: "", font: "montserrat", color: "#ffffff", backing: "outline", fromSec: 0, toSec: null });
  expect(onSelect).toHaveBeenCalledWith(added?.id);
});

test("a caption that is not open is one line; a press opens it, and a blank one says so", () => {
  const a = caption({ id: "a", text: "First\nline" });
  const b = caption({ id: "b", text: "  ", fromSec: 1, toSec: 4 });
  const { onSelect } = mount([a, b], null);
  expect(screen.getByText("First line")).toBeDefined();
  expect(screen.getByText("Empty text")).toBeDefined();
  expect(screen.getByText("1 s – 4 s")).toBeDefined();
  fireEvent.click(screen.getByText("First line"));
  expect(onSelect).toHaveBeenCalledWith("a");
  expect(screen.getByRole("button", { name: "Add another text" })).toBeDefined();
});

test("the open caption: the font and the backing change at once, and the time switch gives a stretch", () => {
  const a = caption({ id: "a" });
  const { onChange } = mount([a], "a", 2);
  const fonts = screen.getByRole("radiogroup", { name: "Font" });
  expect(within(fonts).getAllByRole("radio").length).toBe(10);
  fireEvent.click(within(fonts).getByRole("radio", { name: "Lobster" }));
  expect(onChange.mock.calls.at(-1)?.[0][0]).toMatchObject({ font: "lobster" });
  fireEvent.click(screen.getByRole("radio", { name: "Plate" }));
  expect(onChange.mock.calls.at(-1)?.[0][0]).toMatchObject({ backing: "plate" });
  fireEvent.click(screen.getByRole("checkbox", { name: "Whole video" }));
  expect(onChange.mock.calls.at(-1)?.[0][0]).toMatchObject({ fromSec: 0, toSec: 2 });
});

test("the arrow keys move through the colours and pick as they go", () => {
  const a = caption({ id: "a" });
  const { onChange } = mount([a], "a");
  const white = screen.getByRole("radio", { name: "White" });
  white.focus();
  fireEvent.keyDown(white.parentElement as HTMLElement, { key: "ArrowRight" });
  expect(onChange.mock.calls.at(-1)?.[0][0]).toMatchObject({ color: "#000000" });
});

test("the chosen colour is marked by a tick as well as a ring, and the add button is gone at the limit", () => {
  const view = render(<TextBlock texts={[caption({ id: "a", color: "#ff3b30" })]} selectedId="a" maxSize={3} videoSec={null} misfits={0} onChange={() => {}} onSelect={() => {}} />);
  const red = view.getByRole("radio", { name: "Red" });
  expect(red.querySelector("svg")).not.toBeNull();
  expect(view.getByRole("radio", { name: "White" }).querySelector("svg")).toBeNull();
  cleanup();
  const ten = Array.from({ length: 10 }, (_, i) => caption({ id: `t${i}` }));
  mount(ten, null);
  expect(screen.queryByRole("button", { name: "Add another text" })).toBeNull();
});
