/** Why a file cannot be used, as a code a host can map to its own words. The
 *  message stays English and carries the path, for the CLI and the logs. */
export type MediaFileProblem = "missing" | "denied" | "directory" | "unreadable" | "heif" | "no-media" | "no-video" | "no-image";

export class MediaFileError extends Error {
  constructor(readonly problem: MediaFileProblem, message: string) {
    super(message);
    this.name = "MediaFileError";
  }
}

/** The problem a failed `open`/`read` of a path means, by the system's own code. */
export function problemOfSystemError(err: unknown): MediaFileProblem {
  const code = typeof err === "object" && err !== null && "code" in err ? err.code : undefined;
  if (code === "ENOENT" || code === "ENOTDIR") return "missing";
  if (code === "EISDIR") return "directory";
  if (code === "EACCES" || code === "EPERM") return "denied";
  return "unreadable";
}
