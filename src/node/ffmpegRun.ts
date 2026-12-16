import { spawn } from "node:child_process";
import { m } from "../i18n";
import ffmpegPath from "ffmpeg-static";
import ffprobeInstaller from "@ffprobe-installer/ffprobe";

/** `ffmpeg-static` resolves to null when it ships no binary for the running
 *  platform, so this is a real failure mode rather than a type technicality:
 *  failing here names the cause, where a cast would surface it later as an
 *  unreadable spawn error. Electron cannot execute a binary from inside the asar. */
function resolveFfmpeg(path: string | null): string {
  if (!path) throw new Error("ffmpeg-static resolved no binary for this platform.");
  return path.replace("app.asar", "app.asar.unpacked");
}

export const FFMPEG = resolveFfmpeg(ffmpegPath);
// The one place that knows where ffprobe is: the installer package resolves
// only this platform's own binary (an optional dependency per OS and CPU).
export const FFPROBE = ffprobeInstaller.path.replace("app.asar", "app.asar.unpacked");

/**
 * Runs a bundled binary to the end and returns its stdout. A signal that fires
 * kills the child and rejects, so a stop never waits for an encode to finish
 * or for a read that is stuck.
 * Only the tail of stderr is kept for the message: ffmpeg is chatty.
 */
export function runBinary(bin: string, args: string[], signal?: AbortSignal): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(new Error(m().engine.stopped));
    const child = spawn(bin, args, { stdio: ["ignore", "pipe", "pipe"] });
    const out: Buffer[] = [];
    const err: Buffer[] = [];
    // Rejects at once, not when the child has gone: a read of a stuck disk can
    // sit in the kernel past its SIGKILL, and the caller must not wait for that.
    const onAbort = () => {
      child.kill("SIGKILL");
      reject(new Error(m().engine.stopped));
    };
    signal?.addEventListener("abort", onAbort, { once: true });
    child.stdout.on("data", (d) => out.push(d));
    child.stderr.on("data", (d) => err.push(d));
    child.on("error", (e) => { signal?.removeEventListener("abort", onAbort); reject(e); });
    child.on("close", (code) => {
      signal?.removeEventListener("abort", onAbort);
      if (signal?.aborted) reject(new Error(m().engine.stopped));
      else if (code === 0) resolve(Buffer.concat(out));
      else reject(new Error(`${bin} exited ${code}: ${Buffer.concat(err).toString().slice(-500)}`));
    });
  });
}
