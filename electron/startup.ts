/** The parts of Electron's `app` and `BrowserWindow` this needs. */
export interface AppLike {
  isPackaged: boolean;
  requestSingleInstanceLock(): boolean;
  on(event: "second-instance", listener: () => void): unknown;
  exit(code: number): void;
}
export interface WindowLike {
  isDestroyed(): boolean;
  isMinimized(): boolean;
  restore(): void;
  show(): void;
  focus(): void;
}

/**
 * One running app per user: two would share the downloads folder, where the
 * second start's cleaning takes away what the first is downloading, and on
 * Windows the installer ends every process of the app's folder, a batch in the
 * other window included. Returns false in the second one, which has to do
 * nothing more: the first shows its window instead.
 *
 * The lock lasts as long as the process. The new version that an update starts
 * cannot run into the old one's: on macOS it is opened only once that process
 * has ended (`relaunchAfterExit`), on Windows the installer ends it first.
 */
export function keepFirstInstance(app: AppLike, getWindow: () => WindowLike | null): boolean {
  // In development it shares its data folder, and so the lock, with the installed app.
  if (!app.isPackaged) return true;
  if (!app.requestSingleInstanceLock()) {
    app.exit(0);
    return false;
  }
  app.on("second-instance", () => {
    const win = getWindow();
    if (win === null || win.isDestroyed()) return;
    if (win.isMinimized()) win.restore();
    win.show();
    win.focus();
  });
  return true;
}

/** The address electron-vite serves the window from in development. A packaged
 *  app does not look: whoever sets a variable would put a page of their own in
 *  front of the bridge to the host. */
export function devServerUrl(app: { isPackaged: boolean }, env: Record<string, string | undefined>): string | undefined {
  return app.isPackaged ? undefined : env.ELECTRON_RENDERER_URL;
}
