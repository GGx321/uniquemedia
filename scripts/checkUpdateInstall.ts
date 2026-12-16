// CI only (it installs and opens the app): bun scripts/checkUpdateInstall.ts <packaged app dir> <folder with the installers>
// Installs an update for real, with the code the app itself uses (src/node/update), from the installer just built:
//
// mac      a copy of the app with an older version number runs with its window open; the new version is taken from the
//          dmg and swapped in under it; the old one must still quit, and the new one must then open by itself and
//          remove what the update has left.
// windows  the installer runs silently, then once more with the update's own arguments; the app must be replaced, come
//          back by itself, and keep the user's data.
//
// The download before it is covered by the unit tests: the store's address and the key cannot be changed in a packaged app.
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { macInstaller, winInstaller } from "../src/node/update/installer";
import { canInstallSilently } from "../src/node/update/winInstall";
import { OPEN_MS, QUIT_MS, killMacApp, macPages, macPid, macWindows, must, openMacApp, pressRedButton, run, until } from "./appChecks";

const [appArg, installersArg] = process.argv.slice(2);
if (!appArg || !installersArg) throw new Error("usage: checkUpdateInstall.ts <packaged app dir> <folder with the installers>");
const builtApp = resolve(appArg);
const installersDir = resolve(installersArg);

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

/** ffmpeg, ffprobe and exiftool from inside the installed app, with no window. */
function smoke(executable: string, asar: string): void {
  must([executable, join(import.meta.dir, "packagedSmoke.cjs"), asar], { ELECTRON_RUN_AS_NODE: "1" });
  console.log("ok: the updated app runs its tools");
}

async function checkMac(): Promise<void> {
  // The real path: `open` starts the app by it, and the process is looked for by it.
  const root = realpathSync(mkdtempSync(join(tmpdir(), "uniquemedia-update-")));
  const apps = join(root, "Applications");
  const updates = join(root, "updates");
  mkdirSync(apps);
  mkdirSync(updates);
  const installed = join(apps, "uniquemedia.app");
  const plist = join(installed, "Contents", "Info.plist");
  const oldMark = join(installed, "Contents", "Resources", "old-version.txt");
  const versionOf = (): string => must(["plutil", "-extract", "CFBundleShortVersionString", "raw", "-o", "-", plist]);
  try {
    must(["ditto", builtApp, installed]);
    writeFileSync(oldMark, "old");
    must(["plutil", "-replace", "CFBundleShortVersionString", "-string", "0.0.1", plist]);
    must(["codesign", "--force", "--deep", "--sign", "-", installed]);
    check("the installed copy has the old version number", versionOf() === "0.0.1");

    openMacApp(installed);
    await until("the old version shows its window", OPEN_MS, async () => (await macPages()) === 1);
    await sleep(2000); // the warm-up's own processes are running by now
    const oldPid = macPid(installed);
    if (oldPid === null) throw new Error("the old version's process was not found");

    const dmg = join(updates, "uniquemedia.dmg");
    cpSync(installerFile(".dmg"), dmg);
    const installer = macInstaller({ exePath: join(installed, "Contents", "MacOS", "uniquemedia"), pid: oldPid, beforeSwap: async () => {} });
    (await installer.prepare(dmg, version, signal)).commit();
    check(`version ${version} is in place`, versionOf() === version && !existsSync(oldMark));
    check("its signature is good", run(["codesign", "--verify", "--deep", "--strict", installed]).ok);
    check("no image stays mounted", !must(["mount"]).includes(root));
    check("the old version still runs, with its window", macPid(installed) === oldPid && (await macPages()) === 1);

    pressRedButton();
    await until("the old version quits although its files were replaced", QUIT_MS, () => run(["kill", "-0", String(oldPid)]).ok === false);
    await until("the new version opens by itself", OPEN_MS, () => macPid(installed) !== null && macWindows() === 1);
    await until("it removes the old version", OPEN_MS, () => readdirSync(apps).join() === "uniquemedia.app");
    await sleep(2000);
    pressRedButton();
    await until("the new version quits", QUIT_MS, () => macPid(installed) === null);
    smoke(join(installed, "Contents", "MacOS", "uniquemedia"), join(installed, "Contents", "Resources", "app.asar"));
  } finally {
    killMacApp(installed);
    rmSync(root, { recursive: true, force: true });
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
  const updateDir = join(userData, "updates", `${version}-ci`);
  // CSV, because the table cuts long names.
  const running = (image: string): boolean => run(["tasklist", "/FI", `IMAGENAME eq ${image}`, "/FO", "CSV", "/NH"]).out.includes(`"${image}"`);

  must([installerFile(".exe"), "/S"]);
  check("the installer has put the app in place", existsSync(executable));
  check("the registry says an update can be silent", await canInstallSilently(executable));
  writeFileSync(oldMark, "old");
  mkdirSync(updateDir, { recursive: true });
  writeFileSync(userMark, "the user's");

  // From where the app keeps its downloads, under the name it gives them.
  const image = `uniquemedia-${version}.exe`;
  cpSync(installerFile(".exe"), join(updateDir, image));
  try {
    (await winInstaller({ exePath: executable }).prepare(join(updateDir, image), version, signal)).commit();
    await until("the update replaces the app", 180_000, () => !existsSync(oldMark) && existsSync(executable));
    await until("the installer starts the new version", OPEN_MS, () => running("uniquemedia.exe"));
    await until("the installer ends", OPEN_MS, () => !running(image));
    await until("the new version removes the installer", OPEN_MS, () => !existsSync(updateDir));
  } finally {
    run(["taskkill", "/F", "/T", "/IM", "uniquemedia.exe"]);
  }
  await until("the app is closed again", QUIT_MS, () => !running("uniquemedia.exe"));
  const found = must([executable, "-p", "require(process.argv[1]).version", join(asar, "package.json")], { ELECTRON_RUN_AS_NODE: "1" });
  check(`its version is ${version}`, found === version);
  check("the user's data is kept", readFileSync(userMark, "utf8") === "the user's");
  smoke(executable, asar);
}

if (process.platform === "darwin") await checkMac();
else if (process.platform === "win32") await checkWindows();
else throw new Error(`no update on ${process.platform}`);
console.log("update install check passed");
