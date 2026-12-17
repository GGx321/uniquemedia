import { afterEach, expect, mock, test } from "bun:test";
import { cleanup, fireEvent, render } from "@testing-library/react";
import { CardHandles, type CardEdit } from "./CardHandles";

afterEach(cleanup);

const out = { w: 1080, h: 1920 };
// The card's middle is (540, 900) in the frame: at half scale (270, 450) on screen.
const card = { x: 300, y: 800, w: 480, h: 200 };

function mount(selected = true) {
  const onChange = mock((_p: unknown) => {});
  const onToggle = mock(() => {});
  const onSelect = mock(() => {});
  const onDelete = mock(() => {});
  const begin = mock(() => {});
  const end = mock(() => {});
  const edit: CardEdit = { size: 1, minSize: 0.2, maxSize: 2, onChange, scrub: { begin, end }, playing: false };
  const view = render(
    <CardHandles edit={edit} out={out} k={0.5} card={card} label="Card" selected={selected} onSelect={onSelect} onToggle={onToggle} onDelete={onDelete} />
  );
  const cardEl = view.getByRole("group");
  return { view, cardEl, onChange, onToggle, onSelect, onDelete, begin, end };
}
const at = (clientX: number, clientY: number) => ({ clientX, clientY, pointerId: 1, button: 0 });

test("a drag reports the new middle as fractions of the frame at a stage scale below 1", () => {
  const { cardEl, onChange, onToggle, begin, end } = mount();
  fireEvent.pointerDown(cardEl, at(100, 100));
  fireEvent.pointerMove(cardEl, at(150, 100));
  fireEvent.pointerUp(cardEl, at(150, 100));
  // 50 screen pixels at half scale are 100 of the frame's.
  expect(onChange).toHaveBeenLastCalledWith({ at: { x: 640 / 1080, y: 900 / 1920 } });
  expect(begin).toHaveBeenCalledTimes(1);
  expect(end).toHaveBeenCalledTimes(1);
  expect(onToggle).not.toHaveBeenCalled();
});

test("a press that does not move plays or pauses, and reports nothing", () => {
  const { cardEl, onChange, onToggle, begin, end } = mount();
  fireEvent.pointerDown(cardEl, at(100, 100));
  fireEvent.pointerMove(cardEl, at(101, 101));
  fireEvent.pointerUp(cardEl, at(101, 101));
  expect(onToggle).toHaveBeenCalledTimes(1);
  expect(onChange).not.toHaveBeenCalled();
  expect(begin).not.toHaveBeenCalled();
  expect(end).not.toHaveBeenCalled();
});

test("a corner changes the size about the middle and leaves the place alone", () => {
  const { view, onChange } = mount();
  const corner = view.container.querySelector("[data-corner='br']");
  if (!corner) throw new Error("no corner handle");
  // The corner is 130 screen pixels from the middle; the pointer goes to 195.
  fireEvent.pointerDown(corner, at(390, 500));
  fireEvent.pointerMove(corner, at(270 + 180, 450 + 75));
  fireEvent.pointerUp(corner, at(450, 525));
  expect(onChange).toHaveBeenCalledTimes(1);
  const patch = onChange.mock.calls[0]?.[0] as Record<string, unknown>;
  expect(Object.keys(patch)).toEqual(["size"]);
  expect(patch.size as number).toBeCloseTo(1.5, 9);
});

test("a cancelled drag ends the scrub and does not play or pause", () => {
  const { cardEl, onToggle, begin, end } = mount();
  fireEvent.pointerDown(cardEl, at(100, 100));
  fireEvent.pointerMove(cardEl, at(160, 100));
  fireEvent.pointerCancel(cardEl, at(160, 100));
  expect(begin).toHaveBeenCalledTimes(1);
  expect(end).toHaveBeenCalledTimes(1);
  expect(onToggle).not.toHaveBeenCalled();
});

