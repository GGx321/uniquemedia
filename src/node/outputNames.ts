import { lstatSync } from "node:fs";
import { basename, extname, join, resolve } from "node:path";

/** macOS volumes are case-insensitive, so two names differing only in case are
 *  one file there; comparing lower-cased is safe on the case-sensitive ones too
 *  (it can only rename a file that did not strictly need it). APFS also folds
 *  the NFC and NFD spellings of a name into one, so the key is normalised
 *  first, before lower-casing. */
const keyOf = (path: string): string => resolve(path).normalize("NFC").toLowerCase();

/**
 * Hands out the output name of each file or copy of a batch, never one that
 * could write over something that is not ours to replace.
 *
 * `copyNumber` is the 1-based number of a copy when a file has several:
 * `<stem>_1.ext`, `<stem>_2.ext`, ... Absent, the file has one output and takes
 * the plain `<stem>.ext`. A name that is not free moves on to the next number,
 * so a rerun lands on the next free one, never on the old file.
 */
export function createOutputNamer(
  outDir: string,
  inputs: readonly string[]
): (input: string, extension: string, copyNumber?: number) => string {
  // Three guards against writing over something that is not ours to replace.
  // Every source of the batch is reserved up front (a later input already
  // sitting at `<outDir>/<stem>.mp4` would be overwritten before it is read),
  // by a lower-cased resolved path because macOS volumes are case-insensitive.
  // A name an earlier file of this batch took is reserved too. And a path that
  // exists on disk is skipped (lstat, so a dangling symlink counts: ffmpeg
  // would write through it and discard would delete the user's link): that is an unrelated file or a previous run's
  // output, and it also catches a source the string key misses (a symlinked
  // folder, an NFC/NFD spelling). So a rerun lands on `_2`, never on the old file.
  const taken = new Set(inputs.map(keyOf));

  /** Synchronous on purpose: no await between the check and the add, so two
   *  workers can never be handed the same name. */
  return (input, extension, copyNumber) => {
    const stem = basename(input, extname(input));
    for (let n = copyNumber ?? 1; ; n++) {
      const plain = copyNumber === undefined && n === 1;
      const candidate = join(outDir, plain ? `${stem}${extension}` : `${stem}_${n}${extension}`);
      const key = keyOf(candidate);
      if (!taken.has(key) && lstatSync(candidate, { throwIfNoEntry: false }) === undefined) {
        taken.add(key);
        return candidate;
      }
    }
  };
}
