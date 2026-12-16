// CI only (it opens the app): bun scripts/checkMacWindow.ts <path to uniquemedia.app>
// Closing the window has to end the process, and the app has to open again
// after it. A process that stays behind is woken by macOS in place of a newer
// version put in /Applications, which then seems not to open at all.
import { setTimeout as sleep } from "node:timers/promises";
import { OPEN_MS, QUIT_MS, killMacApp, macPages, macPid, openMacApp, pressRedButton, until } from "./appChecks";

const appPath = process.argv[2];
if (!appPath) throw new Error("usage: checkMacWindow.ts <path to the .app>");

try {
  for (const round of ["first", "second"]) {
    openMacApp(appPath);
    await until(`the ${round} launch shows a window`, OPEN_MS, async () => (await macPages()) === 1);
    await sleep(2000); // the warm-up's own processes are running by now
    pressRedButton();
    await until(`the process ends with its window (${round} launch)`, QUIT_MS, () => macPid(appPath) === null);
  }
} finally {
  killMacApp(appPath);
}
