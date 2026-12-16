/**
 * The `will-quit` handler that waits for work before the app goes. Electron
 * runs these handlers synchronously: an async one returns at once and the app
 * exits under it, so a child killed or a folder removed there may never happen.
 * The way to wait is to hold the quit back with `event.preventDefault()`, do the
 * work, and ask to quit again; that second quit emits `will-quit` once more, and
 * this time it is let through.
 *
 * A task that fails is ignored, and one that never finishes holds the quit for
 * `timeoutMs` at most: leaving the app unclosable is worse than a leftover file.
 */
export function createWillQuit(opts: {
  tasks: (() => Promise<unknown>)[];
  quit: () => void;
  timeoutMs: number;
}): (event: { preventDefault(): void }) => void {
  let started = false;
  return (event) => {
    if (started) return;
    started = true;
    event.preventDefault();
    const work = Promise.allSettled(opts.tasks.map((task) => task()));
    const limit = new Promise<void>((resolve) => setTimeout(resolve, opts.timeoutMs).unref?.());
    void Promise.race([work, limit]).finally(opts.quit);
  };
}

/**
 * What the quit has to close. The tasks start together, so the one that has an
 * order inside it is one task: a batch uses exiftool, so it is closed (stopped,
 * its unfinished files removed) before exiftool is ended, or its last copies
 * would lose their metadata step to a dead process.
 */
export function createQuitTasks(parts: {
  previews: { close(): Promise<void> };
  batch: { close(): Promise<void> };
  exiftool: { end(): Promise<unknown> };
  update: { close(): Promise<void> };
}): (() => Promise<unknown>)[] {
  return [
    () => parts.previews.close(),
    () => parts.update.close(),
    async () => {
      await parts.batch.close();
      await parts.exiftool.end();
    },
  ];
}
