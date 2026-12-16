// CI only (it opens the app): bun scripts/checkMacWindow.ts <path to uniquemedia.app>
// Closing the window has to end the process, and the app has to open again
// after it. A process that stays behind is woken by macOS in place of a newer
// version put in /Applications, which then seems not to open at all.
import { setTimeout as sleep } from "node:timers/promises";

const PORT = 9333;
const OPEN_MS = 60_000;
const QUIT_MS = 12_000; // the quit tasks may hold it for 8 s

const appPath = process.argv[2];
if (!appPath) throw new Error("usage: checkMacWindow.ts <path to the .app>");

const run = (cmd: string[]): { ok: boolean; out: string } => {
  const p = Bun.spawnSync(cmd, { stdout: "pipe", stderr: "pipe" });
  return { ok: p.exitCode === 0, out: (p.stdout.toString() + p.stderr.toString()).trim() };
};
const alive = (): boolean => run(["pgrep", "-f", `${appPath}/Contents/MacOS/`]).ok;

async function windows(): Promise<number> {
  try {
    const list: unknown = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json();
    return Array.isArray(list) ? list.filter((t) => t?.type === "page").length : 0;
  } catch {
    return 0; // not listening yet, or gone
  }
}

async function until(what: string, ms: number, met: () => boolean | Promise<boolean>): Promise<void> {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (await met()) return console.log(`ok: ${what}`);
    await sleep(250);
  }
  throw new Error(`not within ${ms / 1000} s: ${what}`);
}

const RED_BUTTON =
  'tell application "System Events" to tell process "uniquemedia" to click (first button of window 1 whose subrole is "AXCloseButton")';

try {
  for (const round of ["first", "second"]) {
    const opened = run(["open", appPath, "--args", `--remote-debugging-port=${PORT}`]);
    if (!opened.ok) throw new Error(`open failed: ${opened.out}`);
    await until(`the ${round} launch shows a window`, OPEN_MS, async () => (await windows()) === 1);
    await sleep(2000); // the warm-up's own processes are running by now
    const closed = run(["osascript", "-e", RED_BUTTON]);
    if (!closed.ok) throw new Error(`the red button could not be pressed: ${closed.out}`);
    await until(`the process ends with its window (${round} launch)`, QUIT_MS, () => !alive());
  }
} finally {
  run(["pkill", "-f", `${appPath}/Contents/MacOS/`]);
}
