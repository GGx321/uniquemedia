// CI only (it installs and opens the app): bun scripts/checkUpdateInstall.ts <packaged app dir> <folder with the installers>
// Installs an update for real, from the installer just built, with the code the app uses (src/node/update).
//
// The updater inside the running app is not what does it: the store's address and the key are constants, so it cannot be
// sent to another file. This script plays its part, from the checked file to the quit. The app itself shows the rest:
//
// mac      in /Applications, as at the user's: an older version runs with its window open and turns a second start away;
//          the new one is swapped in under it; the old one still quits; the new one opens by itself, is not turned away
//          by the lock of the old one, and removes what the update has left.
// windows  an installed version runs; the installer, silent and with the update's arguments, closes it, replaces it and
//          starts the new one; the user's data stays, and the new version removes the installer.
//
// Not shown here: the download (unit tests), and the app being allowed by macOS to change itself (App Management).
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, statSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { sha512OfFile } from "../src/node/update/download";
import { macInstaller, winInstaller } from "../src/node/update/installer";
import type { UpdateAsset } from "../src/node/update/manifest";
import { canInstallSilently } from "../src/node/update/winInstall";
import {
  OPEN_MS, QUIT_MS, endsAsSecond, isMinimized, killMacApp, macPages, macPid, macWindows, minimizeWindow, must, openMacApp, pressRedButton,
  run, until, winPid, winRuns,
} from "./appChecks";

const [appArg, installersArg] = process.argv.slice(2);
if (!appArg || !installersArg) throw new Error("usage: checkUpdateInstall.ts <packaged app dir> <folder with the installers>");
if (!process.env.CI) throw new Error("this installs the app on the machine it runs on: CI only");
const builtApp = resolve(appArg);
const installersDir = resolve(installersArg);
const INSTALL_MS = 10 * 60_000;

const manifest: unknown = JSON.parse(readFileSync(join(import.meta.dir, "..", "package.json"), "utf8"));
const version = typeof manifest === "object" && manifest !== null && "version" in manifest ? String(manifest.version) : "";
const signal = new AbortController().signal;

function check(what: string, ok: boolean): void {
  if (!ok) throw new Error(`failed: ${what}`);
  console.log(`ok: ${what}`);
}

function installerFile(ending: string): string {
  const found = readdirSync(installersDir).filter((name) => name.endsWith(ending));
  if (found.length !== 1) throw new Error(`${found.length} ${ending} files in ${installersDir}`);
  return join(installersDir, found[0] ?? "");
}

const assetOf = async (file: string): Promise<UpdateAsset> => ({ url: "", size: statSync(file).size, sha512: await sha512OfFile(file) });

/** ffmpeg, ffprobe and exiftool from inside the installed app, with no window. */
function smoke(executable: string, asar: string): void {
  must([executable, join(import.meta.dir, "packagedSmoke.cjs"), asar], { env: { ELECTRON_RUN_AS_NODE: "1" }, ms: 180_000 });
  console.log("ok: the updated app runs its tools");
}

/** What a failure leaves behind, for the log of the job. */
function report(leftovers: string[], userData: string): void {
  for (const path of leftovers) {
    const files = readdirSync(path, { recursive: true }).map(String);
    console.log(`left: ${path}, ${files.length} entries\n  ${files.slice(0, 40).join("\n  ")}`);
  }
  const log = join(userData, "update.log");
  console.log(existsSync(log) ? `update.log of the app:\n${readFileSync(log, "utf8")}` : `the app has written no ${log}`);
}

