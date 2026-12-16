import { useEffect, useRef, useState } from "react";
import { api } from "./api";
import type { UiCopy } from "./types";
import type { PostPassPhase } from "./components/BatchProgress";
import type { AppMode } from "./components/ModeSwitch";
import { m } from "../i18n";
import { basename } from "./util";

function upsert(list: UiCopy[], item: UiCopy): UiCopy[] {
  const i = list.findIndex((c) => c.index === item.index);
  if (i === -1) return [...list, item].sort((a, b) => a.index - b.index);
  const next = list.slice();
  next[i] = { ...next[i], ...item };
  return next;
}

/**
 * The queue and the progress of whichever batch is running, for both modes:
 * a batch is started with every card already in place under its file's name,
 * and the host's events then move the cards along by their flat index.
 */
export function useBatch() {
  const [copies, setCopies] = useState<UiCopy[]>([]);
  const [running, setRunning] = useState(false);
  // The batch total; 0 hides the progress ring. The settled tally derives from the cards.
  const [count, setCount] = useState(0);
  // The inter-copy check that follows the last copy.
  const [postPass, setPostPass] = useState<PostPassPhase | null>(null);
  // Which mode the cards belong to: each mode shows only its own batch.
  const [queueMode, setQueueMode] = useState<AppMode>("uniq");
  const pathByIndex = useRef(new Map<number, string>());
  // Whether a batch is running as far as the screen is concerned. After Stop
  // the files already in ffmpeg still tick their progress; those ticks must
  // not bring back cards Stop removed.
  const live = useRef(false);
  // The names the running batch's cards were queued under, so a card an event
  // creates is named like the others.
  const names = useRef<string[]>([]);
  // The batch whose events the screen takes. It stays after Stop, because a
  // late copy-done of that batch still has a card to restore; only the next
  // `begin` replaces it, and then the old batch's events are strangers.
  const batchId = useRef("");
  // One plain sentence about something that did not stop the batch.
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    const fallbackName = (index: number): string => names.current[index] ?? m().copy.fallbackName(index + 1);
    const finish = () => {
      live.current = false;
      setRunning(false);
      setCount(0);
      setPostPass(null);
    };
    // A card keeps the name it was queued under, its source's: the file's own
    // is a random key and says nothing about where it came from.
    const mine = (e: { batchId?: string }) => e.batchId === batchId.current;
    api.onBatchProgress((p) => {
      if (!mine(p) || !live.current) return;
      setCopies((cs) =>
        upsert(cs, {
          index: p.index,
          name: cs.find((c) => c.index === p.index)?.name ?? fallbackName(p.index),
          ...(p.path ? { file: basename(p.path) } : {}),
          status: "rendering",
          fraction: p.fraction,
        })
      );
    });
    // Fires again for a copy the post-pass regenerated: the card went back to
    // "rendering" on that render's progress ticks and returns to "done" here.
    api.onCopyDone((c) => {
      if (!mine(c)) return;
      pathByIndex.current.set(c.index, c.path);
      setCopies((cs) => upsert(cs, {
        index: c.index,
        name: cs.find((x) => x.index === c.index)?.name ?? fallbackName(c.index),
        file: basename(c.path), status: "done",
        thumb: c.thumb, verify: c.verify,
      }));
    });
    // A file that failed, or that the banner does not fit; the rest go on.
    api.onCopyError((e) => {
      if (!mine(e)) return;
      setCopies((cs) => upsert(cs, {
        index: e.index,
        name: cs.find((c) => c.index === e.index)?.name ?? fallbackName(e.index),
        // What was being written is gone, so the card goes back to its source's name.
        file: undefined,
        status: "error",
        error: e.message,
      }));
    });
    api.onPostPass((p) => { if (mine(p)) setPostPass(p); });
    api.onBatchDone((s) => {
      if (!mine(s)) return;
      finish();
      setNotice(s.warning ?? null);
    });
    // The batch as a whole failed, so a card still waiting its turn never
    // gets one: it would read «В очереди» forever.
    api.onError((e) => {
      // No id: not a batch's (a refused cover or banner), so it is shown and
      // ends nothing. Another batch's id: a stopped batch's, nobody's now.
      if (e.batchId === undefined) return alert(e.message);
      if (!mine(e)) return;
      finish();
      setCopies((cs) => cs.filter((c) => c.status !== "pending"));
      alert(e.message);
    });
  }, []);

  /** Queues every card at once and marks the batch as running. Returns the id
   *  to start the batch under. */
  function begin(mode: AppMode, cardNames: string[]): string {
    const id = crypto.randomUUID();
    batchId.current = id;
    setNotice(null);
    pathByIndex.current.clear();
    names.current = cardNames;
    live.current = true;
    setQueueMode(mode);
    setCopies(cardNames.map((name, index): UiCopy => ({ index, name, status: "pending" })));
    setRunning(true);
    setCount(cardNames.length);
    setPostPass(null);
    return id;
  }

  function stop() {
    api.cancel();
    live.current = false;
    setRunning(false);
    setCount(0);
    setPostPass(null);
    // What was written stays, and so does what failed and why.
    setCopies((cs) => cs.filter((c) => c.status === "done" || c.status === "error"));
  }

  // By index: two files of a batch can have the same name in different folders.
  const open = (index: number) => {
    const p = pathByIndex.current.get(index);
    if (p) api.openFile(p);
  };
  const reveal = (index: number) => {
    const p = pathByIndex.current.get(index);
    if (p) api.revealInFolder(p);
  };

  // A failed file is settled too: it will not be tried again.
  const settled = copies.filter((c) => c.status === "done" || c.status === "error").length;

  // The inter-copy check starts while other files still render; the header
  // takes it over only once every card has settled, and keeps it then even if
  // the check sends a card back to «rendering» to regenerate it.
  const [allSettled, setAllSettled] = useState(false);
  useEffect(() => {
    if (!running) setAllSettled(false);
    else if (count > 0 && settled >= count) setAllSettled(true);
  }, [running, count, settled]);

  return {
    copies, running, count, settled, queueMode, notice,
    postPass: running && allSettled ? postPass : null,
    begin, stop, open, reveal,
  };
}
