import { rm } from "node:fs/promises";
import { InPlaceRefused, bundleOf, relaunchAfterExit, stageMacUpdate, swapMacUpdate } from "./macInstall";
import { canInstallSilently, startWinInstaller, winInstallerArgs } from "./winInstall";

/** The last part of an update, for one system. */
export interface UpdateInstaller {
  /** Everything that takes time or can be refused; the running app stays as it
   *  is. Throws `InPlaceRefused` when the user has to do it by hand. */
  prepare(file: string, version: string, signal: AbortSignal): Promise<PreparedUpdate>;
}

export interface PreparedUpdate {
  /** The point of no return, synchronous: the app has to quit right after it. */
  commit(): void;
  discard(): Promise<void>;
}

export function macInstaller(opts: {
  /** The running executable. */
  exePath: string;
  pid: number;
  /** Runs while the old files still have their names. Code that is read from
   *  the app only when it is needed must be loaded here: after the swap that
   *  path holds another version. */
  beforeSwap: () => Promise<unknown>;
  opener?: string;
}): UpdateInstaller {
  return {
    async prepare(file, version, signal) {
      const bundle = bundleOf(opts.exePath);
      if (bundle === null) throw new InPlaceRefused(`${opts.exePath} is not in an app that can be replaced`);
      const staged = await stageMacUpdate({ dmg: file, version, bundle, signal });
      await opts.beforeSwap();
      return {
        commit() {
          swapMacUpdate(bundle, staged);
          relaunchAfterExit(opts.pid, bundle, opts.opener);
        },
        discard: () => rm(staged, { recursive: true, force: true }),
      };
    },
  };
}

/** The installer does the replacing itself, after the app has gone. */
export function winInstaller(opts: { exePath: string }): UpdateInstaller {
  return {
    async prepare(file) {
      const args = winInstallerArgs(await canInstallSilently(opts.exePath));
      return { commit: () => startWinInstaller(file, args), discard: async () => {} };
    },
  };
}
