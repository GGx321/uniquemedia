import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { devServerUrl, keepFirstInstance, type AppLike, type WindowLike } from "./startup";
import { createUpdateLog } from "./updateLog";

function fakeApp(over: Partial<AppLike>) {
  const log: string[] = [];
  let second = () => {};
  const app: AppLike = {
    isPackaged: true,
    requestSingleInstanceLock: () => { log.push("asked"); return true; },
    on: (_event, listener) => { second = listener; },
    exit: (code) => { log.push(`exit ${code}`); },
    ...over,
  };
  return { app, log, startAgain: () => second() };
}
function fakeWindow(state: { minimized: boolean; destroyed: boolean }, log: string[]): WindowLike {
  return {
    isDestroyed: () => state.destroyed,
    isMinimized: () => state.minimized,
    restore: () => log.push("restore"),
    show: () => log.push("show"),
    focus: () => log.push("focus"),
  };
}

test("a second start shows the window that is open, also from the Dock or the taskbar", () => {
  const { app, log, startAgain } = fakeApp({});
  const state = { minimized: true, destroyed: false };
  let win: WindowLike | null = null;
  expect(keepFirstInstance(app, () => win)).toBe(true);
  startAgain(); // before there is a window
  win = fakeWindow(state, log);
  startAgain();
  expect(log).toEqual(["asked", "restore", "show", "focus"]);
  state.destroyed = true; // the app is going
  startAgain();
  expect(log).toHaveLength(4);
});

test("the second one ends without starting anything", () => {
  const log: string[] = [];
  const { app } = fakeApp({ requestSingleInstanceLock: () => false, exit: (code) => { log.push(`exit ${code}`); } });
  expect(keepFirstInstance(app, () => null)).toBe(false);
  expect(log).toEqual(["exit 0"]);
});

test("the app in development runs beside the installed one, with its dev server; a packaged app reads no address", () => {
  const { app, log } = fakeApp({ isPackaged: false, requestSingleInstanceLock: () => false });
  expect(keepFirstInstance(app, () => null)).toBe(true);
  expect(log).toEqual([]);
  const env = { ELECTRON_RENDERER_URL: "http://evil.example" };
  expect(devServerUrl({ isPackaged: false }, env)).toBe("http://evil.example");
  expect(devServerUrl({ isPackaged: true }, env)).toBeUndefined();
});

let dir = "";
beforeAll(() => { dir = mkdtempSync(join(tmpdir(), "unique-log-")); });
afterAll(() => rmSync(dir, { recursive: true, force: true }));

test("the update log keeps the latest lines and never grows large; a folder that is gone is no error", () => {
  const path = join(dir, "update.log");
  const log = createUpdateLog(path);
  log("first");
  expect(readFileSync(path, "utf8")).toMatch(/^\d{4}-\d\d-\d\dT\S+ first\n$/);
  for (let i = 0; i < 300; i++) log("x".repeat(1000));
  log("last");
  expect(statSync(path).size).toBeLessThan(70_000);
  expect(readFileSync(path, "utf8")).toContain(" last\n");
  expect(() => createUpdateLog(join(dir, "gone", "update.log"))("x")).not.toThrow();
});
