import { m } from "../i18n";
import { userReason } from "./mediaFileError";
import { footageSec, nominalTimeline, timelineMisfit } from "../core/timeline";
import { assertDurationAllowed } from "../core/util";
import { createOutputNamer } from "./outputNames";
import { runPool } from "./pool";
import { needsFramePack, resolveBatchShared, routeForInput, uniquifyRoute, type BatchShared, type Backends, type MediaRoute } from "./mediaRoute";
import type { MediaInfo, MediaKind, StartOptions, TextLayer, VerifyResult } from "../core/types";

export interface BatchCopyDone {
  /** Flat: file position * copies + copy number, both from 0. */
  index: number;
  inputPath: string;
  outputPath: string;
  kind: MediaKind;
  /** Absent when «Уникализация» is off: nothing was measured. */
  verify?: VerifyResult;
}

export interface UniqueBatchConfig {
  outDir: string;
  seedBase: number;
  /** The clock the spoofed capture dates are measured back from; required for
   *  the reason `RouteBatchConfig.nowMs` is. */
  nowMs: number;
  /** ffmpeg renders going at once, over all files. Default 1. */
  concurrency?: number;
  signal?: AbortSignal;
  /** Folder of the frame-mode backgrounds, or what extracts it: asked only when
   *  frame mode is on and the batch has a video. */
  framePackDir?: string | (() => Promise<string | undefined>);
  /** The captions as files, asked for only when the batch has a video (so a
   *  batch of photos writes nothing). They replace `opts.texts`. */
  textLayers?: () => Promise<TextLayer[]>;
  /** `outputPath` is where the copy is being written: its name is already final. */
  onProgress?: (index: number, fraction: number, outputPath: string) => void;
  /** Fires again for a copy the inter-copy post-pass regenerated. */
  onCopyDone?: (result: BatchCopyDone) => void;
  /** One call for each copy that was not delivered. Silent after a stop. */
  onCopyError?: (index: number, message: string) => void;
  /** The post-pass of one file: its copies `done` of `total` settled. */
  onPostPass?: (fileIndex: number, done: number, total: number) => void;
  /** One call for each file whose copies were all delivered but whose
   *  inter-copy check then failed: the files stay, the user is told. */
  onWarning?: (message: string) => void;
  /** Test seam; defaults to `routeForInput(input, backends)`. */
  routeFor?: (input: string) => Promise<MediaRoute>;
  /** Test seam; the key an output is named by, random by default. */
  newKey?: () => string;
}

/**
 * What one file's seeds take up: a copy is drawn from `base + copy * 1000` and
 * a regenerated one from that plus 7919 per round, at most one round per copy.
 * A file's base is a whole span past the previous file's, so no seed, and so no
 * device profile, is ever drawn twice in a batch.
 */
const SEED_SPAN_PER_COPY = 1000 + 7919 + 1;

type Entry = { route: MediaRoute } | { error: string };

/**
 * Renders `copies` copies of every input into `config.outDir`, each file with
 * the options as chosen. A file that fails — or whose banner or delay does not
 * fit — is reported copy by copy and the rest go on; nothing is thrown for a file. What
 * is the batch's own (the banner, the cover, the background pack) is resolved
 * once before the first render, and a failure of that rejects the whole batch.
 *
 * The result is the delivered copies, sorted by their flat index. A file's
 * half-written outputs are removed, and so is a render that finished but was
 * never delivered because Stop came first.
 */
