import { assertWhole, fetchUpdateText, obtainInstaller, type UpdateFetch } from "../src/node/update/download";
import type { UpdateInstaller } from "../src/node/update/installer";
import { InPlaceRefused } from "../src/node/update/macInstall";
import { UPDATE_URLS, compareVersions, readUpdate, runsOn, type UpdateOffer, type UpdatePlatform } from "../src/node/update/manifest";
import { UpdateError } from "../src/node/update/problem";
import type { BatchSlot } from "./batchSlot";
import type { UpdateState } from "./ipc";

export interface UpdaterDeps {
  currentVersion: string;
  platform: UpdatePlatform;
  /** The version of macOS or Windows, in numbers. */
  systemVersion: string;
  /** Where downloads are kept, a folder of the app's own. */
  updatesDir: string;
  fetch: UpdateFetch;
  batch: Pick<BatchSlot, "busy" | "idle" | "close">;
  installer: UpdateInstaller;
  /** Opens the image for the user when the app may not replace itself. */
  openFile(path: string): Promise<void>;
  send(state: UpdateState): void;
  /** Why an update did not happen, in English. */
  log(line: string): void;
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
  /** The press on Update: the only thing that downloads or installs. Pressed
   *  again when all is ready, it restarts. */
  install(): Promise<void>;
  /** Hides the offer until the next start, and stops what has not got to the installing yet. */
  later(): void;
  /** Whether the window has files in a list. Taken at its word, since all it
   *  decides is whether to ask before the restart. */
  setListOpen(open: boolean): void;
  /** For the quit: stops a download and waits until its file is gone. */
  close(): Promise<void>;
}

/**
 * The app's own update, from the check to the quit. Kept free of Electron so it
 * can be tested. A batch that the user starts meanwhile is never cut short, and
 * files in the list are never dropped without asking: the new version is
 * prepared, and checked, only when it can be put in place at once, and prepared
 * anew if something has come in between.
 */
