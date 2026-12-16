import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { renameSync } from "node:fs";
import { mkdir, mkdtemp, readdir, rmdir, utimes } from "node:fs/promises";
import { basename, dirname, join } from "node:path";
import { assertSpace, assertWhole, downloadFolders } from "./download";
import { compareVersions, type UpdateAsset } from "./manifest";
import { UpdateError, systemCode } from "./problem";
import { removeApp, runTool } from "./tools";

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

/** Far more than any of them needs: a tool that hangs must not hold the update for ever. */
const QUICK_MS = 60_000;
const COPY_MS = 10 * 60_000;

/** Missing rights, as Node's calls report them. macOS answers EPERM when its
 *  App Management setting keeps one app from changing another. */
const isRefusal = (err: unknown): boolean => ["EPERM", "EACCES", "EROFS"].includes(systemCode(err) ?? "");

function refusalOr(err: unknown): Error {
  return isRefusal(err) ? new InPlaceRefused(String(err)) : new UpdateError("install", String(err));
}

const plistValue = (bundle: string, key: string): Promise<string> =>
  runTool("/usr/bin/plutil", ["-extract", key, "raw", "-o", "-", join(bundle, "Contents", "Info.plist")], { ms: QUICK_MS }).then((r) => r.stdout);

async function detach(mount: string): Promise<void> {
  // Something may still look at the volume (Spotlight, an antivirus): then by force.
  const eject = (...how: string[]) => runTool("/usr/bin/hdiutil", ["detach", mount, ...how], { ms: QUICK_MS });
  await eject().catch(() => eject("-force")).catch(() => {});
  await rmdir(mount).catch(() => {});
}

/** The hash of the app's code signature. The signature seals every file, so
 *  with a seal that is whole two apps with one hash are the same app. */
export async function codeHashOf(app: string): Promise<string> {
  const { stderr } = await runTool("/usr/bin/codesign", ["-dvvv", app], { ms: QUICK_MS });
  const hash = /^CDHash=([0-9a-f]+)$/m.exec(stderr)?.[1];
  if (hash === undefined) throw new UpdateError("damaged", `${app} has no code signature`);
  return hash;
}

/** Whether nothing of the bundle would be left behind when it is deleted: that
 *  takes the right to write in each of its folders. An app that another user of
 *  this Mac has installed can be renamed by an administrator but not deleted,
 *  and every update would leave one more hidden copy beside it. */
export async function canRemove(bundle: string): Promise<boolean> {
  const uid = String(process.getuid?.() ?? "");
  const { stdout } = await runTool(
    "/usr/bin/find", [bundle, "-type", "d", "(", "!", "-user", uid, "-o", "!", "-perm", "-u+wx", ")", "-print", "-quit"], { ms: QUICK_MS }
  );
  return stdout === "";
}

/**
 * The copy is the app it has to be: the same app as the running one, the
 * announced version, one that this macOS can start, whole, and the very one from
 * the checked image (`codeHash`), not another that is signed just as well: an ad
 * hoc signature can be made by anybody. The last two come last, because between
 * them and the swap somebody could still change the copy.
 */
export async function checkCopy(staged: string, running: string, version: string, codeHash: string): Promise<void> {
  const [id, ownId, found, minSystem, system] = await Promise.all([
    plistValue(staged, "CFBundleIdentifier"),
    plistValue(running, "CFBundleIdentifier"),
    plistValue(staged, "CFBundleShortVersionString"),
    plistValue(staged, "LSMinimumSystemVersion").catch(() => "0"),
    runTool("/usr/bin/sw_vers", ["-productVersion"], { ms: QUICK_MS }).then((r) => r.stdout),
  ]);
  if (id !== ownId) throw new UpdateError("damaged", `the bundle id is ${id}, not ${ownId}`);
  if (found !== version) throw new UpdateError("damaged", `the version is ${found}, not ${version}`);
  if (compareVersions(minSystem, system) > 0) throw new UpdateError("system", `macOS ${minSystem} is needed, this is ${system}`);
  await runTool("/usr/bin/codesign", ["--verify", "--deep", "--strict", staged], { ms: COPY_MS }).catch((err: unknown) => {
    throw new UpdateError("damaged", String(err));
  });
  if ((await codeHashOf(staged)) !== codeHash) throw new UpdateError("damaged", "the copy is not the app from the image");
}