async function checkMac(): Promise<void> {
  const apps = "/Applications";
  const installed = join(apps, "uniquemedia.app");
  if (existsSync(installed)) throw new Error(`${installed} is there already`);
  const updates = realpathSync(mkdtempSync(join(tmpdir(), "uniquemedia-update-")));
  const executable = join(installed, "Contents", "MacOS", "uniquemedia");
  const plist = join(installed, "Contents", "Info.plist");
  const oldMark = join(installed, "Contents", "Resources", "old-version.txt");
  const versionOf = (): string => must(["plutil", "-extract", "CFBundleShortVersionString", "raw", "-o", "-", plist]);
  const beside = (): string[] => readdirSync(apps).filter((name) => name.startsWith(".uniquemedia.app.")).map((name) => join(apps, name));
  try {
    must(["ditto", builtApp, installed], { ms: INSTALL_MS });
    writeFileSync(oldMark, "old");
    must(["plutil", "-replace", "CFBundleShortVersionString", "-string", "0.0.1", plist]);
    must(["codesign", "--force", "--deep", "--sign", "-", installed], { ms: INSTALL_MS });
    check("the installed copy has the old version number", versionOf() === "0.0.1");

    openMacApp(installed);
    await until("the old version shows its window", OPEN_MS, async () => (await macPages()) === 1);
    await sleep(2000); // the warm-up's own processes are running by now
    const oldPid = macPid(installed);
    if (oldPid === null) throw new Error("the old version's process was not found");
    minimizeWindow();
    await until("its window is in the Dock", QUIT_MS, isMinimized);
    await endsAsSecond(executable);
    await until("the second start has brought the window back", QUIT_MS, () => !isMinimized());
    check("the first one still runs", macPid(installed) === oldPid && (await macPages()) === 1);

    const dmg = join(updates, "uniquemedia.dmg");
    cpSync(installerFile(".dmg"), dmg);
    const installer = macInstaller({ exePath: executable, pid: oldPid, beforeSwap: async () => {} });
    (await installer.prepare(dmg, version, signal, await assetOf(dmg))).commit();
    check(`version ${version} is in place`, versionOf() === version && !existsSync(oldMark));
    check("its signature is good", run(["codesign", "--verify", "--deep", "--strict", installed], { ms: INSTALL_MS }).ok);
    check("no image stays mounted", !must(["mount"]).includes(updates));
    check("the old version still runs, with its window", macPid(installed) === oldPid && (await macPages()) === 1);

    pressRedButton();
    await until("the old version quits although its files were replaced", QUIT_MS, () => run(["kill", "-0", String(oldPid)]).ok === false);
    await until("the new version opens by itself", OPEN_MS, () => macPid(installed) !== null && macWindows() === 1);
    await until("it removes the old version", OPEN_MS, () => beside().length === 0);
    await sleep(2000);
    pressRedButton();
    await until("the new version quits", QUIT_MS, () => macPid(installed) === null);
    smoke(executable, join(installed, "Contents", "Resources", "app.asar"));
  } catch (err) {
    report(beside(), join(homedir(), "Library", "Application Support", "uniquemedia"));
    throw err;
  } finally {
    killMacApp(installed);
    rmSync(updates, { recursive: true, force: true });
    run(["rm", "-rf", installed, ...beside()], { ms: INSTALL_MS });
  }
}

async function checkWindows(): Promise<void> {
  const { LOCALAPPDATA, APPDATA } = process.env;
  if (!LOCALAPPDATA || !APPDATA) throw new Error("no LOCALAPPDATA or APPDATA");
  const installed = join(LOCALAPPDATA, "Programs", "uniquemedia");
  const executable = join(installed, "uniquemedia.exe");
  const asar = join(installed, "resources", "app.asar");
  const userData = join(APPDATA, "uniquemedia");
  const oldMark = join(installed, "resources", "old-version.txt");
  const userMark = join(userData, "kept.txt");
  // Named as the app names its downloads, or it would not clean it.
  const updateDir = join(userData, "updates", `${version}-ci0000`);
  try {
    must([installerFile(".exe"), "/S"], { ms: INSTALL_MS });
    check("the installer has put the app in place", existsSync(executable));
    check("the registry says an update can be silent", await canInstallSilently(executable));
    writeFileSync(oldMark, "old");

    Bun.spawn([executable], { stdout: "ignore", stderr: "ignore" }).unref();
    await until("the old version runs", OPEN_MS, () => winPid() !== null);
    await sleep(5000); // the window and the warm-up's own processes
    const oldPid = winPid();
    await endsAsSecond(executable);
    check("the first one still runs after a second start", oldPid !== null && winPid() === oldPid);

    const image = `uniquemedia-${version}.exe`;
    const file = join(updateDir, image);
    mkdirSync(updateDir, { recursive: true });
    writeFileSync(userMark, "the user's");
    cpSync(installerFile(".exe"), file);
    (await winInstaller({ exePath: executable }).prepare(file, version, signal, await assetOf(file))).commit();
    // Nobody quits it here, as the app's updater would: the installer has to see that it runs and end it.
    await until("the installer closes the old version", 180_000, () => winPid() !== oldPid);
    await until("it replaces the app", 180_000, () => !existsSync(oldMark) && existsSync(executable));
    await until("it starts the new version", OPEN_MS, () => winPid() !== null && winPid() !== oldPid);
    await until("the installer ends", OPEN_MS, () => !winRuns(image));
    await until("the new version removes the installer", OPEN_MS, () => !existsSync(updateDir));
    check("the new version goes on running", winPid() !== null);
  } catch (err) {
    report(existsSync(updateDir) ? [updateDir] : [], userData);
    throw err;
  } finally {
    run(["taskkill", "/F", "/T", "/IM", "uniquemedia.exe"]);
  }
  await until("the app is closed again", QUIT_MS, () => !winRuns("uniquemedia.exe"));
  const found = must([executable, "-p", "require(process.argv[1]).version", join(asar, "package.json")], { env: { ELECTRON_RUN_AS_NODE: "1" } });
  check(`its version is ${version}`, found === version);
  check("the user's data is kept", readFileSync(userMark, "utf8") === "the user's");
  smoke(executable, asar);
}

if (process.platform === "darwin") await checkMac();
else if (process.platform === "win32") await checkWindows();
else throw new Error(`no update on ${process.platform}`);
console.log("update install check passed");
