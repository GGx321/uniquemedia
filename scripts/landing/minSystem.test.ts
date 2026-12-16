import { expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { MIN_SYSTEM, minSystem } from "./minSystem";

const root = join(import.meta.dir, "..", "..");
const pkg: { devDependencies: Record<string, string> } = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
const plist = join(root, "node_modules", "electron", "dist", "Electron.app", "Contents", "Info.plist");

test("the minimum systems are those of the Electron the app is built with", () => {
  expect(minSystem(pkg.devDependencies.electron)).toEqual({ mac: MIN_SYSTEM.mac, win: MIN_SYSTEM.win });
});

test("another major of Electron stops the publishing until somebody has looked the systems up", () => {
  for (const range of [`^${MIN_SYSTEM.electronMajor + 1}.0.0`, `${MIN_SYSTEM.electronMajor - 1}.9.9`, "latest", undefined]) {
    expect(() => minSystem(range)).toThrow(/minSystem\.ts/);
  }
});

test.skipIf(process.platform !== "darwin" || !existsSync(plist))("the minimum macOS is what Electron's own bundle says", () => {
  const said = spawnSync("/usr/bin/plutil", ["-extract", "LSMinimumSystemVersion", "raw", "-o", "-", plist], { encoding: "utf8" }).stdout.trim();
  expect(MIN_SYSTEM.mac).toBe(said);
});
