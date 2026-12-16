import { execFile } from "node:child_process";
import { basename } from "node:path";

/** Runs one of the system's tools to its end, and stops it at `ms` or when the
 *  signal says so. Rejects with what the tool has complained about. */
export function runTool(tool: string, args: string[], opts: { ms: number; signal?: AbortSignal }): Promise<{ stdout: string; stderr: string }> {
  const { signal } = opts;
  return new Promise((resolve, reject) => {
    const child = execFile(tool, args, { timeout: opts.ms, env: { ...process.env, LC_ALL: "C" } }, (err, stdout, stderr) => {
      signal?.removeEventListener("abort", stop);
      if (err) reject(new Error(`${basename(tool)}: ${stderr.trim() || err.message}`));
      else resolve({ stdout: stdout.trim(), stderr: stderr.trim() });
    });
    const stop = () => { child.kill(); };
    if (signal?.aborted) stop();
    else signal?.addEventListener("abort", stop, { once: true });
  });
}

/**
 * Deletes an app bundle, or what there is of it. Not with `fs.rm`: Electron
 * shows an `app.asar` to Node's file functions as a folder, so `fs.rm` takes it
 * for an emptied one, leaves it, and fails on the folder around it (ENOTEMPTY).
 */
export async function removeApp(path: string): Promise<void> {
  await runTool("/bin/rm", ["-rf", path], { ms: 5 * 60_000 });
}
