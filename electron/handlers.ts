import { basename } from "node:path";
import { m, setLang } from "../src/i18n";
import { mkdirSync } from "node:fs";
import { textFiles } from "../src/node/textFiles";
import { assertStillCover, routeForInput, type Backends } from "../src/node/mediaRoute";
import { inspectBanner, resolveBanner } from "../src/node/banner";
import { findBannerBox } from "../src/node/bannerBox";
import { listFrameBackgrounds, DEFAULT_FRAME_PACK_DIR } from "../src/node/framePack";
import { renderBannerProxy, renderSourceProxy, type Proxy } from "../src/node/previewProxy";
import { uniquifyBatch, type BatchCopyDone } from "../src/node/uniqueBatch";
import { runPool } from "../src/node/pool";
import { rewriteMetadataBatch } from "../src/node/metadataBatch";
import { FRAME_FADE_SEC } from "../src/core/timeline";
import { assertDurationAllowed, DurationLimitError } from "../src/core/util";
import { MediaFileError, userReason } from "../src/node/mediaFileError";
import type { MediaInfo, ResolvedBanner } from "../src/core/types";
import { CH, type BannerPick, type CoverPick, type FileInfo, type PreviewResult } from "./ipc";
import { batchIdOf, parseLang, parseMetaRequest, parseUniqueRequest } from "./requests";

/**
 * The half of the desktop host that has nothing to do with Electron: what the
 * file picker offers, and what happens when identifying a file fails. It lives
 * apart from `main.ts` so it can be exercised without an Electron runtime —
 * `main.ts` imports `app`, `dialog` and `ipcMain` at module scope and cannot be
 * loaded by a test at all.
 */

export const VIDEO_EXTENSIONS = ["mp4", "mov", "mkv", "webm", "avi"];

/**
 * `heic`/`heif` are here although the bundled ffmpeg cannot open either. The
 * app has a good answer for such a file — "convert it to JPEG or PNG" — and
 * drag-and-drop and the CLI both give it. Omitting the extension from the
 * dialog does not spare the user the failure; it greys the file out with no
 * explanation at all, which is the one outcome that teaches them nothing.
 */
export const IMAGE_EXTENSIONS = ["jpg", "jpeg", "png", "webp", "heic", "heif"];

export interface PickerFilter {
  name: string;
  extensions: string[];
}

/** The combined entry comes first so the dialog opens showing everything the
 *  app can take; the narrower two are there for someone who wants to filter.
 *  Functions, because the names follow the language at the moment of opening. */
export const pickerFilters = (): PickerFilter[] => [
  { name: m().host.filters.media, extensions: [...VIDEO_EXTENSIONS, ...IMAGE_EXTENSIONS] },
  { name: m().host.filters.video, extensions: VIDEO_EXTENSIONS },
  { name: m().host.filters.images, extensions: IMAGE_EXTENSIONS },
];

/** The dialog behind the cover button: stills only. */
export const coverFilters = (): PickerFilter[] => [{ name: m().host.filters.images, extensions: IMAGE_EXTENSIONS }];

/** The dialog behind the banner button: footage only, a banner is a clip. */
export const bannerFilters = (): PickerFilter[] => [{ name: m().host.filters.video, extensions: VIDEO_EXTENSIONS }];

/** The window told the host which language it speaks: what the host says from
 *  now on (refusals, reasons, dialog filters) is in it. Validated like every
 *  request, since the renderer is a separate process. */
export function setLangForHost(raw: unknown): void {
  setLang(parseLang(raw));
}

/**
 * Takes the file the cover dialog returned and turns it into what the panel
 * shows: the path, and a thumbnail read by the still backend.
 *
 * Checked here, at pick time, rather than only at Run: a cover that is not a
 * still — a HEIC this build cannot open, a clip chosen through drag-and-drop
 * — gets its sentence the moment it is chosen, through `report`, and the
 * panel is left with no cover rather than one it will be refused for later.
 * Same null-plus-report contract as `pickCoverForHost`, for the same reason.
 */
export async function pickCoverForHost(
  path: string,
  backends: Backends,
  report: (message: string) => void
): Promise<CoverPick | null> {
  try {
    await assertStillCover(path);
    return { path, thumb: await backends.photo.extractThumbnail(path) };
  } catch (err) {
    report(err instanceof Error ? err.message : String(err));
    return null;
  }
}

