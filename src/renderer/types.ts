import type { CopyOptions, MediaInfo } from "../core/types";

export type CopyStatus = "pending" | "rendering" | "done" | "error";

export interface UiCopy {
  index: number;
  /** The source's name, numbered when it has several copies. */
  name: string;
  /** The new file's own name, a random key; absent until its render has begun
   *  and for a copy that failed. */
  file?: string;
  status: CopyStatus;
  fraction?: number;
  thumb?: string;
  verify?: { minDistance: number; passed: boolean };
  error?: string;
}

export interface StartRequest {
  input: string;
  opts: CopyOptions;
  count: number;
  outDir: string;
}

export type { CopyOptions, MediaInfo };
