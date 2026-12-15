import type { IdentityMode, MediaInfo, Recipe } from "./types";
import type { DeviceProfile } from "./deviceProfile";

/**
 * Host-provided FFmpeg backend. core depends only on this interface so the same
 * engine runs under Electron (spawn), a Node server, or ffmpeg.wasm.
 */
export interface RenderExecutor<R = Recipe> {
  /** `signal` stops a read that hangs (a stuck network disk): Stop reaches it. */
  probe(input: string, signal?: AbortSignal): Promise<MediaInfo>;
  render(
    input: string,
    info: MediaInfo,
    recipe: R,
    output: string,
    onProgress?: (fraction: number) => void
  ): Promise<void>;
  /**
   * Returns `count` evenly-spaced frames as 64x64 grayscale buffers (4096 bytes
   * each). With `timesSec` the frames are read at exactly those seconds instead
   * (one per entry), for a copy whose length is not its footage's.
   */
  extractGrayFrames(input: string, count: number, timesSec?: number[], signal?: AbortSignal): Promise<Uint8Array[]>;
  /**
   * Gives an already-rendered file the identity the batch asked for. Called for
   * EVERY shipped render, whatever the mode: the executor alone knows what a
   * mode means for its medium (`engine` is a no-op for both today; `clean`
   * strips a JPEG's JFIF and comment but patches a MOV's sample entry), and a
   * pipeline that skipped "the mode that does nothing" would be deciding that
   * on the executor's behalf. `profile` is the device the copy would claim if
   * the mode asks for one; it is derived from the copy's slot, not the render.
   * `capcutMark` asks a video `iphone` copy to also carry a CapCut export mark;
   * stills ignore it.
   */
  applyIdentity?(output: string, identity: IdentityMode, profile: DeviceProfile, capcutMark: boolean): Promise<void>;
  /**
   * Moves a staged file over the path it was staged for. The inter-copy
   * post-pass renders a replacement copy to a sibling temp path and calls this
   * only once the replacement is verified and carries its identity, so a copy
   * the host has already shown as done is never half-overwritten — and never
   * the path `cancel` deletes, because the child that Stop kills is writing
   * the temp. Optional together with `discard`: a backend that has neither (a
   * test double) is rendered over in place, which is the pre-staging contract.
   */
  replace?(from: string, to: string): Promise<void>;
  /** Removes a staged file that will not ship — after an abort or a failed
   *  regeneration. Must tolerate a file that is already gone. */
  discard?(path: string): Promise<void>;
}
