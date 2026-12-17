import type { Lang } from "../src/i18n";
import type { MediaInfo, MetaOptions, PictureBox, StartOptions, TextRequest } from "../src/core/types";
import type { UpdateProblem } from "../src/node/update/problem";

export type { MetaOptions };

/** What the cover dialog hands the renderer: the path the batch will send
 *  back as `coverPath`, and a thumbnail (a data URL) to show beside its name. */
export interface CoverPick {
  path: string;
  thumb: string;
}

/** What the banner dialog hands the renderer: the file, already recognised as
 *  one the render can lay over footage, and what the panel shows about it. */
export interface BannerPick {
  path: string;
  durationSec: number;
  width: number;
  height: number;
  /** False for a silent banner: its volume then changes nothing. */
  hasAudio: boolean;
  /** The visible card inside the banner's picture; the whole picture when the
   *  file has no backdrop to take away. */
  box: PictureBox;
}

/** One file of the main mode's list, as far as it could be read. Exactly one
 *  of the two is null. */
export interface FileInfo {
  path: string;
  info: MediaInfo | null;
  /** Why it cannot be used, ready to show. */
  error: string | null;
}

/** What tells one batch from the next. The renderer makes it, sends it with
 *  the start request, and the host puts it into every event of that batch: the
 *  last events of a stopped batch arrive while the next one runs, and only the
 *  id says whose they are. */
export interface BatchIdentity {
  batchId: string;
}

/** A batch of the main mode: `copies` copies of every input into `outDir`. */
export interface UniqueStartRequest extends BatchIdentity {
  inputs: string[];
  opts: StartOptions;
  /** Captions over every video, as pictures. The host writes them to files for
   *  the batch and puts them into the options; photos ignore them. */
  texts?: TextRequest[];
  copies: number;
  outDir: string;
}

/** A small clip the live preview plays instead of the file itself: H.264/AAC
 *  MP4 for footage, VP9 WebM with alpha for a banner (its backdrop is already
 *  removed). `durationSec` is the original file's. */
export interface PreviewClip {
  bytes: Uint8Array;
  width: number;
  height: number;
  durationSec: number;
  hasAudio: boolean;
}

/** A preview that could not be made says why instead; it is shown in the
 *  player's place, never as an app error: the batch does not depend on it. */
export type PreviewResult = PreviewClip | { error: string };

/** A metadata-only batch: every input is rendered once, 1:1, into `outDir`. */
export interface MetaStartRequest extends BatchIdentity {
  inputs: string[];
  opts: MetaOptions;
  outDir: string;
}

/** Where the update of the app itself stands. A state with codes, never a
 *  sentence: the strip says it in the window's language of the moment. */
export type UpdateState =
  /** Nothing to show: no newer version, not looked yet, or put off with Later. */
  | { kind: "none" }
  | { kind: "available"; version: string }
  /** Newer, but this version cannot install it by itself: the site has it. */
  | { kind: "onSite"; version: string }
  /** Pressed while a batch runs: it goes on by itself when the batch is done. */
  | { kind: "waiting"; version: string }
  | { kind: "downloading"; version: string; percent: number }
  /** Downloaded, but files are in the list and a restart drops them: it takes one more press. */
  | { kind: "ready"; version: string }
  | { kind: "installing"; version: string }
  /** macOS would not let the app replace itself: the image is open, the rest is by hand. */
  | { kind: "manual"; version: string }
  /** The old version goes on working, and the update can be asked for again. */
  | { kind: "failed"; version: string; problem: UpdateProblem };

export const CH = {
  setLang: "set-lang",
  pickFiles: "pick-files",
  pickCover: "pick-cover",
  pickBanner: "pick-banner",
  inspectFiles: "inspect-files",
  previewSource: "preview-source",
  previewBanner: "preview-banner",
  previewCancel: "preview-cancel",
  previewBackgrounds: "preview-backgrounds",
  posterFrame: "poster-frame",
  chooseOutDir: "choose-out-dir",
  start: "start",
  startMeta: "start-meta",
  cancel: "cancel",
  openFile: "open-file",
  reveal: "reveal-in-folder",
  updateState: "update-state",
  updateInstall: "update-install",
  updateLater: "update-later",
  listOpen: "list-open",
  openSite: "open-site",
  // events (main -> renderer):
  evtProgress: "evt:batch-progress",
  evtCopyDone: "evt:copy-done",
  evtCopyError: "evt:copy-error",
  evtPostPass: "evt:post-pass",
  evtBatchDone: "evt:batch-done",
  evtError: "evt:error",
  evtUpdate: "evt:update",
} as const;

