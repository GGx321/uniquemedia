import { execFile, spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { renameSync, rmSync } from "node:fs";
import { mkdir, mkdtemp, readdir, rm, rmdir, utimes } from "node:fs/promises";
import { basename, dirname, join } from "node:path";
import { assertSpace } from "./download";
import { compareVersions } from "./manifest";
import { UpdateError, systemCode } from "./problem";

/**
 * Replaces the running .app by the one in a downloaded image. Electron's own
 * updater needs an Apple certificate, and this app is signed ad hoc, so the
 * steps are done here with the system's tools: copy beside the running bundle,
 * check the copy, then two renames. Everything slow and everything that can be
 * refused comes before the renames, and the first is undone if the second fails.
 */

/** It cannot be done in place (no right to write there, not run from a normal
 *  folder): the user has to drag the app over by hand. Not a failure. */
export class InPlaceRefused extends Error {
  constructor(message: string) {
    super(message);
    this.name = "InPlaceRefused";
  }
}

/** The running .app, or null when there is none to replace: a bare binary, or
 *  a copy macOS runs from a random read-only place (App Translocation). */
export function bundleOf(exePath: string): string | null {
  if (exePath.includes("/AppTranslocation/")) return null;
  return /^(.+\.app)\/Contents\/MacOS\/[^/]+$/.exec(exePath)?.[1] ?? null;
}

/** Beside the bundle, so that the swap is a rename on one disk, and without an
 *  `.app` ending, so that macOS does not list the copy as a second app. */
const sibling = (bundle: string, what: "new" | "old"): string =>
  join(dirname(bundle), `.${basename(bundle)}.${what}-${randomBytes(4).toString("hex")}`);

function run(tool: string, args: string[], signal?: AbortSignal): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = execFile(tool, args, { env: { ...process.env, LC_ALL: "C" } }, (err, stdout, stderr) => {
      signal?.removeEventListener("abort", stop);
      if (err) reject(new Error(`${basename(tool)}: ${stderr.trim() || err.message}`));
      else resolve(stdout);
    });
    const stop = () => { child.kill(); };
    if (signal?.aborted) stop();
    else signal?.addEventListener("abort", stop, { once: true });
  });
}

/** Missing rights, as Node's calls report them. macOS answers EPERM when its
 *  App Management setting keeps one app from changing another. */
const isRefusal = (err: unknown): boolean => ["EPERM", "EACCES", "EROFS"].includes(systemCode(err) ?? "");

function refusalOr(err: unknown): Error {
  return isRefusal(err) ? new InPlaceRefused(String(err)) : new UpdateError("install", String(err));
}

const plistValue = (bundle: string, key: string): Promise<string> =>
  run("/usr/bin/plutil", ["-extract", key, "raw", "-o", "-", join(bundle, "Contents", "Info.plist")]).then((s) => s.trim());

async function detach(mount: string): Promise<void> {
  // Something may still look at the volume (Spotlight, an antivirus): then by force.
  await run("/usr/bin/hdiutil", ["detach", mount]).catch(() => run("/usr/bin/hdiutil", ["detach", mount, "-force"])).catch(() => {});
  await rmdir(mount).catch(() => {});
}

/** The copy is the app it has to be: whole, the same app, the announced version,
 *  and one that this macOS can start. */
export async function checkCopy(staged: string, running: string, version: string): Promise<void> {
  await run("/usr/bin/codesign", ["--verify", "--deep", "--strict", staged]).catch((err: unknown) => {
    throw new UpdateError("damaged", String(err));
  });
  const [id, ownId, found, minSystem, system] = await Promise.all([
    plistValue(staged, "CFBundleIdentifier"),
    plistValue(running, "CFBundleIdentifier"),
    plistValue(staged, "CFBundleShortVersionString"),
    plistValue(staged, "LSMinimumSystemVersion").catch(() => "0"),
    run("/usr/bin/sw_vers", ["-productVersion"]),
  ]);
  if (id !== ownId) throw new UpdateError("damaged", `the bundle id is ${id}, not ${ownId}`);
  if (found !== version) throw new UpdateError("damaged", `the version is ${found}, not ${version}`);
  if (compareVersions(minSystem, system.trim()) > 0) throw new UpdateError("system", `macOS ${minSystem} is needed, this is ${system.trim()}`);
}

/**
 * Puts the checked new app beside the running one, under a hidden name, and
 * returns its path. The running app is not touched. Whatever goes wrong, the
 * image is let go and the copy removed; what a crash leaves goes at the next start.
 */