/**
 * The banner the dialog returned, with what the panel shows about it. Same
 * null-plus-report contract as `pickCoverForHost`: a picture, an unreadable
 * file or a HEVC-with-alpha one gets its sentence at pick time, through
 * `report`, instead of at Run.
 */
export async function pickBannerForHost(
  path: string,
  backends: Backends,
  report: (message: string) => void
): Promise<BannerPick | null> {
  try {
    const { info, key } = await inspectBanner(path, (p) => backends.video.probe(p));
    const box = await findBannerBox(path, info, key);
    return { path, durationSec: info.durationSec, width: info.width, height: info.height, hasAudio: info.hasAudio, box };
  } catch (err) {
    report(err instanceof Error ? err.message : String(err));
    return null;
  }
}

/** Files read at once for the list: a probe is one small process, and a long
 *  drop should not start a hundred of them. */
export const INSPECT_CONCURRENCY = 4;

/**
 * What every file of the list is, in the order given. A file that cannot be
 * used carries its reason in its own entry — the list shows it on the file's
 * card — and nothing is thrown or reported: `paths` is an IPC argument, so
 * whatever is not a list of paths gives entries or nothing, never an exception.
 */
export async function inspectFilesForHost(paths: unknown, backends: Backends): Promise<FileInfo[]> {
  if (!Array.isArray(paths)) return [];
  const list: unknown[] = paths;
  const entries: FileInfo[] = new Array(list.length);
  await runPool(list.length, INSPECT_CONCURRENCY, async (i) => {
    const path = list[i];
    if (typeof path !== "string" || path === "") {
      entries[i] = { path: typeof path === "string" ? path : "", info: null, error: m().host.pathUnreadable };
      return;
    }
    try {
      const route = await routeForInput(path, backends);
      const info = await route.executor.probe(path);
      assertDurationAllowed(info);
      entries[i] = { path, info, error: null };
    } catch (err) {
      entries[i] = { path, info: null, error: reasonOf(err) };
    }
  });
  return entries;
}

/** What the file list says about a file that cannot be used: short, in the
 *  window's language, and without the path, which the card already shows. The
 *  limit's own sentence is already in that language; anything not recognised
 *  gets the general one rather than an English line with a path in front. */
function reasonOf(err: unknown): string {
  if (err instanceof MediaFileError || err instanceof DurationLimitError) return userReason(err);
  return m().host.fileUnreadable;
}

/** What makes a proxy: the real ones, swapped in a test. */
export interface ProxyRenderers {
  source: (input: string, info: MediaInfo, signal?: AbortSignal) => Promise<Proxy>;
  banner: (banner: ResolvedBanner, signal?: AbortSignal) => Promise<Proxy>;
}

/**
 * The two previews of the live player. A preview is looked at, not shipped, so
 * a failure is the player's own message and never an app error; and a newer
 * call of the same kind stops the one before it, because the user has moved on
 * and its few seconds of ffmpeg would only delay the answer that matters.
 *
 * `cancel` is the renderer saying it no longer wants a kind's clip (the video
 * was removed from the list), and `close` is the app quitting: both stop the
 * ffmpeg at once. `close` also waits for the stopped work to finish, since the
 * temp folder of a proxy is removed at the end of it, and refuses what comes
 * after.
 */
export function createPreviews(
  backends: Backends,
  render: ProxyRenderers = { source: renderSourceProxy, banner: (banner, signal) => renderBannerProxy(banner, signal) }
): {
  source: (path: string) => Promise<PreviewResult>;
  banner: (path: string) => Promise<PreviewResult>;
  cancel: (kind: unknown) => void;
  close: () => Promise<void>;
} {
  const stopped = (): PreviewResult => ({ error: m().host.previewStopped });
  let closed = false;
  const running = new Set<Promise<unknown>>();
  function latest(make: (path: string, signal: AbortSignal) => Promise<PreviewResult>) {
    let current: AbortController | null = null;
    const call = async (path: string): Promise<PreviewResult> => {
      if (closed) return stopped();
      current?.abort();
      const mine = new AbortController();
      current = mine;
      try {
        const result = await make(path, mine.signal);
        // Superseded while the last step ran: nobody wants this answer any more.
        return mine.signal.aborted ? stopped() : result;
      } catch (err) {
        return mine.signal.aborted ? stopped() : { error: userReason(err) };
      } finally {
        if (current === mine) current = null;
      }
    };
    return {
      run: (path: string): Promise<PreviewResult> => {
        const pending = call(path);
        running.add(pending);
        void pending.finally(() => running.delete(pending));
        return pending;
      },
      stop: () => current?.abort(),
    };
  }
  const source = latest(async (path, signal) => {
    const route = await routeForInput(path, backends);
    if (route.kind !== "video") return { error: m().host.previewOnlyVideo };
    const info = await route.executor.probe(path);
    assertDurationAllowed(info);
    const proxy = await render.source(path, info, signal);
    return { ...proxy, durationSec: info.durationSec, hasAudio: info.hasAudio };
  });
  const banner = latest(async (path, signal) => {
    const resolved = await resolveBanner({ path, atSec: 0, volume: 1, pauseVideo: false }, (p) => backends.video.probe(p));
    const proxy = await render.banner(resolved, signal);
    return { ...proxy, durationSec: resolved.info.durationSec, hasAudio: resolved.info.hasAudio };
  });
  return {
    source: source.run,
    banner: banner.run,
    cancel: (kind) => {
      if (kind === "source") source.stop();
      else if (kind === "banner") banner.stop();
    },
    close: async () => {
      closed = true;
      source.stop();
      banner.stop();
      await Promise.allSettled([...running]);
    },
  };
}

