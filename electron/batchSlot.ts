/**
 * The one batch the host runs at a time. A new batch aborts the one before it
 * and waits for it to settle before it starts, so there is never a batch that
 * Stop cannot reach, and a stopped batch's last events cannot interleave with
 * the next batch's. Kept free of Electron so it can be tested.
 */
export interface BatchSlot {
  /** Resolves when the task has settled, or at once if a newer batch replaced
   *  this one before it could start. */
  run(task: (signal: AbortSignal) => Promise<void>): Promise<void>;
  /** Aborts the running batch, if any. */
  stop(): void;
  /** Whether a batch is running, or still winding down. */
  busy(): boolean;
  /** Resolves when no batch runs any more; at once if none does. */
  idle(): Promise<void>;
  /** Aborts the running batch, waits for it to settle, and refuses new ones. */
  close(): Promise<void>;
}

/** How long a batch is given to wind down after it was aborted. Aborting kills
 *  the ffmpeg children at once and the cleanup is a few file removals, so a
 *  healthy batch is settled in well under a second. What can outlast that is a
 *  read stuck on a dead network disk, which no signal reaches; after this long
 *  the next batch starts anyway, since the late events of the old one carry its
 *  id and are ignored. Kept under the quit's own limit (`will-quit`, 8 s) so the
 *  work that follows the batch there still gets its turn. */
export const BATCH_SETTLE_TIMEOUT_MS = 4000;

/** `onAbort` runs each time a batch is aborted, by `stop` or by a newer batch:
 *  the host kills the ffmpeg children there, which no signal reaches. */
export function createBatchSlot(
  onAbort?: () => void,
  opts: { settleTimeoutMs?: number } = {}
): BatchSlot {
  const settleTimeoutMs = opts.settleTimeoutMs ?? BATCH_SETTLE_TIMEOUT_MS;
  let current: { controller: AbortController; settled: Promise<void>; done: boolean } | null = null;
  let closed = false;

  /** Waits for a batch to settle, but no longer than the bound. */
  async function settledWithinBound(settled: Promise<void> | undefined): Promise<void> {
    if (settled === undefined) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const limit = new Promise<void>((resolve) => { timer = setTimeout(resolve, settleTimeoutMs); });
    try {
      await Promise.race([settled, limit]);
    } finally {
      clearTimeout(timer);
    }
  }

  function abortCurrent(): void {
    if (current === null || current.controller.signal.aborted) return;
    current.controller.abort();
    onAbort?.();
  }

  const busy = (): boolean => current !== null && !current.done;

  return {
    async run(task) {
      if (closed) return;
      const previous = current;
      abortCurrent();
      const controller = new AbortController();
      const mine = Promise.withResolvers<void>();
      const batch = { controller, settled: mine.promise, done: false };
      current = batch;
      try {
        await settledWithinBound(previous?.settled);
        // Replaced while waiting: the newer batch is the one the user wants.
        // Closed while waiting: the app is going.
        if (closed || controller.signal.aborted) return;
        await task(controller.signal);
      } finally {
        batch.done = true;
        mine.resolve();
      }
    },
    stop: abortCurrent,
    busy,
    async idle() {
      // Asked again each time: another batch may have taken over meanwhile.
      while (busy()) await current?.settled;
    },
    async close() {
      closed = true;
      abortCurrent();
      await settledWithinBound(current?.settled);
    },
  };
}
