import { randomInt } from "node:crypto";
import { lstatSync } from "node:fs";
import { join } from "node:path";

const LETTERS = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ";
const KEY_LENGTH = 16;

const randomKey = (): string => Array.from({ length: KEY_LENGTH }, () => LETTERS[randomInt(LETTERS.length)]).join("");

/**
 * Hands out the output name of each file of a batch: a random key and the
 * extension. Nothing of the source's name goes into it, as that tells where
 * the file came from (`SaveClip.App_...`, `IMG_0042`).
 *
 * A name that is taken is never handed out, however unlikely a random key is
 * to meet one: the output folder is full of the user's own videos. Taken means
 * given out earlier in this batch (compared lower-cased, macOS and Windows
 * volumes ignore case) or present on disk (lstat, so a dangling symlink counts:
 * ffmpeg would write through it and discard would delete the user's link).
 */
export function createOutputNamer(outDir: string, newKey: () => string = randomKey): (extension: string) => string {
  const taken = new Set<string>();

  /** Synchronous on purpose: no await between the check and the add, so two
   *  workers can never be handed the same name. */
  return (extension) => {
    for (;;) {
      const name = `${newKey()}${extension}`;
      const candidate = join(outDir, name);
      if (!taken.has(name.toLowerCase()) && lstatSync(candidate, { throwIfNoEntry: false }) === undefined) {
        taken.add(name.toLowerCase());
        return candidate;
      }
    }
  };
}
