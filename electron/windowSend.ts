/** The window as far as sending goes: the part of `BrowserWindow` this needs. */
export interface SendTarget {
  isDestroyed(): boolean;
  webContents: { isDestroyed(): boolean; send(channel: string, payload: unknown): void };
}

/**
 * Sends to the window of the moment (`getWindow`). A batch outlives its window
 * for a moment — the quit waits for it, and on macOS the red button closes the
 * window and leaves the app — and Electron throws «Object has been destroyed»
 * at a send to a gone window, which it shows as a modal error. So an event for
 * a window that is missing or destroyed is dropped: nobody is there to read it.
 */
export function createWindowSend(getWindow: () => SendTarget | null): (channel: string, payload: unknown) => void {
  return (channel, payload) => {
    const win = getWindow();
    if (win === null || win.isDestroyed() || win.webContents.isDestroyed()) return;
    win.webContents.send(channel, payload);
  };
}
