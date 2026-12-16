import { execFile, spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { UpdateError } from "./problem";

/**
 * Starts the downloaded NSIS installer, which replaces the app once it has
 * quit. What the installer does with its arguments is electron-builder's
 * (node_modules/app-builder-lib/templates/nsis):
 *   --updated    waits for the running app to go instead of asking, skips the
 *                folder page, keeps shortcuts and user data
 *   /S           no window at all
 *   --force-run  starts the app afterwards; read in a silent run only, the
 *                visible one has a tick box for it on its last page
 */

/** Names the app's registry keys: UUID v5 of `appId` in electron-builder.yml. */
export const WIN_APP_GUID = "63105445-ead6-5fed-a257-f82d4b1f458a";

/** Whether an install of this app is registered for the user (HKCU) or the machine (HKLM). */
export type RegistryHas = (hive: "HKCU" | "HKLM") => Promise<boolean>;

const registryHas: RegistryHas = (hive) =>
  new Promise((resolve) => {
    const reg = join(process.env.SystemRoot ?? "C:\\Windows", "System32", "reg.exe");
    // Only whether it answers: the path it prints is in the console's code
    // page, so a Cyrillic user name would not compare.
    execFile(reg, ["query", `${hive}\\Software\\${WIN_APP_GUID}`, "/v", "InstallLocation"], { windowsHide: true, timeout: 10_000 }, (err) => resolve(err === null));
  });

/**
 * A silent run updates a per-user install and nothing else. When the registry
 * knows a per-machine one, the silent installer asks Windows for administrator
 * rights with no window of its own, and if that is declined it ends without a
 * word after the app has already closed. And a copy that was never installed
 * (no uninstaller beside it) would come back from another folder. In both cases
 * the user sees the installer instead.
 */
export async function canInstallSilently(exePath: string, has: RegistryHas = registryHas): Promise<boolean> {
  if (!existsSync(join(dirname(exePath), "Uninstall uniquemedia.exe"))) return false;
  return (await has("HKCU")) && !(await has("HKLM"));
}

export function winInstallerArgs(silent: boolean): string[] {
  return silent ? ["--updated", "/S", "--force-run"] : ["--updated"];
}

/** Returns once the installer runs on its own; it outlives the app. */
export function startWinInstaller(installer: string, args: string[]): void {
  try {
    // Not from the app's own folder, which the installer is about to remove.
    const child = spawn(installer, args, { cwd: dirname(installer), detached: true, stdio: "ignore" });
    child.on("error", () => {}); // told below, by the missing pid
    child.unref();
    if (child.pid !== undefined) return;
  } catch (err) {
    // Windows throws some refusals here, an antivirus' among them.
    throw new UpdateError("install", String(err));
  }
  throw new UpdateError("install", `${installer} could not be started`);
}