/** The frame-mode backgrounds by file name, for the renderer that serves them
 *  itself. A pack that cannot be read gives none: the preview shows no frame,
 *  and a batch with frame mode reports the pack's problem on its own. */
export async function backgroundNamesForHost(framePackDir?: string): Promise<string[]> {
  try {
    return (await listFrameBackgrounds(framePackDir ?? DEFAULT_FRAME_PACK_DIR)).map((p) => basename(p));
  } catch {
    return [];
  }
}

/**
 * A frame of a video, as a data URL, for the distortion preview. Null for a
 * still and for anything that fails — the preview is optional, so nothing is
 * thrown and nothing is reported.
 */
export async function posterFrameForHost(input: string, backends: Backends): Promise<string | null> {
  try {
    const route = await routeForInput(input, backends);
    if (route.kind !== "video") return null;
    return await route.executor.extractThumbnail(input);
  } catch {
    return null;
  }
}

/** What `runBatchForHost` needs from the Electron process, handed in so the
 *  batch can be driven — and its event order pinned — with none of Electron
 *  loaded. */
export interface BatchHost {
  backends: Backends;
  /** `win.webContents.send` in production; a recorder in a test. */
  send: (channel: string, payload: unknown) => void;
  signal: AbortSignal;
  nowMs: () => number;
  concurrency: number;
  /** Folder holding the frame-mode backgrounds, or what extracts it (asked only
   *  when frame mode is on and the batch has a video); the repo's pack when absent. */
  framePackDir?: string | (() => Promise<string | undefined>);
  /** Where the batch's caption pictures are written, in a folder of their own
   *  that is removed when the batch ends; the system's temp folder when absent. */
  tempDir?: string;
}

/** `send` that puts the batch's id into every payload, so the renderer can tell
 *  the late events of a stopped batch from those of the one that replaced it. */
function stampedSend(host: BatchHost, req: unknown): BatchHost["send"] {
  const batchId = batchIdOf(req);
  if (batchId === undefined) return host.send;
  return (channel, payload) =>
    host.send(channel, typeof payload === "object" && payload !== null ? { ...payload, batchId } : payload);
}

/**
 * Runs one batch of the main mode for the desktop host and reports it as
 * renderer events. Every outcome, including a request that cannot be read,
 * arrives as an event: an error thrown out of an `ipcMain.handle` callback
 * reaches the renderer wrapped in IPC plumbing. A file that fails is its own
 * `evtCopyError`s and the rest go on; only a failure of the batch as a whole
 * (no output folder, an unreadable banner, a missing pack) is an `evtError`.
 *
 * `req` is `unknown` rather than `UniqueStartRequest`: it is validated here, and
 * a typed parameter would invite skipping that.
 */
