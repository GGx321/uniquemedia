/** Why an update did not happen, as a code the window maps to its own words.
 *  The message stays English, for the logs. */
export type UpdateProblem =
  /** The download did not arrive: no network, the file is gone, a stall. */
  | "network"
  /** What arrived is not what was signed, or not the app it claims to be. */
  | "damaged"
  | "space"
  /** The new version needs a newer macOS than this one. */
  | "system"
  | "install";

export class UpdateError extends Error {
  constructor(readonly problem: UpdateProblem, message: string) {
    super(message);
    this.name = "UpdateError";
  }
}

/** The system's own code of a failed call (`ENOSPC`, `EPERM`), if it has one. */
export function systemCode(err: unknown): string | undefined {
  return typeof err === "object" && err !== null && "code" in err && typeof err.code === "string" ? err.code : undefined;
}
