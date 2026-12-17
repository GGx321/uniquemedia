import { test, expect } from "bun:test";
import { render, screen, fireEvent } from "@testing-library/react";
import { SecondsField } from "./SecondsField";

test("typing more than the field's maximum reports the maximum", () => {
  let sec = 0;
  render(<SecondsField label="Delay" value={0} max={60} onChange={(x) => (sec = x)} />);
  fireEvent.change(screen.getByLabelText("Delay"), { target: { value: "3000" } });
  expect(sec).toBe(60);
});

test("the plus button stops at the maximum", () => {
  render(<SecondsField label="Delay" value={60} max={60} onChange={() => {}} />);
  expect((screen.getByLabelText("Delay: increase") as HTMLButtonElement).disabled).toBe(true);
});

test("typing past a lower limit is not rewritten half-way, and leaving the field below it gives the limit", () => {
  const seen: number[] = [];
  const at = (value: number) => <SecondsField label="To" value={value} min={5.5} max={600} onChange={(n) => seen.push(n)} />;
  const r = render(at(8));
  const field = r.getByRole("textbox", { name: "To" }) as HTMLInputElement;
  fireEvent.change(field, { target: { value: "1" } });
  expect(seen).toEqual([]);
  expect(field.value).toBe("1");
  fireEvent.change(field, { target: { value: "12" } });
  expect(seen).toEqual([12]);
  fireEvent.change(field, { target: { value: "3" } });
  fireEvent.blur(field);
  expect(seen.at(-1)).toBe(5.5);
});

test("leaving the field with nothing changed reports nothing", () => {
  const seen: number[] = [];
  render(<SecondsField label="Delay" value={3} max={60} onChange={(n) => seen.push(n)} />);
  fireEvent.blur(screen.getByLabelText("Delay"));
  expect(seen).toEqual([]);
});
