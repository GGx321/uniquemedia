// What the CI scripts that open the packaged app share (checkMacWindow.ts, checkUpdateInstall.ts).
import { setTimeout as sleep } from "node:timers/promises";

const PORT = 9333;
/** The quit tasks may hold it for 8 s. */
export const QUIT_MS = 12_000;
export const OPEN_MS = 60_000;

export function run(cmd: string[], env: Record<string, string> = {}): { ok: boolean; out: string; err: string } {
  const p = Bun.spawnSync(cmd, { stdout: "pipe", stderr: "pipe", env: { ...process.env, ...env } });
  return { ok: p.exitCode === 0, out: p.stdout.toString().trim(), err: p.stderr.toString().trim() };
}

/** Like `run`, for a step that has to work. */
export function must(cmd: string[], env: Record<string, string> = {}): string {
  const { ok, out, err } = run(cmd, env);
  if (!ok) throw new Error(`${cmd[0]} failed: ${out} ${err}`);
  return out;
}

export async function until(what: string, ms: number, met: () => boolean | Promise<boolean>): Promise<void> {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (await met()) return console.log(`ok: ${what}`);
    await sleep(250);
  }
  throw new Error(`not within ${ms / 1000} s: ${what}`);
}

// ---------- macOS, one bundle at a time ----------

/** The main process of the bundle, not its helpers; null when it is not running. */
export function macPid(appPath: string): number | null {
  const { ok, out } = run(["pgrep", "-f", `${appPath}/Contents/MacOS/`]);
  return ok ? Number.parseInt(out, 10) : null;
}

export function openMacApp(appPath: string): void {
  must(["open", appPath, "--args", `--remote-debugging-port=${PORT}`]);
}

/** Windows of an app that `openMacApp` has opened. */
export async function macPages(): Promise<number> {
  try {
    const list: unknown = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json();
    return Array.isArray(list) ? list.filter((t) => t?.type === "page").length : 0;
  } catch {
    return 0; // not listening yet, or gone
  }
}

const inProcess = (what: string): string => `tell application "System Events" to tell process "uniquemedia" to ${what}`;

/** Windows on the screen, however the app was opened. */
export const macWindows = (): number => Number.parseInt(run(["osascript", "-e", inProcess("count windows")]).out, 10) || 0;

export function pressRedButton(): void {
  must(["osascript", "-e", inProcess('click (first button of window 1 whose subrole is "AXCloseButton")')]);
}

export function killMacApp(appPath: string): void {
  run(["pkill", "-f", `${appPath}/Contents/MacOS/`]);
}
