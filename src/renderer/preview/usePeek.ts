import { useEffect, useRef } from "react";
import type { Playback } from "./usePlayback";

/** Play starts this long before the object, so that its entrance is seen. */
const LEAD_SEC = 0.5;

/** Something laid on the copy for a stretch of it: the banner or a timed caption. */
export interface PeekItem {
  key: string;
  /** The object as it lies now (file, size, place, look); null while there is
   *  none to show. A change of this is what brings the player to it. */
  laid: string | null;
  startSec: number;
  durationSec: number;
  /** An object that comes in and goes out on its own (the banner's card
   *  unfolds): this long at each end there may be nothing to see. */
  edgeSec?: number;
  /** Where to look at it; its middle when absent. */
  lookAtSec?: number;
}

/**
 * Brings a paused player to the middle of an object when it is added, picked,
 * resized, moved or restyled and is not in full view: otherwise the change
 * shows nothing. That is only a look at it, so Play then runs the object from
 * its entrance, unless the user has gone to another moment since. An object
 * that can be seen from the start on is not given: it needs no look.
 *
 * Returns the playback to use in place of the one given.
 */
export function usePeek(pb: Playback, items: readonly PeekItem[]): Playback {
  const seen = useRef(new Map<string, string>());
  const peeking = useRef<PeekItem | null>(null);
  const held = useRef(false);

  useEffect(() => {
    const live = new Set(items.map((i) => i.key));
    for (const key of seen.current.keys()) if (!live.has(key)) seen.current.delete(key);
    if (peeking.current && !live.has(peeking.current.key)) peeking.current = null;
    // Null under an object that is still there: a clip is being made, and the
    // same object coming back is not a change.
    const changed = items.filter((i) => i.laid !== null && seen.current.get(i.key) !== i.laid);
    for (const i of changed) if (i.laid !== null) seen.current.set(i.key, i.laid);
    const target = changed[0];
    if (!target || pb.playing || held.current) return;
    const edge = Math.min(target.edgeSec ?? 0, target.durationSec / 4);
    const into = pb.t - target.startSec;
    if (into >= edge && into <= target.durationSec - edge) return;
    peeking.current = target;
    pb.seek(target.lookAtSec ?? target.startSec + target.durationSec / 2);
  });

  return {
    ...pb,
    toggle: () => {
      if (peeking.current) pb.seek(Math.max(0, peeking.current.startSec - LEAD_SEC));
      peeking.current = null;
      pb.toggle();
    },
    seek: (sec) => {
      peeking.current = null;
      pb.seek(sec);
    },
    scrub: {
      // The moment under a drag is the one the user is looking at.
      begin: () => {
        held.current = true;
        pb.scrub.begin();
      },
      end: () => {
        held.current = false;
        pb.scrub.end();
      },
    },
  };
}
