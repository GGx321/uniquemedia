import { appendFileSync, statSync, writeFileSync } from "node:fs";

const MAX_BYTES = 64 * 1024;

/** What went wrong with an update, in a file: an app opened from Finder or the
 *  Start menu has no output anybody could read. Starts over when it gets long. */
export function createUpdateLog(path: string): (line: string) => void {
  return (line) => {
    try {
      const text = `${new Date().toISOString()} ${line.slice(0, 1000)}\n`; // a tool can name every file it failed on
      const size = statSync(path, { throwIfNoEntry: false })?.size ?? 0;
      if (size + text.length > MAX_BYTES) writeFileSync(path, text);
      else appendFileSync(path, text);
    } catch {
      // No log is no reason for an update, or a start, to fail.
    }
  };
}