/**
 * Puts the new app beside the running one, under a hidden name, and returns its
 * path. The image is checked against the signed sha512 right before it is
 * attached, the copy at the very end: swap it in at once. The running app is not
 * touched. Whatever goes wrong, the image is let go and the copy removed; what a
 * crash leaves goes at the next start.
 */
export async function stageMacUpdate(opts: { dmg: string; asset: UpdateAsset; version: string; bundle: string; signal: AbortSignal }): Promise<string> {
  const { dmg, bundle, signal } = opts;
  if (!(await canRemove(bundle))) throw new InPlaceRefused(`${bundle} belongs to another user`);
  const staged = sibling(bundle, "new");
  // Before the work, because it is what a folder without write access refuses.
  await mkdir(staged).catch((err: unknown) => { throw refusalOr(err); });
  try {
    const mount = await mkdtemp(join(dirname(dmg), "mnt-"));
    let codeHash: string;
    try {
      await assertWhole(dmg, opts.asset);
      // After that the image's own checksum adds nothing but time.
      await runTool("/usr/bin/hdiutil", ["attach", "-nobrowse", "-readonly", "-noautoopen", "-noverify", "-mountpoint", mount, dmg], { ms: QUICK_MS, signal }).catch((err: unknown) => {
        // Busy: the user still has it open in Finder, where an earlier try by hand left it.
        throw signal.aborted ? err : new InPlaceRefused(String(err));
      });
      const apps = (await readdir(mount, { withFileTypes: true })).filter((e) => e.isDirectory() && e.name.endsWith(".app"));
      const app = apps[0];
      if (app === undefined || apps.length > 1) throw new UpdateError("damaged", `${apps.length} apps in the image`);
      const source = join(mount, app.name);
      codeHash = await codeHashOf(source);
      const kilobytes = Number.parseInt((await runTool("/usr/bin/du", ["-sk", source], { ms: QUICK_MS, signal })).stdout, 10);
      await assertSpace(dirname(bundle), kilobytes * 1024);
      await runTool("/usr/bin/ditto", ["--noqtn", source, staged], { ms: COPY_MS, signal });
    } finally {
      await detach(mount);
    }
    // A new date is how Finder and the Dock notice that the icon may have changed.
    await utimes(staged, new Date(), new Date());
    await checkCopy(staged, bundle, opts.version, codeHash);
    if (signal.aborted) throw new Error("stopped");
    return staged;
  } catch (err) {
    await removeApp(staged).catch(() => {}); // tried again, and told, at the next start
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
    void removeApp(staged).catch(() => {}); // or at the next start
    throw refusalOr(err);
  }
}

/** At start: lets go of an image and removes the copies that the update before
 *  this start, or a crash in the middle of one, has left. Only folders, and only
 *  under names this module gives. What stays is logged and tried at every start. */
export async function cleanMacLeftovers(bundle: string | null, updatesDir: string, log: (line: string) => void): Promise<void> {
  for (const { path } of await downloadFolders(updatesDir)) {
    for (const entry of await readdir(path, { withFileTypes: true }).catch(() => [])) {
      if (entry.isDirectory() && /^mnt-[A-Za-z0-9]{6}$/.test(entry.name)) await detach(join(path, entry.name));
    }
  }
  if (bundle === null) return;
  const prefix = `.${basename(bundle)}.`;
  for (const entry of await readdir(dirname(bundle), { withFileTypes: true }).catch(() => [])) {
    if (!entry.isDirectory() || !entry.name.startsWith(prefix) || !/^(new|old)-[0-9a-f]{8}$/.test(entry.name.slice(prefix.length))) continue;
    const path = join(dirname(bundle), entry.name);
    await removeApp(path).catch((err: unknown) => log(`${path} could not be removed: ${String(err)}`));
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
