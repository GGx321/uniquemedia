/**
 * The oldest systems the app starts on, which is Electron's doing: every update.json carries them, so that nobody is
 * offered a version that would not open any more.
 *
 * A new major of Electron is where they change. `electronMajor` is the one they were looked up for; with another one in
 * package.json nothing is built or published until somebody has looked again (its README, «Platform support»).
 * scripts/checkPackagedApp.ts also compares `mac` with the app that was built.
 */
export const MIN_SYSTEM = { electronMajor: 43, mac: "12.0", win: "10.0" };

/** `electronRange` is the version of Electron in package.json. */
export function minSystem(electronRange: string | undefined): { mac: string; win: string } {
  const major = Number(/^[\^~]?(\d+)\./.exec(electronRange ?? "")?.[1]);
  if (major !== MIN_SYSTEM.electronMajor) {
    throw new Error(`scripts/landing/minSystem.ts was written for Electron ${MIN_SYSTEM.electronMajor}, package.json has ${electronRange}: look up its minimum macOS and Windows`);
  }
  return { mac: MIN_SYSTEM.mac, win: MIN_SYSTEM.win };
}
