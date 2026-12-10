import type { MediaInfo, MetaOptions, StartOptions } from "../src/core/types";

export type { MetaOptions };

/** What the cover dialog hands the renderer: the path the batch will send
 *  back as `coverPath`, and a thumbnail (a data URL) to show beside its name. */
export interface CoverPick {
  path: string;
  thumb: string;
}

/** A metadata-only batch: every input is rendered once, 1:1, into `outDir`. */
export interface MetaStartRequest {
  inputs: string[];
  opts: MetaOptions;
  outDir: string;
}

export const CH = {
  pickFile: "pick-file",
  pickFiles: "pick-files",
  pickCover: "pick-cover",
  probe: "probe",
  posterFrame: "poster-frame",
  chooseOutDir: "choose-out-dir",
  start: "start",
  startMeta: "start-meta",
  cancel: "cancel",
  openFile: "open-file",
  reveal: "reveal-in-folder",
  // events (main -> renderer):
  evtProgress: "evt:batch-progress",
  evtCopyDone: "evt:copy-done",
  evtCopyError: "evt:copy-error",
  evtPostPass: "evt:post-pass",
  evtBatchDone: "evt:batch-done",
  evtError: "evt:error",
} as const;

export interface Api {
  pickFile(): Promise<string | null>;
  /** The multi-select open dialog of a metadata batch. Empty when cancelled. */
  pickFiles(): Promise<string[]>;
  /** An image-only open dialog for the photo first frame. Null when cancelled
   *  — or when the chosen file is not a still the app can open, in which case
   *  the main process has already said why through `onError`. */
  pickCover(): Promise<CoverPick | null>;
  /** Resolve the absolute path of a dropped File (Electron webUtils). */
  getDroppedPath(file: File): string;
  /** Null when the file could not be identified: the main process has already
   *  reported the reason through `onError`, unwrapped. */
  probe(path: string): Promise<MediaInfo | null>;
  /** A frame of the video as a data URL, for the distortion preview. Null for
   *  a still or an unreadable file: the preview is a nicety, so a failure
   *  never surfaces as a dialog. */
  posterFrame(path: string): Promise<string | null>;
  chooseOutDir(): Promise<string | null>;
  start(req: { input: string; opts: StartOptions; count: number; outDir: string }): Promise<void>;
  /**
   * Renders every input once with new metadata and nothing else changed.
   * Reported through the same events as `start`: progress and copy-done per
   * file (`index` is the file's position in `inputs`, `verify` is absent —
   * there is nothing to measure), copy-error for a file that failed while the
   * rest go on, then batch-done with `passed` = files written. A failure of
   * the batch as a whole (no output folder, say) arrives on `onError`.
   */
  startMeta(req: MetaStartRequest): Promise<void>;
  cancel(): Promise<void>;
  openFile(path: string): Promise<void>;
  revealInFolder(path: string): Promise<void>;
  onBatchProgress(cb: (p: { index: number; count: number; fraction: number }) => void): void;
  /** Fires again for a copy the inter-copy post-pass regenerated. `verify` is
   *  absent for a file of a metadata batch. */
  onCopyDone(cb: (c: { index: number; path: string; thumb: string; verify?: { minDistance: number; passed: boolean } }) => void): void;
  /** One file of a metadata batch failed; the others carry on. */
  onCopyError(cb: (e: { index: number; message: string }) => void): void;
  /** The inter-copy check after the last copy: `done` of `total` settled. */
  onPostPass(cb: (p: { done: number; total: number }) => void): void;
  onBatchDone(cb: (s: { passed: number; total: number }) => void): void;
  onError(cb: (e: { message: string }) => void): void;
}