test("arrows nudge by 1% of the frame, Shift by 5%, and plus enlarges", () => {
  const { cardEl, onChange } = mount();
  fireEvent.keyDown(cardEl, { key: "ArrowRight" });
  expect(onChange).toHaveBeenLastCalledWith({ at: { x: (540 + 10.8) / 1080, y: 900 / 1920 } });
  fireEvent.keyDown(cardEl, { key: "ArrowUp", shiftKey: true });
  expect(onChange).toHaveBeenLastCalledWith({ at: { x: 0.5, y: (900 - 96) / 1920 } });
  fireEvent.keyDown(cardEl, { key: "+" });
  expect(onChange).toHaveBeenLastCalledWith({ size: 1.05 });
});

test("the keyboard stays with the player when the card it was on goes away", () => {
  const edit: CardEdit = { size: 1, minSize: 0.2, maxSize: 2, onChange: () => {}, scrub: { begin: () => {}, end: () => {} }, playing: false };
  const view = (shown: boolean) => (
    <section className="pv" tabIndex={-1}>
      {shown && <CardHandles edit={edit} out={out} k={0.5} card={card} label="Card" selected onSelect={() => {}} onToggle={() => {}} />}
    </section>
  );
  const r = render(view(true));
  r.getByRole("group").focus();
  r.rerender(view(false));
  expect(document.activeElement?.className).toBe("pv");
});

test("a second finger does not take over a drag that is under way", () => {
  const { cardEl, onChange, end } = mount();
  fireEvent.pointerDown(cardEl, at(100, 100));
  fireEvent.pointerMove(cardEl, at(150, 100));
  fireEvent.pointerDown(cardEl, { ...at(300, 300), pointerId: 2 });
  fireEvent.pointerMove(cardEl, at(160, 100));
  expect(onChange).toHaveBeenLastCalledWith({ at: { x: 660 / 1080, y: 900 / 1920 } });
  fireEvent.pointerUp(cardEl, at(160, 100));
  expect(end).toHaveBeenCalledTimes(1);
});

test("a press on a card that is not selected selects it and does not play or pause", () => {
  const { cardEl, onSelect, onToggle, onChange } = mount(false);
  fireEvent.pointerDown(cardEl, at(100, 100));
  fireEvent.pointerUp(cardEl, at(100, 100));
  expect(onSelect).toHaveBeenCalledTimes(1);
  expect(onToggle).not.toHaveBeenCalled();
  expect(onChange).not.toHaveBeenCalled();
});

test("a drag that starts on a card that is not selected selects it at once and moves it", () => {
  const { cardEl, onSelect, onChange, onToggle } = mount(false);
  fireEvent.pointerDown(cardEl, at(100, 100));
  expect(onSelect).toHaveBeenCalledTimes(1);
  fireEvent.pointerMove(cardEl, at(150, 100));
  fireEvent.pointerUp(cardEl, at(150, 100));
  expect(onChange).toHaveBeenLastCalledWith({ at: { x: 640 / 1080, y: 900 / 1920 } });
  expect(onToggle).not.toHaveBeenCalled();
});

test("only the selected card has corners, and a press on the selected one does not select again", () => {
  const idle = mount(false);
  expect(idle.view.container.querySelector("[data-corner]")).toBeNull();
  cleanup();
  const { view, cardEl, onSelect } = mount(true);
  expect(view.container.querySelectorAll("[data-corner]").length).toBe(4);
  fireEvent.pointerDown(cardEl, at(100, 100));
  fireEvent.pointerUp(cardEl, at(100, 100));
  expect(onSelect).not.toHaveBeenCalled();
});

test("Delete and Backspace remove the card", () => {
  const { cardEl, onDelete } = mount();
  fireEvent.keyDown(cardEl, { key: "Delete" });
  fireEvent.keyDown(cardEl, { key: "Backspace" });
  expect(onDelete).toHaveBeenCalledTimes(2);
});