export interface Api {
  /** Tells the host which language the window speaks, on start and on every
   *  switch: what the host says from then on (refusals, reasons, dialog
   *  filters) is in it. The window keeps the choice, the host never does. */
  setLang(lang: Lang): Promise<void>;
  /** The multi-select open dialog of either mode. Empty when cancelled. */
  pickFiles(): Promise<string[]>;
  /** An image-only open dialog for the photo first frame. Null when cancelled
   *  — or when the chosen file is not a still the app can open, in which case
   *  the main process has already said why through `onError`. */
  pickCover(): Promise<CoverPick | null>;
  /** Resolve the absolute path of a dropped File (Electron webUtils). */
  getDroppedPath(file: File): string;
  /** A video-only open dialog for the banner. Same contract as `pickCover`:
   *  null when cancelled, or refused with the reason through `onError`. */
  pickBanner(): Promise<BannerPick | null>;
  /** Reads what every file is, in the order asked. A file that cannot be used
   *  carries its reason in its own entry; nothing arrives on `onError`. */
  inspectFiles(paths: string[]): Promise<FileInfo[]>;
  /** The footage for the live preview. A newer call stops the one before it,
   *  which then resolves to an error nobody is waiting for. */
  previewSource(path: string): Promise<PreviewResult>;
  /** The banner for the live preview, same contract. */
  previewBanner(path: string): Promise<PreviewResult>;
  /** The renderer no longer wants the clip of this kind that is being
   *  prepared (the video left the list): its ffmpeg is stopped at once. */
  previewCancel(kind: "source" | "banner"): Promise<void>;
  /** File names of the frame-mode backgrounds; the renderer serves them itself
   *  from `./frame-backgrounds/<name>`. */
  previewBackgrounds(): Promise<string[]>;
  /** A frame of the video as a data URL, for the distortion preview. Null for
   *  a still or an unreadable file: the preview is a nicety, so a failure
   *  never surfaces as a dialog. */
  posterFrame(path: string): Promise<string | null>;
  chooseOutDir(): Promise<string | null>;
  /**
   * Renders `copies` copies of every input. Events: progress, copy-done and
   * copy-error carry a flat `index` = file position * copies + copy number
   * (from 0), and `count` = files * copies. A file that fails, or that the
   * banner does not fit, gets a copy-error for each of its copies while the
   * rest go on. `verify` is absent when «Уникализация» is off. batch-done's
   * `passed` counts the copies written.
   */
  start(req: UniqueStartRequest): Promise<void>;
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
  /** Where the app's own update stands now; what comes later is on `onUpdateState`. */
  updateState(): Promise<UpdateState>;
  /** The press on Update, on trying again and on restarting now. Nothing is downloaded before it. */
  updateInstall(): Promise<void>;
  /** Hides the strip until the next start; stops a download that is under way. */
  updateLater(): Promise<void>;
  /** Tells the host whether files are in a list, on start and on every change:
   *  an update then asks before it restarts the app. Nothing else depends on it. */
  setListOpen(open: boolean): Promise<void>;
  /** The public site in the browser, where the installers can be had by hand. */
  openSite(): Promise<void>;
  /** `path` is the file the copy is being written to; it is there to be named,
   *  not opened, until `onCopyDone`. */
  onBatchProgress(cb: (p: BatchIdentity & { index: number; count: number; fraction: number; path?: string }) => void): void;
  /** Fires again for a copy the inter-copy post-pass regenerated. `verify` is
   *  absent when nothing was measured: a metadata batch, or «Уникализация» off. */
  onCopyDone(cb: (c: BatchIdentity & { index: number; path: string; thumb: string; verify?: { minDistance: number; passed: boolean } }) => void): void;
  /** One file of a batch failed; the others carry on. */
  onCopyError(cb: (e: BatchIdentity & { index: number; message: string }) => void): void;
  /** The inter-copy check: `done` of `total` settled, summed over the files
   *  that have reached it. */
  onPostPass(cb: (p: BatchIdentity & { done: number; total: number }) => void): void;
  /** `warning` is a plain sentence about something that did not stop the batch
   *  but the user should know, such as copies that could not be compared. */
  onBatchDone(cb: (s: BatchIdentity & { passed: number; total: number; warning?: string }) => void): void;
  /** A failure of a batch carries its id and ends it. One without an id is not
   *  a batch's (a refused cover or banner): it is shown and ends nothing. */
  onError(cb: (e: { message: string; batchId?: string }) => void): void;
  onUpdateState(cb: (s: UpdateState) => void): void;
}