export async function uniquifyBatch(
  inputs: readonly string[],
  opts: StartOptions,
  copies: number,
  backends: Backends,
  config: UniqueBatchConfig
): Promise<BatchCopyDone[]> {
  if (inputs.length === 0) throw new Error(m().engine.pickAtLeastOneFile);
  if (!Number.isInteger(copies) || copies < 1) throw new Error(m().engine.copiesWholeNumber);
  const routeFor = config.routeFor ?? ((input: string) => routeForInput(input, backends, config.signal));
  const concurrency = Math.max(1, config.concurrency ?? 1);
  const aborted = () => config.signal?.aborted === true;

  const entries: Entry[] = new Array(inputs.length);
  await runPool(inputs.length, concurrency, async (f) => {
    if (aborted()) return;
    entries[f] = await routeFor(inputs[f]).then((route) => ({ route }), (err) => ({ error: userReason(err) }));
  });
  if (aborted()) return [];
  const hasVideo = entries.some((e) => "route" in e && e.route.kind === "video");
  let shared: BatchShared | undefined;
  if (hasVideo && !aborted()) {
    const dir = needsFramePack(opts)
      ? typeof config.framePackDir === "function"
        ? await config.framePackDir()
        : config.framePackDir
      : undefined;
    try {
      shared = await resolveBatchShared(opts, backends, dir, config.signal);
    } catch (err) {
      // Stop kills these reads too, and a killed read looks like a bad file.
      if (aborted()) return [];
      throw err;
    }
  }

  // The captions go to disk only for a batch that has a video to lay them on.
  let batchOpts = opts;
  if (hasVideo && config.textLayers && !aborted()) {
    const texts = await config.textLayers();
    if (texts.length > 0) batchOpts = { ...opts, texts };
  }

  const claimOutput = createOutputNamer(config.outDir, config.newKey);
  // Files at once, and what each may spend: the total stays near `concurrency`
  // whether the batch is one file of many copies or many files of one.
  const fileWorkers = Math.min(concurrency, inputs.length);
  const perFile = Math.max(1, Math.floor(concurrency / fileWorkers));
  const delivered: BatchCopyDone[] = [];

  async function processFile(f: number): Promise<void> {
    const input = inputs[f];
    const entry = entries[f];
    const flat = (copy: number) => f * copies + copy;
    const failAll = (message: string) => {
      if (aborted()) return;
      for (let c = 0; c < copies; c++) config.onCopyError?.(flat(c), message);
    };
    if ("error" in entry) return failAll(entry.error);
    const { route } = entry;
    const claimed = new Map<number, string>();
    const done = new Map<number, BatchCopyDone>();
    let failure: string | null = null;
    try {
      let info: MediaInfo | undefined;
      if (route.kind === "video") {
        info = await route.executor.probe(input, config.signal);
        assertDurationAllowed(info);
        if (shared) {
          const misfit = timelineMisfit(
            nominalTimeline(
              footageSec(info),
              { frame: opts.frame, frameDelaySec: shared.frameDelaySec, banner: opts.banner, texts: batchOpts.texts },
              shared.banner?.info.durationSec ?? 0
            )
          );
          if (misfit) return failAll(misfit.message);
        }
      }
      if (aborted()) return;
      await uniquifyRoute(route, input, batchOpts, copies, {
        seedBase: config.seedBase + f * copies * SEED_SPAN_PER_COPY,
        nowMs: config.nowMs,
        concurrency: perFile,
        signal: config.signal,
        shared,
        ...(info ? { info } : {}),
        outputPath: (copy) => {
          const known = claimed.get(copy);
          if (known !== undefined) return known;
          const path = claimOutput(route.outputExtension);
          claimed.set(copy, path);
          return path;
        },
        onProgress: (copy, _attempt, fraction) => {
          const path = claimed.get(copy);
          if (path !== undefined) config.onProgress?.(flat(copy), fraction, path);
        },
        onCopyDone: (r) => {
          const result: BatchCopyDone = {
            index: flat(r.index),
            inputPath: input,
            outputPath: r.outputPath,
            kind: route.kind,
            ...(r.verify ? { verify: r.verify } : {}),
          };
          done.set(r.index, result);
          config.onCopyDone?.(result);
        },
        onPostPass: (finished, total) => config.onPostPass?.(f, finished, total),
      });
    } catch (err) {
      failure = userReason(err);
    }
    // What was not delivered is not kept: a half-written file after a failure,
    // a render that beat Stop by a moment. The finished copies stay.
    for (let c = 0; c < copies; c++) {
      if (done.has(c)) continue;
      const path = claimed.get(c);
      if (path !== undefined) await route.executor.discard(path).catch(() => {});
      if (!aborted()) config.onCopyError?.(flat(c), failure ?? m().engine.copyNotCreated);
    }
    // Every copy is written and something still failed: only the inter-copy
    // check runs after the last copy, so say that one thing, plainly.
    if (failure !== null && done.size === copies && !aborted()) config.onWarning?.(m().engine.compareFailed);
    delivered.push(...done.values());
  }

  await runPool(inputs.length, fileWorkers, async (f) => {
    if (!aborted()) await processFile(f);
  });
  return delivered.sort((a, b) => a.index - b.index);
}
