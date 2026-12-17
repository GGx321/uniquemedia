import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { TextLayer, TextRequest } from "../core/types";

/**
 * The pictures of a batch's captions as files. ffmpeg reads them from disk, so
 * they are written once for the whole batch, into one folder of their own, and
 * the folder is removed when the batch is over, whatever ended it.
 */

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const IHDR = 0x49484452;

/**
 * The size a PNG says it is, read from its header, or null when the bytes are
 * not a PNG. Nothing past the header is read: the host decides on this alone,
 * and a picture that then fails to decode fails its file's render.
 */
export function pngSize(bytes: Uint8Array): { w: number; h: number } | null {
  if (bytes.byteLength < 24 || PNG_SIGNATURE.some((b, i) => bytes[i] !== b)) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (view.getUint32(8) !== 13 || view.getUint32(12) !== IHDR) return null;
  return { w: view.getUint32(16), h: view.getUint32(20) };
}

export interface TextFiles {
  /** Writes the pictures, once, and says where they are. */
  layers(): Promise<TextLayer[]>;
  /** Removes what was written; harmless when nothing was or it is called again. */
  remove(): Promise<void>;
}

/**
 * Nothing is written until `layers()` is asked for, so a batch that has no
 * video never touches the disk for them. `tempDir` is where the batch's folder
 * goes (the system's by default).
 */
export function textFiles(texts: readonly TextRequest[], tempDir: string = tmpdir()): TextFiles {
  let written: Promise<{ dir: string; layers: TextLayer[] }> | undefined;
  const write = async (): Promise<{ dir: string; layers: TextLayer[] }> => {
    const dir = await mkdtemp(join(tempDir, "uniquemedia-text-"));
    try {
      const layers = await Promise.all(
        texts.map(async (t, i) => {
          const size = pngSize(t.png);
          if (!size) throw new Error("A text picture is not a PNG.");
          const path = join(dir, `${i}.png`);
          await writeFile(path, t.png);
          return { path, w: size.w, h: size.h, at: t.at, fromSec: t.fromSec, toSec: t.toSec };
        })
      );
      return { dir, layers };
    } catch (err) {
      await rm(dir, { recursive: true, force: true });
      throw err;
    }
  };
  return {
    layers: async () => (written ??= write()).then((w) => w.layers),
    remove: async () => {
      // A write still going is waited for, or its folder would outlive the batch.
      const w = await written?.catch(() => undefined);
      written = undefined;
      // The batch is over and its copies are made: a folder that Windows still
      // holds is tried again and then left to the system, not reported.
      if (w) await rm(w.dir, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 }).catch(() => {});
    },
  };
}