export async function runBatchForHost(req: unknown, host: BatchHost): Promise<void> {
  const send = stampedSend(host, req);
  // Each copy-done report awaits a thumbnail, and the batch does not await the
  // callback — so they are collected, per copy, and settled before the batch is
  // summed up (or its failure reported), or the closing event beats the last
  // card. Per copy, because a regenerated copy is reported twice and the
  // second report's thumbnail must not overtake the first's.
  const reports = new Map<number, Promise<void>>();
  // Created when the request has been read; it removes its folder in `finally`.
  let texts: ReturnType<typeof textFiles> | undefined;
  try {
    const { inputs, opts, copies, outDir, texts: requested } = parseUniqueRequest(req);
    if (requested) texts = textFiles(requested, host.tempDir);
    const count = inputs.length * copies;
    mkdirSync(outDir, { recursive: true });
    // Where the footage is shown, and early enough for a copy that only just
    // fits. (A pause before the reveal puts it later: the thumbnail is then the
    // banner over the background.)
    const delaySec = opts.frame ? (opts.frameDelaySec ?? 0) : 0;
    const thumbAt = delaySec > 0 ? delaySec + FRAME_FADE_SEC + 0.05 : undefined;
    const postPass = new Map<number, { done: number; total: number }>();
    // Said once however many files hit it.
    let warning: string | undefined;
    const now = host.nowMs();
    const results = await uniquifyBatch(inputs, opts, copies, host.backends, {
      outDir,
      seedBase: now % 1e6,
      // The clock the spoofed capture dates are measured back from. Omitting it
      // is what dated every GUI copy to 1969; the CLI passed it from day one.
      nowMs: now,
      concurrency: host.concurrency,
      framePackDir: host.framePackDir,
      ...(texts ? { textLayers: texts.layers } : {}),
      signal: host.signal,
      onProgress: (index, fraction, path) => send(CH.evtProgress, { index, count, fraction, path }),
      onCopyError: (index, message) => send(CH.evtCopyError, { index, message }),
      onWarning: (message) => { warning ??= message; },
      onPostPass: (fileIndex, done, total) => {
        postPass.set(fileIndex, { done, total });
        const sum = { done: 0, total: 0 };
        for (const p of postPass.values()) {
          sum.done += p.done;
          sum.total += p.total;
        }
        send(CH.evtPostPass, sum);
      },
      onCopyDone: (r: BatchCopyDone) => {
        const previous = reports.get(r.index) ?? Promise.resolve();
        const backend = r.kind === "video" ? host.backends.video : host.backends.photo;
        const report = previous
          .then(() => backend.extractThumbnail(r.outputPath, r.kind === "video" ? thumbAt : undefined))
          .catch(() => "")
          .then((thumb) =>
            send(CH.evtCopyDone, { index: r.index, path: r.outputPath, thumb, ...(r.verify ? { verify: r.verify } : {}) })
          );
        reports.set(r.index, report);
      },
    });
    await Promise.allSettled(reports.values());
    send(CH.evtBatchDone, { passed: results.length, total: count, ...(warning ? { warning } : {}) });
  } catch (err) {
    await Promise.allSettled(reports.values());
    send(CH.evtError, { message: err instanceof Error ? err.message : String(err) });
  } finally {
    await texts?.remove();
  }
}

/**
 * Runs a metadata-only batch for the desktop host: every input rendered once,
 * 1:1, with the chosen identity. Same contract as `runBatchForHost` — every
 * outcome is an event, nothing is thrown — except that a file which fails is
 * its own `evtCopyError` and the batch carries on.
 *
 * `req` is `unknown` rather than `MetaStartRequest`: it is validated here, and
 * a typed parameter would invite skipping that.
 */
export async function runMetadataBatchForHost(req: unknown, host: BatchHost): Promise<void> {
  const send = stampedSend(host, req);
  // Settled before the batch is summed up, for the reason `runBatchForHost`
  // gives: the thumbnail is awaited and the batch does not await the callback.
  const reports: Promise<void>[] = [];
  try {
    const { inputs, opts, outDir } = parseMetaRequest(req);
    mkdirSync(outDir, { recursive: true });
    const now = host.nowMs();
    const count = inputs.length;
    const results = await rewriteMetadataBatch(inputs, opts, host.backends, {
      outDir,
      seedBase: now % 1e6,
      nowMs: now,
      concurrency: host.concurrency,
      signal: host.signal,
      onProgress: (index, fraction, path) => send(CH.evtProgress, { index, count, fraction, path }),
      onFileError: (index, message) => send(CH.evtCopyError, { index, message }),
      onFileDone: (r) => {
        const backend = r.kind === "video" ? host.backends.video : host.backends.photo;
        reports.push(
          backend
            .extractThumbnail(r.outputPath)
            .catch(() => "")
            .then((thumb) => send(CH.evtCopyDone, { index: r.index, path: r.outputPath, thumb }))
        );
      },
    });
    await Promise.allSettled(reports);
    send(CH.evtBatchDone, { passed: results.length, total: count });
  } catch (err) {
    await Promise.allSettled(reports);
    send(CH.evtError, { message: err instanceof Error ? err.message : String(err) });
  }
}
