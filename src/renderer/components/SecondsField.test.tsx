import { test, expect } from "bun:test";
import { render, screen, fireEvent } from "@testing-library/react";
import { SecondsField } from "./SecondsField";

test("typing more than the field's maximum reports the maximum", () => {
  let sec = 0;
  render(<SecondsField label="Задержка" value={0} max={60} onChange={(x) => (sec = x)} />);
  fireEvent.change(screen.getByLabelText("Задержка"), { target: { value: "3000" } });
  expect(sec).toBe(60);
});

test("the plus button stops at the maximum", () => {
  render(<SecondsField label="Задержка" value={60} max={60} onChange={() => {}} />);
  expect((screen.getByLabelText("Задержка: больше") as HTMLButtonElement).disabled).toBe(true);
});
