import { fetchUpdateText, obtainInstaller, type UpdateFetch } from "../src/node/update/download";
import type { PreparedUpdate, UpdateInstaller } from "../src/node/update/installer";
import { InPlaceRefused } from "../src/node/update/macInstall";
import { readUpdate, type UpdateManifest, type UpdatePlatform } from "../src/node/update/manifest";
import { UpdateError } from "../src/node/update/problem";
import type { BatchSlot } from "./batchSlot";
import type { UpdateState } from "./ipc";

export interface UpdaterDeps {
  currentVersion: string;
  platform: UpdatePlatform;
  /** Where downloads are kept, a folder of the app's own. */
  updatesDir: string;
  fetch: UpdateFetch;
  batch: Pick<BatchSlot, "busy" | "idle">;
  installer: UpdateInstaller;
  /** Opens the image for the user when the app may not replace itself. */
  openFile(path: string): Promise<void>;
  send(state: UpdateState): void;
  /** The app's ordinary quit, with all its tasks. */
  quit(): void;
  /** For the tests; the app leaves it out and gets the key it carries. */
  publicKey?: string;
}

export interface Updater {
  /** For a window that opens after the check has answered. */
  state(): UpdateState;
  /** Looks for a newer version. Silent unless it finds one. */
  check(): Promise<void>;
  /** The press on Update: the only thing that downloads or installs. */
  install(): Promise<void>;
  /** Hides the offer until the next start, and stops what has not got to the installing yet. */
  later(): void;
  /** For the quit: stops a download and waits until its file is gone. */
  close(): Promise<void>;
}

/**
 * The app's own update, from the check to the quit. Kept free of Electron so it
 * can be tested. Between the press and the quit it waits for the batch three
 * times: one that the user starts during the download, or while the new version
 * is being prepared, is never cut short by the restart.
 */
export function createUpdater(deps: UpdaterDeps): Updater {
  let state: UpdateState = { kind: "none" };
  let offered: UpdateManifest | null = null;
  let putOff = false;
  /** The new version is in place and the app is going: nothing starts any more. */
  let leaving = false;
  let job: { abort: AbortController; done: Promise<void> } | null = null;

  function set(next: UpdateState): void {
    state = next;
    deps.send(next);
  }

  const readStore = async (): Promise<UpdateManifest | null> =>
    readUpdate(await fetchUpdateText(deps.fetch), deps.currentVersion, deps.publicKey);

  async function untilIdle(version: string, signal: AbortSignal): Promise<void> {
    if (!deps.batch.busy()) return;
    set({ kind: "waiting", version });
    const stopped = new Promise<void>((resolve) => signal.addEventListener("abort", () => resolve(), { once: true }));
    await Promise.race([deps.batch.idle(), stopped]);
  }

  async function run(first: UpdateManifest, signal: AbortSignal): Promise<void> {
    let manifest = first;
    let file: string | null = null;
    let prepared: PreparedUpdate | null = null;
    const stopped = () => signal.aborted;
    try {
      await untilIdle(manifest.version, signal);
      if (stopped()) return;
      set({ kind: "downloading", version: manifest.version, percent: 0 });
      // The offer may be hours old, and an installer is deleted from the store
      // once a newer one is out. Unreachable: the one in hand is still good.
      manifest = (await readStore().catch(() => null)) ?? manifest;
      if (stopped()) return;
      offered = manifest;
      const { version } = manifest;

      let shown = -1;
      const showPercent = (percent: number) => {
        if (percent === shown || stopped()) return;
        shown = percent;
        set({ kind: "downloading", version, percent });
      };
      file = await obtainInstaller({
        fetch: deps.fetch, manifest, platform: deps.platform, updatesDir: deps.updatesDir, signal,
        onProgress: (fraction) => showPercent(Math.floor(fraction * 100)),
      });

      await untilIdle(version, signal);
      if (stopped()) return;
      set({ kind: "installing", version });
      prepared = await deps.installer.prepare(file, version, signal);
      await untilIdle(version, signal);
      if (stopped()) return await prepared.discard();

      // From here to the quit nothing is awaited, so no batch can start in between.
      set({ kind: "installing", version });
      prepared.commit();
      leaving = true;
      deps.quit();
    } catch (err) {
      if (stopped()) return;
      console.error(`update to ${manifest.version}:`, err);
      if (err instanceof InPlaceRefused && file !== null) {
        const opened = await deps.openFile(file).then(() => true, () => false);
        if (!stopped()) set(opened ? { kind: "manual", version: manifest.version } : { kind: "failed", version: manifest.version, problem: "install" });
        return;
      }
      set({ kind: "failed", version: manifest.version, problem: err instanceof UpdateError ? err.problem : "install" });
    }
  }

  return {
    state: () => state,

    async check() {
      // Not over a running update, nor over what one has ended with.
      const quiet = () => putOff || leaving || job !== null || state.kind === "failed" || state.kind === "manual";
      if (quiet()) return;
      const found = await readStore().catch(() => undefined);
      if (found === undefined || quiet()) return;
      offered = found;
      if (found !== null) set({ kind: "available", version: found.version });
      else if (state.kind !== "none") set({ kind: "none" });
    },

    async install() {
      if (job !== null || offered === null || putOff || leaving) return;
      const abort = new AbortController();
      const done = run(offered, abort.signal).finally(() => { job = null; });
      job = { abort, done };
      await done;
    },

    later() {
      if (state.kind === "installing") return; // too late to stop
      putOff = true;
      job?.abort.abort();
      set({ kind: "none" });
    },

    async close() {
      putOff = true;
      job?.abort.abort();
      await job?.done;
    },
  };
}