export function createUpdater(deps: UpdaterDeps): Updater {
  let state: UpdateState = { kind: "none" };
  let offered: UpdateOffer | null = null;
  let listOpen = false;
  let putOff = false;
  /** The new version is in place and the app is going: nothing starts any more. */
  let leaving = false;
  let job: { abort: AbortController; restart: () => void; done: Promise<void> } | null = null;

  function set(next: UpdateState): void {
    state = next;
    deps.send(next);
  }

  /**
   * What there is for this computer; null when nothing is newer, or not any more.
   * Both addresses are asked and the newest version signed by us wins, so an old
   * copy kept on the way to one of them cannot hide a newer one. «Not any more»
   * needs both: one that is gone and one that is down tell nothing.
   */
  async function readStore(signal?: AbortSignal): Promise<UpdateOffer | null> {
    const answers = await Promise.allSettled(UPDATE_URLS.map(async (url) => {
      const text = await fetchUpdateText(deps.fetch, url, signal);
      return text === null ? "gone" : readUpdate(text, deps.currentVersion, deps.platform, deps.publicKey);
    }));
    const values = answers.flatMap((a) => (a.status === "fulfilled" ? [a.value] : []));
    const [newest] = values.filter((v) => v !== null && v !== "gone").sort((a, b) => compareVersions(b.version, a.version));
    if (newest !== undefined) return runsOn(newest.asset, deps.systemVersion) ? newest : null;
    if (values.includes(null) || values.length === answers.length) return null;
    throw answers.find((a) => a.status === "rejected")?.reason;
  }

  const installsItself = (chosen: UpdateOffer): boolean =>
    chosen.selfUpdateFrom === undefined || compareVersions(deps.currentVersion, chosen.selfUpdateFrom) >= 0;

  function offer(found: UpdateOffer | null): void {
    offered = found !== null && installsItself(found) ? found : null;
    if (found !== null) set({ kind: offered ? "available" : "onSite", version: found.version });
    else if (state.kind !== "none") set({ kind: "none" });
  }

  async function untilIdle(version: string, signal: AbortSignal, stop: Promise<void>): Promise<void> {
    if (signal.aborted || !deps.batch.busy()) return;
    set({ kind: "waiting", version });
    await Promise.race([deps.batch.idle(), stop]);
  }

  /** The offer may be hours old, and an installer leaves the store when a newer
   *  one is out or a version is taken back. Only a store that cannot be reached
   *  leaves the old offer standing; its file is checked against it anyway. */
  async function readAgain(first: UpdateOffer, signal: AbortSignal): Promise<UpdateOffer | null> {
    try {
      return await readStore(signal);
    } catch (err) {
      if (err instanceof UpdateError && err.problem === "network") return first;
      throw new UpdateError("network", `update.json: ${String(err)}`); // a hotel's sign-in page, say
    }
  }

  async function run(first: UpdateOffer, signal: AbortSignal, restart: Promise<void>): Promise<void> {
    let chosen = first;
    let file: string | null = null;
    const stopped = () => signal.aborted;
    const stop = new Promise<void>((resolve) => signal.addEventListener("abort", () => resolve(), { once: true }));
    try {
      await untilIdle(chosen.version, signal, stop);
      if (stopped()) return;
      set({ kind: "downloading", version: chosen.version, percent: 0 });
      const now = await readAgain(first, signal);
      if (stopped()) return;
      if (now === null || !installsItself(now)) return offer(now);
      chosen = offered = now;
      const { version, asset } = chosen;

      let shown = -1;
      const showPercent = (percent: number) => {
        if (percent === shown || stopped()) return;
        shown = percent;
        set({ kind: "downloading", version, percent });
      };
      file = await obtainInstaller({
        fetch: deps.fetch, offer: chosen, platform: deps.platform, updatesDir: deps.updatesDir, signal,
        onProgress: (fraction) => showPercent(Math.floor(fraction * 100)),
      });

      let confirmed = false;
      for (;;) {
        await untilIdle(version, signal, stop);
        if (stopped()) return;
        if (listOpen && !confirmed) {
          set({ kind: "ready", version });
          await Promise.race([restart, stop]);
          confirmed = true;
          continue; // a batch may have started before the press
        }
        set({ kind: "installing", version });
        const prepared = await deps.installer.prepare(file, version, signal, asset);
        if (!stopped() && !deps.batch.busy() && (confirmed || !listOpen)) {
          // From the check inside `prepare` to the quit nothing else is waited for.
          prepared.commit();
          leaving = true;
          void deps.batch.close(); // it refuses new batches from now on
          return deps.quit();
        }
        await prepared.discard();
      }
    } catch (err) {
      if (stopped()) return;
      deps.log(`update to ${chosen.version}: ${String(err)}`);
      let problem: unknown = err;
      if (err instanceof InPlaceRefused && file !== null) {
        try {
          await assertWhole(file, chosen.asset);
          await deps.openFile(file);
          if (!stopped()) set({ kind: "manual", version: chosen.version });
          return;
        } catch (failed) {
          deps.log(`by hand: ${String(failed)}`);
          problem = failed;
        }
      }
      if (!stopped()) set({ kind: "failed", version: chosen.version, problem: problem instanceof UpdateError ? problem.problem : "install" });
    }
  }

  return {
    state: () => state,

    async check() {
      // Not over a running update, nor over what one has ended with.
      const quiet = () => putOff || leaving || job !== null || state.kind === "failed" || state.kind === "manual";
      if (quiet()) return;
      const found = await readStore().catch(() => undefined);
      if (found !== undefined && !quiet()) offer(found);
    },

    async install() {
      if (state.kind === "ready") return job?.restart();
      if (job !== null || offered === null || putOff || leaving) return;
      const abort = new AbortController();
      const restart = Promise.withResolvers<void>();
      const done = run(offered, abort.signal, restart.promise).finally(() => { job = null; });
      job = { abort, restart: restart.resolve, done };
      await done;
    },

    later() {
      if (state.kind === "installing") return; // too late to stop
      putOff = true;
      job?.abort.abort();
      set({ kind: "none" });
    },

    setListOpen(open) {
      listOpen = open;
    },

    async close() {
      putOff = true;
      job?.abort.abort();
      await job?.done;
    },
  };
}
