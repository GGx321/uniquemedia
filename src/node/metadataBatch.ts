import { lstatSync } from "node:fs";
import { basename, extname, join, resolve } from "node:path";
import { sampleDeviceProfile } from "../core/deviceProfile";
import { passthroughPhotoRecipe, passthroughRecipe } from "../core/passthrough";
import { assertDurationAllowed } from "../core/util";
import { routeForInput, type Backends, type MediaRoute } from "./mediaRoute";
import type { MediaKind, MetaOptions } from "../core/types";

export interface MetaFileDone {
  index: number;
  inputPath: string;
  outputPath: string;
  kind: MediaKind;
}

export interface MetaBatchConfig {
  outDir: string;
  seedBase: number;
  /** The clock the spoofed capture dates are measured back from; required for
   *  the reason `RouteBatchConfig.nowMs` is. */
  nowMs: number;
  /** Files processed at once (one ffmpeg each). Default 1. */
  concurrency?: number;
  signal?: AbortSignal;
  onProgress?: (index: number, fraction: number) => void;
  onFileDone?: (result: MetaFileDone) => void;
  onFileError?: (index: number, message: string) => void;
  /** Test seam; defaults to `routeForInput(input, backends)`. */
  routeFor?: (input: string) => Promise<MediaRoute>;
}

/** macOS volumes are case-insensitive, so two names differing only in case are
 *  one file there; comparing lower-cased is safe on the case-sensitive ones too
 *  (it can only rename a file that did not strictly need it). APFS also folds
 *  the NFC and NFD spellings of a name into one, so the key is normalised
 *  first, before lower-casing. */
const keyOf = (path: string): string => resolve(path).normalize("NFC").toLowerCase();

/**
 * Re-renders every input once, 1:1, with a new identity: the picture and the
 * sound go through our encoder untouched (see `passthroughRecipe`), then the
 * file gets the metadata the batch asked for.
 *
 * A file that fails is reported and removed; the batch goes on. Nothing is
 * thrown for a per-file problem. The result is sorted by input position and
 * lacks the files that failed or were stopped.
 */
export async function rewriteMetadataBatch(
  inputs: readonly string[],
  opts: MetaOptions,
  backends: Backends,
  config: MetaBatchConfig
): Promise<MetaFileDone[]> {
  const routeFor = config.routeFor ?? ((input: string) => routeForInput(input, backends));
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
  function claimOutput(input: string, extension: string): string {
    const stem = basename(input, extname(input));
    for (let n = 1; ; n++) {
      const candidate = join(config.outDir, n === 1 ? `${stem}${extension}` : `${stem}_${n}${extension}`);
      const key = keyOf(candidate);
      if (!taken.has(key) && lstatSync(candidate, { throwIfNoEntry: false }) === undefined) {
        taken.add(key);
        return candidate;
      }
    }
  }

  async function processFile(index: number): Promise<MetaFileDone | null> {
    const input = inputs[index];
    // What a failure has to clean up: the file name taken and the backend that
    // was told to write it.
    let claimed: { route: MediaRoute; output: string } | null = null;
    try {
      const route = await routeFor(input);
      const info = await route.executor.probe(input);
      assertDurationAllowed(info);
      // Stop can land during the probe; nothing is claimed or rendered then.
      if (config.signal?.aborted) return null;
      const output = claimOutput(input, route.outputExtension);
      claimed = { route, output };
      const seed = config.seedBase + index * 1000;
      const progress = (fraction: number) => config.onProgress?.(index, fraction);
      // Same per-slot derivation as a copy in `pipeline.ts`: the phone is the
      // file's own, whatever the render did.
      const profile = sampleDeviceProfile(seed, config.nowMs);
      // Branching on the kind is what keeps recipe and executor the same type
      // without a cast; the mark is a video-only stamp.
      if (route.kind === "video") {
        await route.executor.render(input, info, passthroughRecipe(info, opts.identity, seed), output, progress);
        if (config.signal?.aborted) return await dropQuietly(route, output);
        await route.executor.applyIdentity?.(output, opts.identity, profile, opts.capcutMark);
      } else {
        await route.executor.render(input, info, passthroughPhotoRecipe(seed), output, progress);
        if (config.signal?.aborted) return await dropQuietly(route, output);
        await route.executor.applyIdentity?.(output, opts.identity, profile, false);
      }
      return { index, inputPath: input, outputPath: output, kind: route.kind };
    } catch (err) {
      // Idempotent, so it runs on abort too; only the report is skipped there.
      if (claimed !== null) await claimed.route.executor.discard(claimed.output).catch(() => {});
      if (config.signal?.aborted) return null;
      config.onFileError?.(index, err instanceof Error ? err.message : String(err));
      return null;
    }
  }

  /** A stop that landed after the render: the file has no identity yet, and a
   *  half-finished copy is worse than none. */
  async function dropQuietly(route: MediaRoute, output: string): Promise<null> {
    await route.executor.discard(output).catch(() => {});
    return null;
  }

  const results: MetaFileDone[] = [];
  let next = 0;
  async function worker(): Promise<void> {
    while (true) {
      if (config.signal?.aborted) return;
      const index = next++;
      if (index >= inputs.length) return;
      const done = await processFile(index);
      if (done) {
        results.push(done);
        config.onFileDone?.(done);
      }
    }
  }
  const concurrency = Math.max(1, config.concurrency ?? 1);
  await Promise.all(Array.from({ length: Math.min(concurrency, inputs.length) }, () => worker()));
  return results.sort((a, b) => a.index - b.index);
}