export async function stageMacUpdate(opts: { dmg: string; version: string; bundle: string; signal: AbortSignal }): Promise<string> {
  const { dmg, bundle, signal } = opts;
  const staged = sibling(bundle, "new");
  // First, because it is what a folder without write access refuses.
  await mkdir(staged).catch((err: unknown) => { throw refusalOr(err); });
  try {
    const mount = await mkdtemp(join(dirname(dmg), "mnt-"));
    try {
      // The bytes were just checked against a signed sha512, so the image's own checksum adds nothing but time.
      await run("/usr/bin/hdiutil", ["attach", "-nobrowse", "-readonly", "-noautoopen", "-noverify", "-mountpoint", mount, dmg], signal).catch((err: unknown) => {
        // Busy: the user still has it open in Finder, where an earlier try by hand left it.
        throw signal.aborted ? err : new InPlaceRefused(String(err));
      });
      const apps = (await readdir(mount, { withFileTypes: true })).filter((e) => e.isDirectory() && e.name.endsWith(".app"));
      const app = apps[0];
      if (app === undefined || apps.length > 1) throw new UpdateError("damaged", `${apps.length} apps in the image`);
      const source = join(mount, app.name);
      const kilobytes = Number.parseInt(await run("/usr/bin/du", ["-sk", source], signal), 10);
      await assertSpace(dirname(bundle), kilobytes * 1024);
      await run("/usr/bin/ditto", ["--noqtn", source, staged], signal);
    } finally {
      await detach(mount);
    }
    await checkCopy(staged, bundle, opts.version);
    if (signal.aborted) throw new Error("stopped");
    // A new date is how Finder and the Dock notice that the icon may have changed.
    await utimes(staged, new Date(), new Date());
    return staged;
  } catch (err) {
    await rm(staged, { recursive: true, force: true }).catch(() => {});
    if (err instanceof UpdateError || err instanceof InPlaceRefused) throw err;
    // The tools say it in words only.
    if (/not permitted|denied/i.test(String(err))) throw new InPlaceRefused(String(err));
    throw new UpdateError("install", String(err));
  }
}

function undo(bundle: string, backup: string): void {
  try {
    renameSync(backup, bundle);
  } catch (err) {
    // No app under its name now: the opened image is the way back to one.
    throw new InPlaceRefused(`the old version could not be put back from ${backup}: ${String(err)}`);
  }
}

/**
 * The two renames. Synchronous on purpose: nothing else of the app runs between
 * the moment it was found idle and the moment the new version is in place.
 * The old bundle stays beside it, hidden, until the next start.
 */
export function swapMacUpdate(bundle: string, staged: string): void {
  const backup = sibling(bundle, "old");
  let moved = false;
  try {
    renameSync(bundle, backup);
    moved = true;
    renameSync(staged, bundle);
  } catch (err) {
    if (moved) undo(bundle, backup);
    try {
      rmSync(staged, { recursive: true, force: true });
    } catch {
      // The next start removes it.
    }
    throw refusalOr(err);
  }
}

/** At start: lets go of an image and removes the copies that the update before
 *  this start, or a crash in the middle of one, has left. */
export async function cleanMacLeftovers(bundle: string | null, updatesDir: string): Promise<void> {
  for (const entry of await readdir(updatesDir).catch((): string[] => [])) {
    for (const name of await readdir(join(updatesDir, entry)).catch((): string[] => [])) {
      if (name.startsWith("mnt-")) await detach(join(updatesDir, entry, name));
    }
  }
  if (bundle === null) return;
  const prefix = `.${basename(bundle)}.`;
  for (const name of await readdir(dirname(bundle)).catch((): string[] => [])) {
    if (!name.startsWith(prefix) || !/^(new|old)-[0-9a-f]+$/.test(name.slice(prefix.length))) continue;
    await rm(join(dirname(bundle), name), { recursive: true, force: true }).catch(() => {});
  }
}

// $1 the old process, $2 the bundle, $3 what opens it. Gives up after a minute:
// opening it while the old one still runs would only start two. `open` can fail
// for a moment after the old app has gone, so it is asked more than once.
const WAIT_THEN_OPEN = `
i=0
while /bin/kill -0 "$1" 2>/dev/null; do
  i=$((i + 1)); [ "$i" -gt 300 ] && exit 1; /bin/sleep 0.2
done
for n in 1 2 3 4 5; do "$3" -n "$2" && exit 0; /bin/sleep 1; done
`;

/**
 * Opens the bundle once process `pid` has ended. Not `app.relaunch()`: that one
 * starts Electron's helper from the path the new version has just taken, and
 * then runs the executable directly. Here a system shell waits and the system
 * opens the app the way a double click does, with its own icon and its own
 * permissions. Its own session, or it would end together with the app.
 */
export function relaunchAfterExit(pid: number, bundle: string, opener = "/usr/bin/open"): void {
  try {
    const child = spawn("/bin/sh", ["-c", WAIT_THEN_OPEN, "relaunch", String(pid), bundle, opener], { cwd: "/", detached: true, stdio: "ignore" });
    child.on("error", () => {});
    child.unref();
  } catch {
    // Not a failed update: the new version is in place, it only has to be opened by hand.
  }
}
