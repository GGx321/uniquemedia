import { expect, test } from "bun:test";
import { fireEvent, render, screen } from "@testing-library/react";
import type { UpdateState } from "../../../electron/ipc";
import { UpdateStrip } from "./UpdateStrip";

const version = "0.11.1";
function show(state: UpdateState) {
  const pressed: string[] = [];
  const view = render(
    <UpdateStrip state={state} onInstall={() => pressed.push("install")} onLater={() => pressed.push("later")} onSite={() => pressed.push("site")} />
  );
  return { pressed, text: () => view.container.textContent ?? "", buttons: () => screen.queryAllByRole("button").map((b) => b.textContent) };
}
const press = (name: string) => fireEvent.click(screen.getByRole("button", { name }));

test("there is no strip when there is nothing to say", () => {
  expect(show({ kind: "none" }).text()).toBe("");
  expect(screen.queryByRole("region")).toBeNull();
});

test("a newer version is offered with Update and Later", () => {
  const { pressed, text, buttons } = show({ kind: "available", version });
  expect(text()).toContain("Version 0.11.1 is available");
  expect(buttons()).toEqual(["Update", "Later"]);
  press("Update");
  press("Later");
  expect(pressed).toEqual(["install", "later"]);
});

test("while it waits or downloads it says so and can only be put off; while it installs it cannot be stopped", () => {
  const waiting = show({ kind: "waiting", version });
  expect(waiting.text()).toContain("Waits for the queue to finish");
  expect(waiting.buttons()).toEqual(["Later"]);
  document.body.innerHTML = "";
  const downloading = show({ kind: "downloading", version, percent: 42 });
  expect(downloading.text()).toContain("Downloading… 42%");
  expect(downloading.buttons()).toEqual(["Later"]);
  document.body.innerHTML = "";
  const installing = show({ kind: "installing", version });
  expect(installing.text()).toContain("Installing…");
  expect(installing.buttons()).toEqual([]);
});

test("a failure says what to do next, offers again and leads to the site", () => {
  const { pressed, text } = show({ kind: "failed", version, problem: "network" });
  expect(text()).toContain("Check the connection and try again");
  press("Try again");
  press("Open the site");
  press("Later");
  expect(pressed).toEqual(["install", "site", "later"]);
});

test("the restart is announced while it waits and downloads", () => {
  for (const state of [{ kind: "waiting", version }, { kind: "downloading", version, percent: 1 }] as const) {
    expect(show(state).text()).toContain("have to restart");
    document.body.innerHTML = "";
  }
});

test("when all is ready it says what the restart costs and asks for it", () => {
  const { pressed, text, buttons } = show({ kind: "ready", version });
  expect(text()).toContain("Version 0.11.1 is ready. The restart clears the file list and the settings.");
  expect(buttons()).toEqual(["Restart now", "Later"]);
  press("Restart now");
  press("Later");
  expect(pressed).toEqual(["install", "later"]);
});

test("a version this one cannot install by itself is offered through the site", () => {
  const { pressed, text, buttons } = show({ kind: "onSite", version });
  expect(text()).toContain("Version 0.11.1 is available");
  expect(buttons()).toEqual(["Open the site", "Later"]);
  press("Open the site");
  expect(pressed).toEqual(["site"]);
});

test("a macOS that is too old is not asked to try again", () => {
  expect(show({ kind: "failed", version, problem: "system" }).buttons()).toEqual(["Later"]);
});

test("an update by hand says what to drag where, and the image can be opened again", () => {
  const { pressed, text } = show({ kind: "manual", version });
  expect(text()).toContain("into Applications");
  press("Open again");
  expect(pressed).toEqual(["install"]);
});
