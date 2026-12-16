import { assertWhole } from "./download";
import { InPlaceRefused, bundleOf, relaunchAfterExit, stageMacUpdate, swapMacUpdate } from "./macInstall";
import type { UpdateAsset } from "./manifest";
import { removeApp } from "./tools";
import { canInstallSilently, startWinInstaller, winInstallerArgs } from "./winInstall";

/** The last part of an update, for one system. */
export interface UpdateInstaller {
  /** Everything that takes time or can be refused; the running app stays as it
   *  is. Throws `InPlaceRefused` when the user has to do it by hand. The file is
   *  checked again in here, so what comes back has to be committed at once or
   *  discarded: kept for later, it would be open to a swap like the file was. */
  prepare(file: string, version: string, signal: AbortSignal, asset: UpdateAsset): Promise<PreparedUpdate>;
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
    async prepare(file, version, signal, asset) {
      const bundle = bundleOf(opts.exePath);
      if (bundle === null) throw new InPlaceRefused(`${opts.exePath} is not in an app that can be replaced`);
      await opts.beforeSwap(); // first: nothing may come between the checked copy and the swap
      const staged = await stageMacUpdate({ dmg: file, asset, version, bundle, signal });
      return {
        commit() {
          swapMacUpdate(bundle, staged);
          relaunchAfterExit(opts.pid, bundle, opts.opener);
        },
        discard: () => removeApp(staged).catch(() => {}),
      };
    },
  };
}

/** The installer does the replacing itself, after the app has gone. */
export function winInstaller(opts: { exePath: string }): UpdateInstaller {
  return {
    async prepare(file, _version, _signal, asset) {
      const args = winInstallerArgs(await canInstallSilently(opts.exePath));
      await assertWhole(file, asset); // last, so that only the start itself follows it
      return { commit: () => startWinInstaller(file, args), discard: async () => {} };
    },
  };
}
