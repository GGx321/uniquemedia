import { afterAll, beforeAll, expect, test } from "bun:test";
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { UUID } from "builder-util-runtime";
import { winInstaller } from "./installer";
import { UpdateError } from "./problem";
import { assetOf } from "./testUpdate";
import { WIN_APP_GUID, canInstallSilently, startWinInstaller, winInstallerArgs, type RegistryHas } from "./winInstall";

let dir = "";
let exe = "";
beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), "unique-win-"));
  exe = join(dir, "uniquemedia.exe");
  writeFileSync(join(dir, "Uninstall uniquemedia.exe"), "");
});
afterAll(() => rmSync(dir, { recursive: true, force: true }));

const installs = (...hives: string[]): RegistryHas => async (hive) => hives.includes(hive);

test("an update of a per-user install is silent and starts the app again", async () => {
  expect(await canInstallSilently(exe, installs("HKCU"))).toBe(true);
  expect(winInstallerArgs(true)).toEqual(["--updated", "/S", "--force-run"]);
});

test("with a per-machine install the installer is shown: silent, it would ask for rights out of nowhere and vanish when refused", async () => {
  expect(await canInstallSilently(exe, installs("HKLM"))).toBe(false);
  expect(await canInstallSilently(exe, installs("HKCU", "HKLM"))).toBe(false);
  expect(winInstallerArgs(false)).toEqual(["--updated"]);
});

test("a copy that was never installed gets the visible installer", async () => {
  expect(await canInstallSilently(exe, installs())).toBe(false);
  expect(await canInstallSilently(join(dir, "elsewhere", "uniquemedia.exe"), installs("HKCU"))).toBe(false);
});

test("the registry key is the one electron-builder derives from the app id", () => {
  const yml = readFileSync(join(import.meta.dir, "..", "..", "..", "electron-builder.yml"), "utf8");
  const appId = /^appId: (\S+)$/m.exec(yml)?.[1] ?? "";
  expect(yml).not.toMatch(/^\s+guid:/m); // it would replace the derived one
  // The namespace is electron-builder's own (NsisTarget.js).
  expect(WIN_APP_GUID).toBe(UUID.v5(appId, UUID.parse("50e065bc-3134-11e6-9bab-38c9862bdaf3")));
});

test("an installer that cannot be started is a failure the app can show", () => {
  expect(() => startWinInstaller(join(dir, "missing.exe"), [])).toThrow(UpdateError);
});

test("an installer that changed since it was downloaded is refused right before it would start", async () => {
  const bytes = new TextEncoder().encode("the signed installer");
  const file = join(dir, "update.exe");
  const prepare = () => winInstaller({ exePath: exe }).prepare(file, "0.11.1", new AbortController().signal, assetOf("0.11.1/a.exe", bytes));
  writeFileSync(file, bytes);
  expect(typeof (await prepare()).commit).toBe("function");
  writeFileSync(file, "another installer  !");
  await expect(prepare()).rejects.toThrow(UpdateError);
  expect(existsSync(file)).toBe(false);
});

test.skipIf(process.platform === "win32")("the installer is started with its arguments", async () => {
  const told = join(dir, "told");
  const script = join(dir, "installer.sh");
  writeFileSync(script, `#!/bin/sh\necho "$@" > "${told}"\n`);
  chmodSync(script, 0o755);
  startWinInstaller(script, winInstallerArgs(true));
  for (let i = 0; i < 50 && !existsSync(told); i++) await Bun.sleep(50);
  expect(readFileSync(told, "utf8").trim()).toBe("--updated /S --force-run");
});
