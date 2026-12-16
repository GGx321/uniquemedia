import { sampleDeviceProfile } from "../core/deviceProfile";
import { passthroughPhotoRecipe, passthroughRecipe } from "../core/passthrough";
import { assertDurationAllowed } from "../core/util";
import { userReason } from "./mediaFileError";
import { createOutputNamer } from "./outputNames";
import { runPool } from "./pool";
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
  /** `outputPath` is where the copy is being written: its name is already final. */
  onProgress?: (index: number, fraction: number, outputPath: string) => void;
  onFileDone?: (result: MetaFileDone) => void;
  onFileError?: (index: number, message: string) => void;
  /** Test seam; defaults to `routeForInput(input, backends)`. */
  routeFor?: (input: string) => Promise<MediaRoute>;
  /** Test seam; the key an output is named by, random by default. */
  newKey?: () => string;
}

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
  const routeFor = config.routeFor ?? ((input: string) => routeForInput(input, backends, config.signal));
  const claimOutput = createOutputNamer(config.outDir, config.newKey);

  async function processFile(index: number): Promise<MetaFileDone | null> {
    const input = inputs[index];
    // What a failure has to clean up: the file name taken and the backend that
    // was told to write it.
    let claimed: { route: MediaRoute; output: string } | null = null;
    try {
      const route = await routeFor(input);
      const info = await route.executor.probe(input, config.signal);
      assertDurationAllowed(info);
      // Stop can land during the probe; nothing is claimed or rendered then.
      if (config.signal?.aborted) return null;
      const output = claimOutput(route.outputExtension);
      claimed = { route, output };
      const seed = config.seedBase + index * 1000;
      const progress = (fraction: number) => config.onProgress?.(index, fraction, output);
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
      config.onFileError?.(index, userReason(err));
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
  await runPool(inputs.length, config.concurrency ?? 1, async (index) => {
    if (config.signal?.aborted) return;
    const done = await processFile(index);
    if (done) {
      results.push(done);
      config.onFileDone?.(done);
    }
  });
  return results.sort((a, b) => a.index - b.index);
}
