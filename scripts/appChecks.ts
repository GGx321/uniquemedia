// What the CI scripts that open the packaged app share (checkMacWindow.ts, checkUpdateInstall.ts).
import { setTimeout as sleep } from "node:timers/promises";

const PORT = 9333;
/** The quit tasks may hold it for 8 s. */
export const QUIT_MS = 12_000;
export const OPEN_MS = 60_000;

interface RunOptions {
  env?: Record<string, string>;
  /** A tool that hangs is stopped and counts as failed. */
  ms?: number;
}

export function run(cmd: string[], { env = {}, ms = 120_000 }: RunOptions = {}): { ok: boolean; out: string; err: string } {
  const p = Bun.spawnSync(cmd, { stdout: "pipe", stderr: "pipe", env: { ...process.env, ...env }, timeout: ms });
  return { ok: p.exitCode === 0, out: p.stdout.toString().trim(), err: p.stderr.toString().trim() };
}

/** Like `run`, for a step that has to work. */
export function must(cmd: string[], options: RunOptions = {}): string {
  const { ok, out, err } = run(cmd, options);
  if (!ok) throw new Error(`${cmd[0]} failed or took too long: ${out} ${err}`);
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

/** Starts the app's executable once more beside the one that runs: it has to end by itself. */
export async function endsAsSecond(executable: string): Promise<void> {
  const second = Bun.spawn([executable], { stdout: "ignore", stderr: "ignore" });
  try {
    await until("a second start ends by itself", OPEN_MS, () => second.exitCode !== null);
    if (second.exitCode !== 0) throw new Error(`the second start ended with ${second.exitCode}`);
  } finally {
    second.kill();
  }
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
    const answer = await fetch(`http://127.0.0.1:${PORT}/json/list`, { signal: AbortSignal.timeout(5000) });
    const list: unknown = await answer.json();
    return Array.isArray(list) ? list.filter((t) => t?.type === "page").length : 0;
  } catch {
    return 0; // not listening yet, or gone
  }
}

const inProcess = (what: string): string[] => ["osascript", "-e", `tell application "System Events" to tell process "uniquemedia" to ${what}`];

/** Windows on the screen, however the app was opened. */
export const macWindows = (): number => Number.parseInt(run(inProcess("count windows")).out, 10) || 0;

export function pressRedButton(): void {
  must(inProcess('click (first button of window 1 whose subrole is "AXCloseButton")'));
}

export const minimizeWindow = (): string => must(inProcess('set value of attribute "AXMinimized" of window 1 to true'));
export const isMinimized = (): boolean => run(inProcess('get value of attribute "AXMinimized" of window 1')).out === "true";

export function killMacApp(appPath: string): void {
  run(["pkill", "-f", `${appPath}/Contents/MacOS/`]);
}

// ---------- Windows ----------

/** The main process of the app, not its helpers; null when it is not running. */
export function winPid(): number | null {
  const script = "Get-CimInstance Win32_Process | Where-Object { $_.Name -eq 'uniquemedia.exe' -and $_.CommandLine -notmatch '--type=' } | ForEach-Object { $_.ProcessId }";
  return Number.parseInt(run(["powershell", "-NoProfile", "-Command", script]).out, 10) || null;
}

/** Whether any process of this name runs. CSV, because the table cuts long names. */
export const winRuns = (image: string): boolean => run(["tasklist", "/FI", `IMAGENAME eq ${image}`, "/FO", "CSV", "/NH"]).out.includes(`"${image}"`);
